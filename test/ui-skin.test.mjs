// UISkin: theme validation, state and component fallback chains, registry in context services,
// and HUDFrame's opt-in skin (unchanged without one).
import test from "node:test";
import assert from "node:assert/strict";
import { STATE_FALLBACKS, UISkin, UISkins, UIState, UI_STATES } from "../src/core/UI/UISkin.js";
import { TextureAtlas } from "../src/core/UI/TextureAtlas.js";
import { HUDFrame } from "../src/2d/UI/HUDFrame.js";
import { drawImages, fakeContext, fakeImage } from "./ui-fakes.mjs";

const region = (x, border) => ({ rect: { x, y: 0, width: 64, height: 32 }, ...(border ? { nineSlice: { left: border, top: border, right: border, bottom: border } } : {}) });
const ATLAS = {
    sprites: {
        "panels/dark": region(0, 8), "buttons/normal": region(100, 6), "buttons/hover": region(200, 6), "buttons/pressed": region(300, 6),
        "buttons/disabled": region(400, 6), "controls/focus": region(500, 6), "meters/track": region(600, 6), "meters/fill": region(700), "meters/frame": region(800, 6),
        "slots/normal": region(900), "slots/locked": region(1000), "icons/potion": region(1100), "icons/unknown": region(1200),
    },
};

/** A theme in the gameforge.ui-theme/1 schema (generic test sprites, no game ids). */
function theme(extra = {}) {
    return {
        schema: "gameforge.ui-theme/1", name: "test", version: "1.0.0",
        atlases: { ui: { json: "atlas.json", image: ["atlas.webp", "atlas.png"] } },
        palette: { gold: "#F3C65B", text: "#FFF0CD", muted: "#BAAB97", resource: { hp: "#D92D42" } },
        fonts: { title: { family: "Title Serif", fallback: "Georgia, serif", weight: 700 }, ui: "system-ui, sans-serif" },
        text: { body: { font: "ui", size: 13, color: "text" }, button: { font: "title", size: 15, color: "gold", outline: "#1B1209", shadow: [0, 2, 4, "#0008"] } },
        skins: {
            "panel.default": { sprite: "ui:panels/dark", content: [12, 12, 12, 12], smoothing: true },
            "button.default": {
                states: { normal: "ui:buttons/normal", hover: "ui:buttons/hover", pressed: "ui:buttons/pressed", disabled: "ui:buttons/disabled", focused: { base: "normal", overlay: "ui:controls/focus" } },
                content: [10, 6, 10, 6], text: "button",
            },
            "button.danger": { extends: "button.default", states: { normal: "ui:buttons/pressed" } },
            "button.ghost": { background: "muted", radius: 4 },
            "slot.default": { states: { normal: "ui:slots/normal", locked: "ui:slots/locked", hover: "ui:slots/missing_hover" } },
            "meter.default": { layers: { track: "ui:meters/track", fill: "ui:meters/fill", frame: "ui:meters/frame" }, fillBounds: [4, 0, 4, 0] },
            "meter.hp": { layers: { track: "#222", fill: "resource.hp" }, direction: "left" },
        },
        icons: { fallback: "ui:icons/unknown", items: { potion: "ui:icons/potion" } },
        fallbacks: { states: ["locked→disabled", "selected→hover"], styles: { "button.missing": "button.ghost" } },
        ...extra,
    };
}

function skinWithAtlas(json = theme()) {
    const skin = new UISkin(json);
    skin.SetAtlas("ui", TextureAtlas.FromJSON(ATLAS, fakeImage(2048, 64, "ui")));
    return skin;
}

test("UIState: flags to one visual state (disabled first, then transient, pressed > hover > focused > selected)", () => {
    assert.equal(UIState({}), "normal");
    assert.equal(UIState({ hover: true, selected: true }), "hover");
    assert.equal(UIState({ hover: true, pressed: true }), "pressed");
    assert.equal(UIState({ enabled: false, hover: true }), "disabled");
    assert.equal(UIState({ cooldown: true, hover: true }), "cooldown");
    assert.equal(UIState({ focused: true, selected: true }), "focused");
    assert.equal(UIState("dropTarget"), "dropTarget");
    assert.equal(UI_STATES.length, 11);
    for (const state of UI_STATES) if (state !== "normal") assert.ok(STATE_FALLBACKS[state], `${state} has a fallback`);
});

