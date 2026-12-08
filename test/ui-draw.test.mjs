// UIDraw: colours, nine-slice geometry, layered meters with fillBounds, text and smoothing.
import test from "node:test";
import assert from "node:assert/strict";
import { ClampFraction, DrawMeter, DrawNineSlice, DrawRegion, DrawText, FitText, MeterGeometry, NineSliceRects, ToCss, WithSmoothing, WrapText } from "../src/core/UI/UIDraw.js";
import { NineSlice } from "../src/2d/UI/NineSlice.js";
import { drawImages, fakeContext, fakeImage } from "./ui-fakes.mjs";

/** NineSlice.DrawPanel as it was before UIDraw (GameForgeJS 0cc947e), the golden reference. */
function legacyDrawPanel(ctx, image, c, x, y, finalWidth, finalHeight) {
    const iw = image.width, ih = image.height;
    const smw = iw - (c * 2), smh = ih - (c * 2);
    const dmw = finalWidth - (c * 2), dmh = finalHeight - (c * 2);
    ctx.drawImage(image, 0, 0, c, c, x, y, c, c);
    ctx.drawImage(image, c, 0, smw, c, x + c, y, dmw, c);
    ctx.drawImage(image, iw - c, 0, c, c, x + c + dmw, y, c, c);
    ctx.drawImage(image, 0, c, c, smh, x, y + c, c, dmh);
    ctx.drawImage(image, c, c, smw, smh, x + c, y + c, dmw, dmh);
    ctx.drawImage(image, iw - c, c, c, smh, x + c + dmw, y + c, c, dmh);
    ctx.drawImage(image, 0, ih - c, c, c, x, y + c + dmh, c, c);
    ctx.drawImage(image, c, ih - c, smw, c, x + c, y + c + dmh, dmw, c);
    ctx.drawImage(image, iw - c, ih - c, c, c, x + c + dmw, y + c + dmh, c, c);
}

const nonEmpty = calls => calls.filter(([, , , sw, sh, , , dw, dh]) => sw > 0 && sh > 0 && dw > 0 && dh > 0);

test("UIDraw: one colour conversion for CSS strings, 0..1 arrays and {r,g,b,a}", () => {
    assert.equal(ToCss("#dfc57a"), "#dfc57a");
    assert.equal(ToCss([0.2, 0.45, 0.85, 0.9]), "rgba(51, 115, 217, 0.9)");
    assert.equal(ToCss([1, 0, 0]), "rgba(255, 0, 0, 1)");
    assert.equal(ToCss({ r: 0, g: 1, b: 0, a: 0.5 }), "rgba(0, 255, 0, 0.5)");
    assert.equal(ToCss(null, "black"), "black");
    assert.equal(ToCss(undefined), "rgba(0, 0, 0, 0)");
});

test("NineSlice: the old constructor draws exactly the old nine drawImage calls (golden)", () => {
    const image = fakeImage(96, 64, "window_base");
    for (const corner of [8, 16, 20]) {
        for (const [x, y, w, h] of [[0, 0, 200, 120], [10.5, 7.25, 333.3, 91.7], [5, 5, 40, 40], [100, 50, 96, 64], [0, 0, 1280, 64]]) {
            const expected = fakeContext(), actual = fakeContext();
            legacyDrawPanel(expected, image, corner, x, y, w, h);
            new NineSlice({ Context: actual }, image, corner).DrawPanel(x, y, w, h);
            assert.deepEqual(drawImages(actual), nonEmpty(drawImages(expected)), `corner ${corner} at ${[x, y, w, h]}`);
        }
    }
    // Legacy smoothing untouched: no imageSmoothing writes.
    const ctx = fakeContext();
    ctx.imageSmoothingEnabled = false;
    new NineSlice({ Context: ctx }, image, 16).DrawPanel(0, 0, 100, 100);
    assert.ok(ctx.calls.filter(c => c[0] === "drawImage").every(c => c.at(-1).smoothing === false));
    // Missing image / screen: nothing drawn, no throw.
    new NineSlice({ Context: ctx }, null, 16).DrawPanel(0, 0, 10, 10);
    new NineSlice(null, image, 16).DrawPanel(0, 0, 10, 10);
});

