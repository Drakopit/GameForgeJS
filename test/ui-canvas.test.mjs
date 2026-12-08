// UICanvas states (enabled / selected / focused / transient), disabled hit testing, meters, and
// UIRenderer2D's painters: identical output without a skin, skinned with one.
import test from "node:test";
import assert from "node:assert/strict";
import { UICanvas } from "../src/core/UI/UICanvas.js";
import { UIRenderer2D } from "../src/core/UI/UIRenderer2D.js";
import { UISkin, UISkins } from "../src/core/UI/UISkin.js";
import { TextureAtlas } from "../src/core/UI/TextureAtlas.js";
import { drawImages, fakeContext, fakeImage } from "./ui-fakes.mjs";

function hud() {
    const canvas = new UICanvas({ referenceSize: [960, 540] }, { name: "HUD" });
    canvas.Panel({ id: "panel", anchor: "top-left", offset: [10, 10], size: [300, 100] }, panel => {
        panel.Text("Score: {score}", { id: "score", offset: [8, 8], size: [200, 30] });
        panel.Progress("{hp}", 10, { id: "hp", anchor: "bottom", offset: [0, 8], size: [280, 20] });
    });
    canvas.Button("Start", "begin", { id: "start", anchor: "center", size: [160, 48], offset: [0, 0] });
    canvas.Button("Under", "under", { id: "under", anchor: "center", size: [200, 60], offset: [0, 0] });
    canvas.Button("Over", "over", { id: "over", anchor: "center", size: [100, 30], offset: [0, 0] });
    canvas.Image("logo", { id: "logo", anchor: "top-right", size: [64, 64] });
    canvas.Set({ score: 3, hp: 5 });
    return canvas;
}

test("UIElement: state from enabled, selected, focus, pointer and transient states", () => {
    const canvas = hud();
    const start = canvas.Element("start");
    assert.equal(start.state, "normal");
    start.Set("selected", true); assert.equal(start.state, "selected");
    canvas.Focus("start"); assert.equal(start.state, "focused"); assert.equal(start.focused, true);
    start.hover = true; assert.equal(start.state, "hover");
    start.pressed = true; assert.equal(start.state, "pressed");
    start.SetState("cooldown"); assert.equal(start.state, "cooldown");
    start.Set("enabled", false); assert.equal(start.state, "disabled");
    start.Set("enabled", true); start.SetState(null); start.pressed = false; start.hover = false;
    assert.equal(start.state, "focused");
    canvas.Element("panel").Set("enabled", false);
    assert.equal(canvas.Element("score").state, "disabled", "a disabled parent disables its children");
    assert.equal(start.enabled, true, "the Component flag is untouched");
});

test("UICanvas: disabled buttons are not hit, take no input, and still cover what is under them", () => {
    const canvas = hud();
    canvas.Layout(960, 540);
    const [x, y] = [480, 270];
    const actions = [];
    for (const action of ["begin", "under", "over"]) canvas.On(action, () => actions.push(action));
    assert.equal(canvas.Hit(x, y).id, "over", "top-most");
    canvas.Element("over").Set("enabled", false);
    assert.equal(canvas.Hit(x, y), null, "disabled: not hit…");
    assert.equal(canvas.TopButton(x, y).id, "over", "…but still on top");
    assert.equal(canvas.Pointer("move", x, y), true, "the event is used (no click-through to the world)");
    assert.equal(canvas.Element("over").hover, false, "no hover");
    canvas.Pointer("down", x, y);
    assert.equal(canvas.Element("over").pressed, false, "no press");
    canvas.Pointer("up", x, y);
    assert.deepEqual(actions, [], "and no action, neither its own nor the buttons under it");
    // A press that becomes disabled before release sends nothing.
    canvas.Element("over").Set("enabled", true);
    canvas.Pointer("down", x, y);
    canvas.Element("over").Set("enabled", false);
    canvas.Pointer("up", x, y);
    assert.deepEqual(actions, []);
    // Pointer cancel drops presses.
    canvas.Element("over").Set("enabled", true);
    canvas.Pointer("down", x, y);
    canvas.Pointer("cancel", x, y);
    canvas.Pointer("up", x, y);
    assert.deepEqual(actions, []);
    canvas.Pointer("down", x, y); canvas.Pointer("up", x, y);
    assert.deepEqual(actions, ["over"]);
    // Focus skips disabled elements; Activate sends the focused button's action.
    canvas.Element("start").Set("enabled", false);
    assert.equal(canvas.Focus("start"), null);
    assert.equal(canvas.Focus("under").id, "under");
    assert.equal(canvas.Activate(), true);
    assert.deepEqual(actions, ["over", "under"]);
    canvas.Remove("under");
    assert.equal(canvas.focus, null);
    // Snapshot keeps its shape (tools and editor tests compare it).
    assert.deepEqual(Object.keys(canvas.Snapshot()[0]), ["id", "kind", "parent", "shown", "rect", "text", "fraction"]);
});