test("UISkin: states resolve to their own variant, or fall back along the chain to normal", () => {
    const skin = skinWithAtlas();
    const sprite = (id, state) => skin.Style(id, state)?.sprite?.name;
    assert.equal(sprite("button.default", "normal"), "buttons/normal");
    assert.equal(sprite("button.default", "hover"), "buttons/hover");
    assert.equal(sprite("button.default", "pressed"), "buttons/pressed");
    assert.equal(sprite("button.default", "selected"), "buttons/hover", "theme fallback selected → hover");
    assert.equal(sprite("button.default", "dragging"), "buttons/pressed", "dragging → pressed");
    assert.equal(sprite("button.default", "locked"), "buttons/disabled", "locked → disabled");
    assert.equal(sprite("button.default", "dropTarget"), "buttons/hover");
    assert.equal(skin.Style("button.default", "cooldown").resolvedState, "disabled");
    const focused = skin.Style("button.default", "focused");
    assert.equal(focused.sprite.name, "buttons/normal", "focused = normal base…");
    assert.equal(focused.overlay.name, "controls/focus", "…plus its overlay");
    // A state whose sprite is missing from the atlas falls back too.
    assert.equal(sprite("slot.default", "hover"), "slots/normal");
    assert.equal(sprite("slot.default", "locked"), "slots/locked");
    assert.equal(skin.Style("button.default", { enabled: false, hover: true }).resolvedState, "disabled");
});

test("UISkin: component fallbacks (extends, fallbacks.styles, <component>.default), then no skin", () => {
    const skin = skinWithAtlas();
    assert.equal(skin.Style("button.danger", "normal").sprite.name, "buttons/pressed");
    assert.equal(skin.Style("button.danger", "hover").sprite.name, "buttons/pressed", "own normal before the parent's hover");
    assert.equal(skin.Style("button.danger", "hover").styleId, "button.danger");
    assert.equal(skin.Style("button.missing").styleId, "button.ghost", "configured fallback");
    assert.equal(skin.Style("button.missing").background, "#BAAB97", "palette colour");
    assert.equal(skin.Style("button.unknown", "hover").styleId, "button.default", "component default");
    assert.equal(skin.Style("tab.unknown"), null, "nothing: the caller draws without the skin");
    assert.deepEqual(skin.StyleChain("button.danger"), ["button.danger", "button.default"]);
    // Without its atlas, sprite styles cannot draw: null, so the built-in look is used.
    const bare = new UISkin(theme());
    assert.equal(bare.Style("panel.default"), null);
    assert.equal(bare.Style("button.ghost").background, "#BAAB97", "vector styles still draw");
    const ctx = fakeContext();
    assert.equal(bare.DrawPanel(ctx, "panel.default", { x: 0, y: 0, width: 10, height: 10 }), false);
    assert.equal(ctx.calls.length, 0);
});

test("UISkin: validation reports problems instead of throwing", () => {
    assert.deepEqual(UISkin.Validate(theme()), []);
    const problems = UISkin.Validate({
        schema: "gameforge.ui-theme/9",
        atlases: { ui: { json: 3 } },
        skins: {
            a: { extends: "nope", states: { hovering: "ui:x/y", normal: 4 }, direction: "sideways", fillBounds: [1, 2], content: "wide" },
            b: { sprite: "other:panels/x" },
        },
        fallbacks: { states: { hover: "pressed", pressed: "hover" } },
    });
    const text = problems.map(p => `${p.severity} ${p.path}: ${p.message}`).join("\n");
    for (const expected of ["schema", "atlases.ui", "skins.a.extends", "skins.a.states.hovering", "skins.a.states.normal", "skins.a.direction", "skins.a.fillBounds", "skins.a.content", "unknown atlas 'other'", "cycle"]) {
        assert.ok(text.includes(expected), `reports ${expected}\n${text}`);
    }
    assert.deepEqual(UISkin.Validate(null).map(p => p.severity), ["error"]);
    assert.equal(UISkin.Validate({}).find(p => p.path === "schema").severity, "warning", "draft themes without schema are read");
    // A broken theme still builds a skin that draws nothing.
    const skin = new UISkin({ skins: "nope" });
    assert.equal(skin.Style("panel.default"), null);
    assert.ok(skin.problems.length > 0);
    // Check() reports sprites missing from the loaded atlas.
    const loaded = skinWithAtlas();
    assert.deepEqual(loaded.Check().map(p => p.path), ["skins.slot.default.states.hover"]);
});