test("nine-slice: destinations smaller than the borders shrink them in proportion, never negative", () => {
    const source = { x: 0, y: 0, width: 96, height: 64 };
    for (const [w, h] of [[20, 20], [31, 7], [1, 1], [0, 0], [40, 40]]) {
        const rects = NineSliceRects(source, 16, { x: 0, y: 0, width: w, height: h });
        for (const r of rects) for (const key of ["sw", "sh", "dw", "dh"]) assert.ok(r[key] > 0, `${key} > 0 at ${w}x${h}`);
        // Slices tile the destination exactly.
        const area = rects.reduce((sum, r) => sum + r.dw * r.dh, 0);
        assert.ok(Math.abs(area - w * h) < 1e-6, `covers ${w}x${h}`);
    }
    const tiny = NineSliceRects(source, 16, { x: 0, y: 0, width: 20, height: 64 });
    assert.equal(tiny.find(r => r.part === "top-left").dw, 10, "two 16px corners in 20px: 10 each");
    assert.equal(tiny.find(r => r.part === "center"), undefined, "no centre left");
    // The old code would have drawn negative sizes here; NineSlice now draws non-negative slices.
    const ctx = fakeContext();
    new NineSlice({ Context: ctx }, fakeImage(96, 64), 16).DrawPanel(0, 0, 20, 20);
    assert.ok(drawImages(ctx).every(([, , , sw, sh, , , dw, dh]) => sw > 0 && sh > 0 && dw > 0 && dh > 0));
});

test("nine-slice: per-side borders, atlas regions, corner scale, frame-only and tiling", () => {
    const source = { x: 604, y: 700, width: 192, height: 64 };
    const rects = NineSliceRects(source, { left: 23, top: 17, right: 23, bottom: 17 }, { x: 10, y: 20, width: 300, height: 80 });
    const part = name => rects.find(r => r.part === name);
    assert.deepEqual(part("top-left"), { part: "top-left", sx: 604, sy: 700, sw: 23, sh: 17, dx: 10, dy: 20, dw: 23, dh: 17 });
    assert.deepEqual(part("bottom-right"), { part: "bottom-right", sx: 604 + 192 - 23, sy: 700 + 64 - 17, sw: 23, sh: 17, dx: 10 + 300 - 23, dy: 20 + 80 - 17, dw: 23, dh: 17 });
    assert.deepEqual(part("center"), { part: "center", sx: 627, sy: 717, sw: 146, sh: 30, dx: 33, dy: 37, dw: 254, dh: 46 });
    const uneven = NineSliceRects({ x: 0, y: 0, width: 100, height: 100 }, [10, 20, 30, 40], { x: 0, y: 0, width: 200, height: 200 });
    assert.deepEqual(uneven.find(r => r.part === "bottom-right"), { part: "bottom-right", sx: 70, sy: 60, sw: 30, sh: 40, dx: 170, dy: 160, dw: 30, dh: 40 });
    const scaled = NineSliceRects(source, [23, 17, 23, 17], { x: 0, y: 0, width: 300, height: 80 }, { scale: 0.5 });
    assert.equal(scaled.find(r => r.part === "top-left").dw, 11.5, "corner scale factor");
    assert.equal(scaled.find(r => r.part === "top-left").sw, 23, "same source");
    const frame = NineSliceRects(source, 16, { x: 0, y: 0, width: 300, height: 80 }, { center: false });
    assert.equal(frame.length, 8);
    const tiled = NineSliceRects({ x: 0, y: 0, width: 48, height: 48 }, 16, { x: 0, y: 0, width: 16 + 40 + 16, height: 48 }, { fill: "tile", edges: "tile" });
    const top = tiled.filter(r => r.part === "top");
    assert.deepEqual(top.map(r => [r.dx, r.dw, r.sw]), [[16, 16, 16], [32, 16, 16], [48, 8, 8]], "tiles keep their size; the last is cut, not squeezed");
});