test("UICanvas: meter elements (kind, direction, scene round trip)", () => {
    const canvas = new UICanvas({});
    const orb = canvas.Meter("{hp}", 100, { id: "orb", direction: "up", size: [64, 64], style: "orb.hp" });
    canvas.Set({ hp: 25 });
    assert.equal(orb.settings.kind, "meter");
    assert.equal(orb.fraction, 0.25);
    assert.equal(orb.settings.direction, "up");
    assert.equal(canvas.Add("meter", { direction: "sideways" }).settings.direction, "auto", "unknown direction: auto");
    const nodes = canvas.ToSceneNodes();
    const again = new UICanvas(nodes[0].components.UICanvas, { elements: nodes.slice(1).map(node => ({ id: node.id, parent: node.parent === nodes[0].id ? null : node.parent, settings: node.components.UIElement })) });
    assert.deepEqual(again.Element("orb").ToJSON(), orb.ToJSON());
});

/** UIRenderer2D.DrawElement as it was before the painters (GameForgeJS 0cc947e): the golden reference. */
function legacyDrawElement(renderer, ctx, element, scale) {
    const css = color => `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)}, ${color[3] ?? 1})`;
    const shade = (color, factor) => [color[0] * factor, color[1] * factor, color[2] * factor, color[3] ?? 1].map((value, index) => (index < 3 ? Math.min(1, value) : value));
    const fillRound = (x, y, width, height, radius, color) => {
        if ((color[3] ?? 1) <= 0 || width <= 0 || height <= 0) return;
        ctx.fillStyle = css(color); ctx.beginPath();
        if (radius > 0 && typeof ctx.roundRect === "function") ctx.roundRect(x, y, width, height, radius); else ctx.rect(x, y, width, height);
        ctx.fill();
    };
    const image = name => (name ? renderer.assets?.images?.[name] ?? null : null);
    const s = element.settings, r = element.rect;
    const radius = Math.min(s.radius * scale, r.width / 2, r.height / 2);
    const kind = s.kind;
    if (kind === "panel" || kind === "button" || kind === "progress" || (kind === "image" && !image(s.image))) {
        let background = s.background;
        if (kind === "button") background = shade(background, element.pressed ? 0.75 : element.hover ? 1.15 : 1);
        fillRound(r.x, r.y, r.width, r.height, radius, background);
    }
    if (kind === "progress") {
        const fill = element.fraction * r.width;
        if (fill > 0) fillRound(r.x, r.y, fill, r.height, Math.min(radius, fill / 2), s.fill);
    } else if (kind === "image") {
        const img = image(s.image);
        if (img) {
            const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
            const k = Math.min(r.width / iw, r.height / ih);
            ctx.drawImage(img, r.x + (r.width - iw * k) / 2, r.y + (r.height - ih * k) / 2, iw * k, ih * k);
        }
    } else if (kind === "text" || kind === "button") {
        const text = element.Label({ keep: renderer.placeholders });
        if (!text) return;
        const padding = s.padding * scale;
        ctx.font = `${kind === "button" ? "600 " : ""}${s.fontSize * scale}px ${renderer.canvas.settings.fontFamily}`;
        ctx.fillStyle = css(s.color);
        const align = s.align === "center" ? "center" : s.align === "right" ? "right" : "left";
        ctx.textAlign = align;
        const x = align === "center" ? r.x + r.width / 2 : align === "right" ? r.x + r.width - padding : r.x + padding;
        ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.width, r.height); ctx.clip(); ctx.fillText(text, x, r.y + r.height / 2); ctx.restore();
    }
}

class LegacyRenderer extends UIRenderer2D {
    DrawElement(ctx, element, scale) { legacyDrawElement(this, ctx, element, scale); }
}

test("UIRenderer2D: without a skin the painters draw exactly what DrawElement drew", () => {
    for (const [width, height, ratio] of [[960, 540, 1], [1280, 720, 2], [480, 270, 1.5]]) {
        for (const assets of [null, { images: { logo: fakeImage(32, 16, "logo") } }]) {
            const draw = Renderer => {
                const canvas = hud();
                canvas.Element("start").hover = true;
                canvas.Element("under").pressed = true;
                const ctx = fakeContext(width, height, ratio);
                const renderer = new Renderer(canvas, { context: ctx, assets, pointer: false });
                renderer.OnStart({ services: new Map() });
                renderer.Draw();
                return ctx.calls;
            };
            assert.deepEqual(draw(UIRenderer2D), draw(LegacyRenderer), `${width}x${height} @${ratio}, images: ${Boolean(assets)}`);
        }
    }
});