test("UISkin: draws nine-slice boxes, buttons with text styles, meters and icons", () => {
    const skin = skinWithAtlas();
    const ctx = fakeContext();
    assert.equal(skin.DrawPanel(ctx, "panel.default", { x: 0, y: 0, width: 200, height: 100 }), true);
    assert.equal(drawImages(ctx).length, 9);
    assert.ok(ctx.calls.filter(c => c[0] === "drawImage").every(c => c.at(-1).smoothing === true), "style smoothing");
    assert.equal(ctx.imageSmoothingEnabled, false, "restored");
    const button = fakeContext();
    skin.DrawButton(button, "button.default", { x: 0, y: 0, width: 120, height: 40 }, "focused", "Start");
    const images = drawImages(button);
    assert.equal(images.length, 18, "button + focus overlay, both nine-sliced");
    assert.equal(images[0][1], 100); assert.equal(images[9][1], 500);
    const fill = button.calls.find(c => c[0] === "fillText");
    assert.equal(fill[1], "Start"); assert.equal(fill[2], 60, "centred in the content box");
    assert.equal(fill[5], `700 15px "Title Serif", Georgia, serif`);
    assert.equal(fill[6], "#F3C65B");
    assert.ok(button.calls.some(c => c[0] === "strokeText"), "outline");
    const meter = fakeContext();
    const info = skin.DrawMeter(meter, "meter.default", { x: 0, y: 0, width: 128, height: 32 }, 0.5);
    assert.equal(info.fraction, 0.5);
    const meterImages = drawImages(meter);
    assert.deepEqual(meterImages.map(c => Math.floor(c[1] / 100) * 100), [600, 600, 600, 600, 600, 600, 600, 600, 600, 700, 800, 800, 800, 800, 800, 800, 800, 800, 800]);
    assert.deepEqual(meterImages[9].slice(1), [700, 0, 4 + 28, 32, 0, 0, 64, 32], "fill revealed to the middle of its bounds");
    const hp = fakeContext();
    skin.DrawMeter(hp, "meter.hp", { x: 0, y: 0, width: 100, height: 10 }, 0.25);
    assert.deepEqual(hp.calls.filter(c => c[0] === "rect").map(c => c.slice(1)), [[0, 0, 100, 10], [75, 0, 25, 10]], "colour layers, direction left");
    assert.equal(skin.DrawMeter(hp, "gauge.none", { x: 0, y: 0, width: 1, height: 1 }, 1), null);
    assert.equal(skin.Icon("items.potion"), "ui:icons/potion");
    assert.equal(skin.Icon("items.sword"), "ui:icons/unknown");
    const icon = fakeContext();
    assert.equal(skin.DrawSprite(icon, "items.potion", { x: 0, y: 0, width: 32, height: 32 }), true);
    assert.equal(drawImages(icon)[0][1], 1100);
});

test("UISkins: one registry per game context, never global", () => {
    const one = { services: new Map() }, two = { services: new Map() };
    const skins = UISkins.For(one);
    assert.equal(UISkins.For(one), skins, "kept in services");
    assert.notEqual(UISkins.For(two), skins);
    assert.equal(UISkins.For({ services: new Map() }, false), null, "no registry unless created");
    const a = skins.Register("a", theme());
    skins.Register("b", new UISkin(theme(), { name: "b" }));
    assert.equal(skins.Get(), a, "the first is the default");
    skins.Use("b");
    assert.equal(skins.Get().name, "b");
    assert.deepEqual(skins.Names(), ["a", "b"]);
    skins.Remove("b");
    assert.equal(skins.Get(), a);
    assert.throws(() => skins.Use("zzz"));
});