test("nine-slice: snapping puts every slice edge on the device pixel grid without gaps", () => {
    const rects = NineSliceRects({ x: 0, y: 0, width: 64, height: 64 }, 16, { x: 10.3, y: 4.6, width: 101.37, height: 50.2 }, { scale: 0.75, ratio: 1.5 });
    for (const r of rects) for (const v of [r.dx, r.dy, r.dx + r.dw, r.dy + r.dh]) assert.ok(Math.abs(v * 1.5 - Math.round(v * 1.5)) < 1e-9, `${v} on the 1.5x grid`);
    const row = rects.filter(r => r.part.startsWith("top")).sort((a, b) => a.dx - b.dx);
    for (let i = 1; i < row.length; i++) assert.ok(Math.abs(row[i - 1].dx + row[i - 1].dw - row[i].dx) < 1e-9, "no seam");
    // DrawNineSlice snaps to the context canvas's ratio with snap: true.
    const ctx = fakeContext(400, 300, 2);
    DrawNineSlice(ctx, fakeImage(64, 64), null, 16, { x: 0.3, y: 0.3, width: 50.1, height: 40.1 }, { snap: true });
    for (const [, , , , , dx] of drawImages(ctx)) assert.equal(dx * 2, Math.round(dx * 2));
});

test("DrawRegion: atlas region into a rect; missing or unloaded images draw nothing", () => {
    const ctx = fakeContext();
    assert.equal(DrawRegion(ctx, fakeImage(2048, 1024, "atlas"), { x: 1212, y: 4, width: 128, height: 128 }, { x: 5, y: 6, width: 64, height: 64 }), true);
    assert.deepEqual(drawImages(ctx), [["atlas", 1212, 4, 128, 128, 5, 6, 64, 64]]);
    assert.equal(DrawRegion(ctx, null, null, { x: 0, y: 0, width: 1, height: 1 }), false);
    assert.equal(DrawRegion(ctx, { ...fakeImage(10, 10), complete: false }, null, { x: 0, y: 0, width: 1, height: 1 }), false);
    assert.equal(DrawRegion(ctx, fakeImage(10, 10), null, { x: 0, y: 0, width: 0, height: 5 }), false);
    assert.equal(drawImages(ctx).length, 1);
});

test("smoothing: unset leaves the context alone (pixel art), set per call and restored after", () => {
    const ctx = fakeContext();
    ctx.imageSmoothingEnabled = false;
    DrawRegion(ctx, fakeImage(8, 8), null, { x: 0, y: 0, width: 32, height: 32 });
    DrawRegion(ctx, fakeImage(8, 8), null, { x: 0, y: 0, width: 32, height: 32 }, { smoothing: true });
    const notes = ctx.calls.filter(c => c[0] === "drawImage").map(c => c.at(-1).smoothing);
    assert.deepEqual(notes, [false, true]);
    assert.equal(ctx.imageSmoothingEnabled, false, "restored");
    assert.throws(() => WithSmoothing(ctx, true, () => { throw new Error("x"); }));
    assert.equal(ctx.imageSmoothingEnabled, false, "restored after a throw");
});

const PERCENTS = [0, 0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1];