test("UIRenderer2D: per-kind painters can be registered and restored; subclasses override steps", () => {
    const canvas = hud();
    const seen = [];
    const restore = UIRenderer2D.RegisterPainter("text", (renderer, ctx, element) => seen.push(element.id));
    try {
        new UIRenderer2D(canvas, { context: fakeContext(), pointer: false }).Draw();
    } finally {
        restore();
    }
    assert.deepEqual(seen, ["score"]);
    const local = [];
    new UIRenderer2D(canvas, { context: fakeContext(), pointer: false, painters: { panel: (r, c, element) => local.push(element.id) } }).Draw();
    assert.deepEqual(local, ["panel"]);
    class Quiet extends UIRenderer2D { DrawLabel() {} }
    const ctx = fakeContext();
    new Quiet(canvas, { context: ctx, pointer: false }).Draw();
    assert.equal(ctx.calls.filter(c => c[0] === "fillText").length, 0);
});

test("UIRenderer2D: a canvas naming a skin draws it from the game's registry, per element state", () => {
    const atlas = TextureAtlas.FromJSON({ sprites: {
        "panel": { rect: { x: 0, y: 0, width: 64, height: 64 }, nineSlice: { left: 16, top: 16, right: 16, bottom: 16 } },
        "button": { rect: { x: 100, y: 0, width: 64, height: 32 }, nineSlice: { left: 8, top: 8, right: 8, bottom: 8 } },
        "button_off": { rect: { x: 200, y: 0, width: 64, height: 32 }, nineSlice: { left: 8, top: 8, right: 8, bottom: 8 } },
        "fill": { rect: { x: 300, y: 0, width: 128, height: 128 } },
    } }, fakeImage(512, 128, "atlas"));
    const skin = new UISkin({
        schema: "gameforge.ui-theme/1", atlases: { ui: { json: "a.json" } },
        text: { label: { size: 20, color: "#abcdef", outline: "#000" } },
        skins: {
            "panel.default": "ui:panel",
            "button.default": { states: { normal: "ui:button", disabled: "ui:button_off" }, text: "label", content: [8, 4, 8, 4] },
            "orb.hp": { layers: { fill: "ui:fill" }, fillBounds: [0, 9, 0, 14], direction: "up" },
        },
    });
    skin.SetAtlas("ui", atlas);
    const context = { services: new Map() };
    UISkins.For(context).Register("main", skin);
    const canvas = new UICanvas({ skin: "main" });
    canvas.Panel({ id: "p", size: [200, 100] });
    canvas.Button("Go", "go", { id: "b", size: [120, 40], offset: [16, 140] });
    canvas.Button("No", "no", { id: "off", size: [120, 40], offset: [16, 200], enabled: false });
    canvas.Meter(50, 100, { id: "orb", style: "orb.hp", size: [128, 128], offset: [300, 16] });
    canvas.Progress(1, 2, { id: "bar", offset: [300, 200] });
    const ctx = fakeContext(960, 540);
    const renderer = new UIRenderer2D(canvas, { context: ctx, pointer: false });
    renderer.OnStart(context);
    renderer.Draw();
    const images = drawImages(ctx);
    const bySource = x => images.filter(c => c[1] >= x && c[1] < x + 100).length;
    assert.equal(bySource(0), 9, "panel nine-slice");
    assert.equal(bySource(100), 9, "button normal");
    assert.equal(bySource(200), 9, "disabled button state");
    const orb = images.find(c => c[1] === 300);
    assert.deepEqual(orb.slice(2, 5), [9 + 52.5, 128, 128 - 9 - 52.5], "orb: half of rows 9–114 plus the bottom rows");
    const label = ctx.calls.find(c => c[0] === "fillText" && c[1] === "Go");
    assert.equal(label[6], "#abcdef", "theme text style");
    assert.ok(ctx.calls.some(c => c[0] === "strokeText" && c[1] === "Go"), "outline");
    assert.ok(ctx.calls.some(c => c[0] === "roundRect" || c[0] === "rect"), "the progress bar has no skin style: built-in look");
    // The same canvas without the registry draws the built-in look.
    const plain = fakeContext(960, 540);
    const unskinned = new UIRenderer2D(canvas, { context: plain, pointer: false });
    unskinned.OnStart({ services: new Map() });
    unskinned.Draw();
    assert.equal(drawImages(plain).length, 0);
    // A skin passed directly wins.
    const direct = fakeContext(960, 540);
    new UIRenderer2D(canvas, { context: direct, pointer: false, skin }).Draw();
    assert.ok(drawImages(direct).length > 0);
});