test("UISkins.Load: theme + atlases through an AssetManager; a missing atlas leaves fallbacks", async () => {
    const files = {
        "http://game/ui/theme.json": theme(),
        "http://game/ui/atlas.json": ATLAS,
    };
    const fetchFake = async url => ({ ok: Boolean(files[url]), url, json: async () => structuredClone(files[url]) });
    const realFetch = globalThis.fetch, RealImage = globalThis.Image, warn = console.warn;
    const loadedImages = [];
    globalThis.fetch = fetchFake;
    globalThis.Image = class { set src(value) { this.name = value; queueMicrotask(() => { if (value.endsWith(".webp")) this.onerror?.(); else { Object.assign(this, fakeImage(2048, 64, value)); loadedImages.push(value); this.onload?.(); } }); } };
    console.warn = () => {};
    try {
        const { AssetManager } = await import("../src/core/Assets/AssetManager.js");
        const assets = new AssetManager({ shared: false });
        const skins = new UISkins();
        const skin = await skins.Load("http://game/ui/theme.json", { assets });
        assert.deepEqual(loadedImages, ["http://game/ui/atlas.png"], "webp failed, png used (relative to the atlas JSON)");
        assert.equal(skin.Style("panel.default").sprite.name, "panels/dark");
        assert.equal(skins.Get(), skin);
        delete files["http://game/ui/atlas.json"];
        const missing = await new UISkins().Load("http://game/ui/theme.json", { assets: new AssetManager({ shared: false }), name: "missing" });
        assert.equal(missing.Style("panel.default"), null, "no atlas: built-in look");
        assert.ok(missing.problems.some(p => /not loaded/.test(p.message)));
        await assert.rejects(new UISkins().Load("http://game/ui/none.json", { assets }), /theme not found/);
    } finally {
        globalThis.fetch = realFetch; globalThis.Image = RealImage; console.warn = warn;
    }
});

/** Every call a HUDFrame makes, for an identity check. */
function hudCalls(frame) {
    frame.Panel({ x: 10, y: 20, width: 200, height: 80 });
    frame.Text("Hello", 15, 30, { size: 14, color: frame.theme.gold, align: "center", weight: 700, maxWidth: 90 });
    frame.Text("Plain", 15, 50);
    frame.Meter(0.4, { x: 10, y: 60, width: 100, height: 6 }, frame.theme.red);
    frame.Badge("7", 0, 0);
    frame.Button({ x: 5, y: 5, width: 50, height: 20 }, "hover");
    return frame.context.calls;
}