test("meter math: a horizontal bar maps 0–100% onto the fill bounds of its image", () => {
    // A 192×24 fill image whose fill spans columns 6..186 (fillBounds insets [6, 4, 6, 4]).
    const source = { x: 4, y: 916, width: 192, height: 24 };
    const dest = { x: 100, y: 50, width: 384, height: 48 }; // drawn at 2x
    for (const f of PERCENTS) {
        const g = MeterGeometry(dest, f, { direction: "right", fillBounds: [6, 4, 6, 4], sourceRect: source });
        assert.deepEqual(g.fillArea, { x: 112, y: 58, width: 360, height: 32 });
        assert.ok(Math.abs(g.fillRect.width - (f > 0 ? 12 + 360 * f : 0)) < 1e-9, `${f * 100}%: revealed width ${g.fillRect.width}`);
        if (f > 0) {
            assert.equal(g.fillRect.x, 100, "anchored at the image's left edge");
            assert.ok(Math.abs(g.source.width - g.fillRect.width / 2) < 1e-9, "source revealed at the same scale (no squeeze)");
            assert.equal(g.source.x, 4);
        }
    }
    // Grows leftwards when asked.
    const left = MeterGeometry(dest, 0.25, { direction: "left", fillBounds: [6, 4, 6, 4], sourceRect: source });
    assert.ok(Math.abs(left.fillRect.x + left.fillRect.width - 484) < 1e-9, "anchored right");
    assert.ok(Math.abs(left.fillRect.width - (12 + 90)) < 1e-9);
    // Colour meters (no image) use the destination minus the inset.
    const plain = MeterGeometry({ x: 0, y: 0, width: 200, height: 20 }, 0.5, { inset: [6, 5, 6, 5] });
    assert.deepEqual(plain.fillRect, { x: 6, y: 5, width: 94, height: 10 });
    assert.deepEqual(plain.fillArea, { x: 6, y: 5, width: 188, height: 10 });
    assert.equal(ClampFraction(-1), 0); assert.equal(ClampFraction(2), 1); assert.equal(ClampFraction(NaN), 0);
});

test("meter math: a vertical orb whose fill only holds rows 9–114 of 128 fills proportionally", () => {
    const source = { x: 1348, y: 4, width: 128, height: 128 };
    for (const size of [128, 64, 96]) {
        const dest = { x: 10, y: 20, width: size, height: size }, k = size / 128;
        for (const f of PERCENTS) {
            const g = MeterGeometry(dest, f, { direction: "up", fillBounds: [0, 9, 0, 14], sourceRect: source });
            // The cut edge moves from row 114 (0%) to row 9 (100%): 105 rows of fill.
            const cut = 20 + (114 - 105 * f) * k;
            if (f === 0) { assert.equal(g.fillRect.height, 0, "0%: nothing"); continue; }
            assert.ok(Math.abs(g.fillRect.y - cut) < 1e-9, `${size}px ${f * 100}%: cut at ${g.fillRect.y} vs ${cut}`);
            assert.ok(Math.abs(g.fillRect.y + g.fillRect.height - (20 + size)) < 1e-9, "anchored at the bottom of the image");
            assert.ok(Math.abs(g.source.y - (4 + 114 - 105 * f)) < 1e-9, "source cut at the same row");
            assert.ok(Math.abs(g.source.y + g.source.height - (4 + 128)) < 1e-9, "source down to the image bottom");
            assert.equal(g.fillRect.width, size, "whole width");
            // Proportional: the visible part of the fill rows is f of them.
            assert.ok(Math.abs((114 - (g.source.y - 4)) / 105 - f) < 1e-9);
        }
        // 1% is visible (the kit's naive bottom-up clip showed nothing below ~11%).
        assert.ok(MeterGeometry(dest, 0.01, { direction: "up", fillBounds: [0, 9, 0, 14], sourceRect: source }).fillRect.height > 0);
    }
    // fillBounds as a rect gives the same geometry.
    const asRect = MeterGeometry({ x: 0, y: 0, width: 128, height: 128 }, 0.5, { direction: "up", fillBounds: { x: 0, y: 9, width: 128, height: 105 }, sourceRect: source });
    const asInsets = MeterGeometry({ x: 0, y: 0, width: 128, height: 128 }, 0.5, { direction: "up", fillBounds: [0, 9, 0, 14], sourceRect: source });
    assert.deepEqual(asRect, asInsets);
    const down = MeterGeometry({ x: 0, y: 0, width: 128, height: 128 }, 0.5, { direction: "down", fillBounds: [0, 9, 0, 14], sourceRect: source });
    assert.equal(down.fillRect.y, 0); assert.equal(down.fillRect.height, 9 + 52.5);
    assert.equal(MeterGeometry({ x: 0, y: 0, width: 128, height: 128 }, 1, { direction: "up", fillBounds: [0, 9, 0, 14], sourceRect: source }).fillRect.y, 9, "100%: up to row 9");
});