test("HUDFrame: without a skin every method draws exactly as before", () => {
    const legacy = fakeContext(), current = fakeContext();
    // The pre-skin HUDFrame, inlined (GameForgeJS 0cc947e): Panel, Text, Meter and Badge.
    const Theme = { panel: "rgba(13, 18, 28, 0.9)", border: "rgba(233, 221, 165, 0.55)", gold: "#dfc57a", text: "#f8f3da", muted: "#aebbd0", track: "#202a3c", green: "#3dd58a", red: "#ed786d", radius: 7, padding: 12 };
    const old = {
        context: legacy, theme: Theme,
        Panel({ x, y, width, height }) { const ctx = this.context; ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, width, height, 7); ctx.fillStyle = Theme.panel; ctx.fill(); ctx.strokeStyle = Theme.border; ctx.lineWidth = 1; ctx.stroke(); ctx.clip(); ctx.fillStyle = "rgba(255,255,255,0.045)"; ctx.fillRect(x, y, width, 17); ctx.restore(); },
        Text(text, x, y, { size = 12, color = Theme.text, align = "left", weight = 400, maxWidth } = {}) { const ctx = this.context; ctx.save(); ctx.font = `${weight} ${size}px Arial`; ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(text, x, y, maxWidth); ctx.restore(); },
        Meter(fraction, { x, y, width, height }, color = Theme.green) { const ctx = this.context; const fill = Math.max(0, Math.min(1, fraction)); ctx.save(); ctx.fillStyle = Theme.track; ctx.fillRect(x, y, width, height); ctx.fillStyle = color; ctx.fillRect(x, y, width * fill, height); ctx.fillStyle = "rgba(255,255,255,0.16)"; ctx.fillRect(x, y, width * fill, height / 3); ctx.strokeStyle = "rgba(0,0,0,0.7)"; ctx.strokeRect(x, y, width, height); ctx.restore(); },
        Badge(label, x, y, size = 44) { const ctx = this.context; ctx.save(); ctx.fillStyle = "#1a2537"; ctx.strokeStyle = Theme.gold; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x, y, size, size, 5); ctx.fill(); ctx.stroke(); ctx.restore(); this.Text(label, x + size / 2, y + size * 0.64, { size: 18, color: Theme.gold, align: "center", weight: 700 }); },
        Button(rect) { this.Panel(rect); },
    };
    assert.deepEqual(hudCalls(new HUDFrame({ screen: { Context: current } })), hudCalls(old));
    // Subclasses overriding Panel(rect) (games recording HUD regions) still see every panel, buttons included.
    class Recording extends HUDFrame { constructor(draw) { super(draw); this.regions = []; } Panel(rect) { super.Panel(rect); this.regions.push(rect); } }
    const recording = new Recording({ screen: { Context: fakeContext() } });
    hudCalls(recording);
    assert.equal(recording.regions.length, 2);
    assert.equal(recording.theme.gold, "#dfc57a");
});

test("HUDFrame: an opt-in skin routes Panel, Button, Meter and Text, falling back per call", () => {
    const skin = skinWithAtlas();
    const ctx = fakeContext();
    const frame = new HUDFrame({ screen: { Context: ctx } }, { red: "#f00" }, { skin });
    assert.equal(frame.theme.gold, "#F3C65B", "palette fills theme keys");
    assert.equal(frame.theme.red, "#f00", "explicit theme wins");
    assert.equal(frame.theme.green, "#3dd58a", "keys the palette lacks keep their default");
    frame.Panel({ x: 0, y: 0, width: 100, height: 60 });
    assert.equal(drawImages(ctx).length, 9, "nine-slice panel");
    assert.equal(frame.Button({ x: 0, y: 0, width: 100, height: 30 }, { hover: true }, { label: "Go" }), true);
    assert.equal(drawImages(ctx)[9][1], 200, "hover sprite");
    frame.Meter(0.5, { x: 0, y: 0, width: 100, height: 20 });
    assert.ok(drawImages(ctx).some(c => c[1] === 700), "skinned meter");
    const before = ctx.calls.length;
    frame.Meter(0.5, { x: 0, y: 0, width: 100, height: 20 }, "#0f0", "gauge.unknown");
    assert.ok(ctx.calls.slice(before).some(c => c[0] === "fillRect"), "a style the skin cannot draw: built-in meter");
    const fallback = ctx.calls.length;
    frame.Meter(0.5, { x: 0, y: 0, width: 100, height: 20 }, "#0f0", { style: "meter.unknown" });
    assert.ok(ctx.calls.slice(fallback).some(c => c[0] === "drawImage" && c[2] === 700), "meter.unknown falls back to meter.default");
    frame.Text("Hi", 3, 4, { color: "#123456" });
    const text = ctx.calls.filter(c => c[0] === "fillText").at(-1);
    assert.deepEqual(text.slice(1, 7), ["Hi", 3, 4, undefined, "400 13px system-ui, sans-serif", "#123456"], "skin font, explicit colour");
    frame.Text("T", 1, 1, { style: "no-such-style", size: 9 });
    assert.equal(ctx.calls.filter(c => c[0] === "fillText").at(-1)[5], "400 9px Arial", "unknown text style: built-in");
    frame.SetSkin(null);
    assert.equal(frame.theme.gold, "#dfc57a");
    assert.equal(frame.Button({ x: 0, y: 0, width: 10, height: 10 }), false);
});