test("DrawMeter: track → fill (cut, never squeezed) → mask → frame → text → effects", () => {
    const atlas = fakeImage(2048, 1024, "atlas");
    const layer = (x, y, w, h, border) => ({ image: atlas, region: { x, y, width: w, height: h, ...(border ? { border } : {}) } });
    const ctx = fakeContext();
    const effects = [];
    const info = DrawMeter(ctx, { x: 0, y: 0, width: 64, height: 64 }, 0.5, {
        direction: "up",
        track: layer(1212, 4, 128, 128), fill: layer(1348, 4, 128, 128), frame: layer(1484, 4, 128, 128),
        fillBounds: [0, 9, 0, 14], mask: "circle", text: "50/100", textStyle: { size: 10 },
        effects: [(context, meter) => effects.push(meter.fraction)],
    });
    const order = ctx.calls.filter(c => ["drawImage", "ellipse", "clip", "fillText"].includes(c[0])).map(c => (c[0] === "drawImage" ? c[2] : c[0]));
    assert.deepEqual(order, [1212, "ellipse", "clip", 1348, 1484, "fillText"]);
    const fill = drawImages(ctx)[1];
    const round = v => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v);
    assert.deepEqual(fill.map(round), ["atlas", 1348, 65.5, 128, 66.5, 0, 30.75, 64, 33.25]);
    assert.deepEqual(effects, [0.5]);
    assert.equal(info.fraction, 0.5);
    // 0%: no fill drawn at all; colours work without images.
    const empty = fakeContext();
    DrawMeter(empty, { x: 0, y: 0, width: 100, height: 10 }, 0, { track: { color: "#222" }, fill: { color: "#3dd58a" } });
    assert.equal(empty.calls.filter(c => c[0] === "fill").length, 1, "track only");
    const nine = fakeContext();
    DrawMeter(nine, { x: 0, y: 0, width: 300, height: 32 }, 1, { track: layer(876, 844, 192, 32, { left: 16, top: 12, right: 16, bottom: 12 }), fill: { color: [1, 0, 0, 1] }, inset: [6, 5, 6, 5] });
    assert.equal(drawImages(nine).length, 9, "nine-sliced track");
    assert.deepEqual(nine.calls.find(c => c[0] === "rect"), ["rect", 6, 5, 288, 22], "colour fill inside the inset");
});

test("text: wrap, ellipsis, outline under fill, shadow, alignment in a box", () => {
    const ctx = fakeContext();
    assert.deepEqual(WrapText(ctx, "the quick brown fox", 60), ["the quick", "brown fox"]);
    assert.deepEqual(WrapText(ctx, "a\nbb", 100), ["a", "bb"]);
    assert.deepEqual(WrapText(ctx, "abcdefghij", 30), ["abcde", "fghij"], "long words break");
    assert.equal(FitText(ctx, "Inventory", 30), "Inve…");
    assert.equal(FitText(ctx, "Bag", 30), "Bag");
    const lines = DrawText(ctx, "the quick brown fox", { x: 0, y: 0, width: 60, height: 40 }, { wrap: true, size: 10, align: "center", outline: { color: "#000", width: 2 }, shadow: [0, 2, 3, "#0008"] });
    assert.deepEqual(lines, ["the quick", "brown fox"]);
    const text = ctx.calls.filter(c => c[0] === "strokeText" || c[0] === "fillText").map(c => [c[0], c[1], c[2], c[3]]);
    assert.deepEqual(text, [["strokeText", "the quick", 30, 14], ["fillText", "the quick", 30, 14], ["strokeText", "brown fox", 30, 26], ["fillText", "brown fox", 30, 26]]);
    assert.equal(ctx.calls.find(c => c[0] === "strokeText")[6], 4, "outline width doubles (stroke is centred on the glyph edge)");
    assert.equal(ctx.textAlign, "start", "state restored");
    // Point text keeps the context's baseline and squeezes like fillText's maxWidth.
    const point = fakeContext();
    point.textBaseline = "alphabetic";
    DrawText(point, "HP", { x: 5, y: 9 }, { size: 11, maxWidth: 40, color: "#fff" });
    assert.deepEqual(point.calls.find(c => c[0] === "fillText").slice(1, 6), ["HP", 5, 9, 40, "400 11px Arial"]);
});
