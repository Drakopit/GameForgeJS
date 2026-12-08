// Area-proportional meter fill: coverage curves from synthetic alpha masks, MeterGeometry and
// DrawMeter in area mode, UISkin precomputation at atlas load (never pixel readback while
// drawing) and the linear fallback without readback.
import test from "node:test";
import assert from "node:assert/strict";
import { COVERAGE_SIZE, CoverageCurve, CoverageFromPixels, LineWeights, MeterCoverage, SampleCoverage } from "../src/core/UI/MeterCoverage.js";
import { DrawMeter, MeterGeometry } from "../src/core/UI/UIDraw.js";
import { UISkin } from "../src/core/UI/UISkin.js";
import { TextureAtlas } from "../src/core/UI/TextureAtlas.js";
import { fakeContext, fakeImage } from "./ui-fakes.mjs";

/** RGBA pixels (ImageData-like) of a shape: `inside(x, y)` → alpha 0..1. */
function mask(width, height, inside) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const a = inside(x + 0.5, y + 0.5);
        data[(y * width + x) * 4 + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
    return { data, width, height };
}

/** A triangle with its apex at the bottom (like the tip of a heart): narrow rows first when filling up. */
const triangle = (w, h) => mask(w, h, (x, y) => (Math.abs(x - w / 2) <= (w / 2) * (1 - y / h) ? 1 : 0));

/** A heart-like shape: two lobes on top of a triangle pointing down, inside a 128² image with empty margins (rows 9–114 hold fill). */
function heart(size = 128) {
    return mask(size, size, (x, y) => {
        const top = 9, bottom = 114, h = bottom - top, cx = size / 2, r = size * 0.24;
        if (y < top || y > bottom) return 0;
        const lobe = (lx) => (x - lx) ** 2 + (y - (top + r)) ** 2 <= r * r;
        if (lobe(cx - r * 0.95) || lobe(cx + r * 0.95)) return 1;
        const ty = y - (top + r);
        if (ty < 0) return 0;
        return Math.abs(x - cx) <= (r * 1.95) * (1 - ty / (h - r)) ? 1 : 0;
    });
}

/** Fraction of the visible area (fill × (1 − frame)) shown when the edge is at `t` from the anchored side (up). */
function shownArea(fill, frame, t) {
    const weights = LineWeights(fill, frame, "up");
    const total = weights.reduce((a, b) => a + b, 0);
    const lines = t * weights.length;
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += weights[i] * Math.max(0, Math.min(1, lines - i));
    return sum / total;
}

const LEVELS = [0, 0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1];

test("coverage curve: uniform weights give the identity; ends are exact; empty fills give none", () => {
    const curve = CoverageCurve(new Array(64).fill(1));
    assert.equal(curve.length, COVERAGE_SIZE);
    assert.equal(curve[0], 0);
    assert.equal(curve[COVERAGE_SIZE - 1], 1);
    for (const f of [0.1, 0.25, 0.5, 0.9]) assert.ok(Math.abs(SampleCoverage(curve, f) - f) < 1e-6, `identity at ${f}`);
    assert.equal(SampleCoverage(curve, 0), 0);
    assert.equal(SampleCoverage(curve, 1), 1);
    assert.equal(SampleCoverage(curve, -3), 0);
    assert.equal(SampleCoverage(curve, 7), 1);
    assert.equal(SampleCoverage(curve, Number.NaN), 0);
    assert.equal(CoverageCurve([0, 0, 0]), null);
    assert.equal(CoverageCurve([]), null);
    assert.equal(SampleCoverage(null, 0.3), 0.3, "no curve: linear");
});

test("coverage curve: a triangle filled from its apex shows the value's share of its area, linear does not", () => {
    const fill = triangle(64, 100);
    const curve = CoverageFromPixels(fill, null, "up");
    for (let i = 1; i < curve.length; i++) assert.ok(curve[i] >= curve[i - 1], `monotonic at ${i}`);
    assert.equal(SampleCoverage(curve, 0), 0);
    assert.equal(SampleCoverage(curve, 1), 1);
    for (const f of LEVELS) {
        const t = SampleCoverage(curve, f);
        assert.ok(Math.abs(shownArea(fill, null, t) - f) < 0.006, `area ${f}: shown ${shownArea(fill, null, t)}`);
    }
    // Analytically the area below an edge at t is t²: linear at 10% shows only ~1% of the area.
    assert.ok(shownArea(fill, null, 0.1) < 0.02);
    assert.ok(Math.abs(SampleCoverage(curve, 0.1) - Math.sqrt(0.1)) < 0.01);
    // Every direction reads lines from its anchored side.
    const sideways = mask(100, 64, (x, y) => (Math.abs(y - 32) <= 32 * (x / 100) ? 1 : 0)); // apex at the left
    const right = CoverageFromPixels(sideways, null, "right"), left = CoverageFromPixels(sideways, null, "left");
    assert.ok(SampleCoverage(right, 0.5) > 0.6, "from the apex the edge must go far");
    assert.ok(SampleCoverage(left, 0.5) < 0.4, "from the wide side it stays near");
});

test("coverage curve: a heart with empty margins is never empty above 0 and matches the area at every level", () => {
    const fill = heart();
    const curve = CoverageFromPixels(fill, null, "up");
    for (let i = 1; i < curve.length; i++) assert.ok(curve[i] >= curve[i - 1]);
    for (const f of LEVELS) {
        const t = SampleCoverage(curve, f);
        assert.ok(Math.abs(shownArea(fill, null, t) - f) < 0.006, `heart ${f}`);
    }
    // 1%: the edge is already past the empty bottom margin (rows 114–127), so something shows.
    assert.ok(SampleCoverage(curve, 0.01) * 128 > 128 - 114, "1% clears the bottom margin");
    // Linear (no fillBounds) at 5% would still be inside the empty margin.
    assert.equal(shownArea(fill, null, 0.05), 0);
});

test("coverage curve: what the frame occludes does not count as visible", () => {
    const fill = mask(32, 100, () => 1);
    // An opaque frame over the top half: all the visible fill is in the bottom half.
    const frame = mask(32, 100, (x, y) => (y < 50 ? 1 : 0));
    const curve = CoverageFromPixels(fill, frame, "up");
    assert.ok(Math.abs(SampleCoverage(curve, 0.5) - 0.25) < 0.01);
    assert.ok(Math.abs(SampleCoverage(curve, 0.999) - 0.5) < 0.01);
    assert.equal(SampleCoverage(curve, 1), 1, "1 still shows the whole fill");
    // A frame that hides everything: nothing visible, no curve (draw linearly).
    assert.equal(CoverageFromPixels(fill, mask(32, 100, () => 1), "up"), null);
});

test("MeterGeometry/DrawMeter: area mode places the edge from the curve; linear stays the default", () => {
    const fill = triangle(64, 100);
    const curve = CoverageFromPixels(fill, null, "up");
    const dest = { x: 10, y: 20, width: 64, height: 100 };
    const sourceRect = { x: 0, y: 0, width: 64, height: 100 };
    for (const f of LEVELS) {
        const g = MeterGeometry(dest, f, { direction: "up", sourceRect, coverage: curve });
        const t = SampleCoverage(curve, f);
        assert.ok(Math.abs(g.fillRect.height - 100 * t) < 1e-6);
        assert.ok(Math.abs(g.fillRect.y + g.fillRect.height - 120) < 1e-6, "anchored at the bottom");
        assert.ok(Math.abs(g.source.height - 100 * t) < 1e-6, "revealed, not squeezed");
    }
    assert.equal(MeterGeometry(dest, 0, { direction: "up", sourceRect, coverage: curve }).fillRect.height, 0);
    assert.deepEqual(MeterGeometry(dest, 1, { direction: "up", sourceRect, coverage: curve }).fillRect, { x: 10, y: 20, width: 64, height: 100 });
    // DrawMeter: fillMode area uses the curve; without fillMode the same style is linear.
    const image = fakeImage(64, 100, "fill");
    const draw = style => { const ctx = fakeContext(); DrawMeter(ctx, dest, 0.1, { direction: "up", fill: { image }, ...style }); return ctx.calls.find(c => c[0] === "drawImage"); };
    const area = draw({ fillMode: "area", coverage: curve }), linear = draw({ coverage: curve });
    assert.ok(Math.abs(area[5] - 100 * SampleCoverage(curve, 0.1)) < 1e-6, "area: source height from the curve");
    assert.ok(Math.abs(linear[5] - 10) < 1e-6, "linear by default");
});

/**
 * Installs a fake OffscreenCanvas whose 2D context returns `pixels(sourceX)` for the region last
 * drawn (keyed by its source x), and counts getImageData calls.
 */
function fakeReadback(pixelsBySourceX) {
    const counter = { reads: 0 };
    const Real = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() {
            let last = null;
            return {
                imageSmoothingEnabled: true,
                clearRect() { last = null; },
                drawImage(image, sx) { last = sx; },
                getImageData: (x, y, w, h) => {
                    counter.reads++;
                    const source = last != null ? pixelsBySourceX[last] : null;
                    return source && source.width === w && source.height === h ? source : { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
                },
            };
        }
    };
    return { counter, restore: () => { if (Real === undefined) delete globalThis.OffscreenCanvas; else globalThis.OffscreenCanvas = Real; } };
}

const ORB_ATLAS = { sprites: { "hud/empty": { rect: { x: 0, y: 0, width: 64, height: 100 } }, "hud/fill": { rect: { x: 100, y: 0, width: 64, height: 100 } }, "hud/frame": { rect: { x: 200, y: 0, width: 64, height: 100 } } } };
const orbTheme = (extra = {}) => ({
    schema: "gameforge.ui-theme/1", name: "orbs", atlases: { ui: { json: "a.json" } },
    skins: {
        "orb.area": { layers: { track: "ui:hud/empty", fill: "ui:hud/fill", frame: "ui:hud/frame" }, direction: "up", fillMode: "area", ...extra },
        "orb.linear": { layers: { track: "ui:hud/empty", fill: "ui:hud/fill", frame: "ui:hud/frame" }, direction: "up" },
    },
});

test("UISkin: area meters precompute their curve when the atlas is set; drawing never reads pixels", () => {
    const fill = triangle(64, 100);
    const frame = mask(64, 100, (x, y) => (y < 10 ? 1 : 0)); // a rim over the top rows
    const { counter, restore } = fakeReadback({ 100: fill, 200: frame });
    try {
        const skin = new UISkin(orbTheme());
        assert.deepEqual(skin.problems.filter(p => p.severity === "error"), []);
        skin.SetAtlas("ui", TextureAtlas.FromJSON(ORB_ATLAS, fakeImage(300, 100, "ui")));
        const readsAtLoad = counter.reads;
        assert.ok(readsAtLoad >= 2, "fill and frame read once at load");
        const curve = skin.CoverageOf(skin.Style("orb.area"), "up");
        assert.ok(curve, "curve cached for the style");
        const expected = CoverageFromPixels(fill, frame, "up");
        assert.deepEqual([...curve], [...expected]);
        const rect = { x: 0, y: 0, width: 64, height: 100 };
        for (let frameNo = 0; frameNo < 50; frameNo++) {
            for (const f of LEVELS) {
                const ctx = fakeContext();
                const info = skin.DrawMeter(ctx, "orb.area", rect, f);
                assert.ok(Math.abs(info.fillRect.height - 100 * SampleCoverage(curve, f)) < 1e-6);
            }
        }
        assert.equal(counter.reads, readsAtLoad, "no getImageData during Draw");
        // Linear style unchanged.
        const linear = skin.DrawMeter(fakeContext(), "orb.linear", rect, 0.1);
        assert.ok(Math.abs(linear.fillRect.height - 10) < 1e-6);
        // Validation of the mode.
        assert.ok(UISkin.Validate(orbTheme({ fillMode: "areal" })).some(p => p.path === "skins.orb.area.fillMode"));
    } finally {
        restore();
    }
});

test("UISkin: without pixel readback area meters draw linearly and warn once", () => {
    const Real = globalThis.OffscreenCanvas;
    delete globalThis.OffscreenCanvas;
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(String(message));
    try {
        const skin = new UISkin(orbTheme());
        skin.SetAtlas("ui", TextureAtlas.FromJSON(ORB_ATLAS, fakeImage(300, 100, "ui")));
        const rect = { x: 0, y: 0, width: 64, height: 100 };
        for (const f of LEVELS) {
            const area = skin.DrawMeter(fakeContext(), "orb.area", rect, f), linear = skin.DrawMeter(fakeContext(), "orb.linear", rect, f);
            assert.deepEqual(area.fillRect, linear.fillRect, `linear fallback at ${f}`);
        }
        assert.equal(warnings.filter(w => /readback/.test(w)).length, 1, "warned exactly once");
        assert.equal(MeterCoverage({ image: fakeImage(10, 10) }, null), null, "no canvas: no curve");
    } finally {
        console.warn = warn;
        if (Real !== undefined) globalThis.OffscreenCanvas = Real;
    }
});

/** A fake OffscreenCanvas that reads `pixels` back, except after drawing a `tainted` image (SecurityError, as browsers do). */
function fakeTaintingCanvas(pixels) {
    const Real = globalThis.OffscreenCanvas, counter = { reads: 0 };
    globalThis.OffscreenCanvas = class {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() {
            let tainted = false;
            return {
                imageSmoothingEnabled: true,
                clearRect() {},
                drawImage(image) { if (image?.tainted) tainted = true; },
                getImageData: (x, y, w, h) => {
                    if (tainted) throw Object.assign(new Error("The canvas has been tainted by cross-origin data."), { name: "SecurityError" });
                    counter.reads++;
                    return pixels && pixels.width === w && pixels.height === h ? pixels : { data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h };
                },
            };
        }
    };
    return { counter, restore: () => { if (Real === undefined) delete globalThis.OffscreenCanvas; else globalThis.OffscreenCanvas = Real; } };
}

test("UISkin: a tainted (cross-origin, no CORS) atlas says so, once per theme even when the skin is rebuilt", () => {
    const { restore } = fakeTaintingCanvas(null);
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(String(message));
    try {
        const rect = { x: 0, y: 0, width: 64, height: 100 };
        for (let rebuild = 0; rebuild < 3; rebuild++) {
            // An editor preview builds a new skin of the same theme on every edit.
            const skin = new UISkin({ ...orbTheme(), name: "tainted-orbs" });
            skin.SetAtlas("ui", TextureAtlas.FromJSON(ORB_ATLAS, { ...fakeImage(300, 100, "ui"), tainted: true }));
            for (const f of LEVELS) assert.deepEqual(skin.DrawMeter(fakeContext(), "orb.area", rect, f).fillRect, skin.DrawMeter(fakeContext(), "orb.linear", rect, f).fillRect);
            assert.equal(skin.coverageProblems.get("orb.area|normal|up"), "tainted");
        }
        assert.equal(warnings.length, 1, `one warning for the theme: ${warnings.join(" / ")}`);
        assert.match(warnings[0], /UISkin 'tainted-orbs': .*cross-origin without CORS.*crossOrigin = "anonymous"/);
        assert.doesNotMatch(warnings[0], /no canvas pixel readback/, "not blamed on a missing canvas");
    } finally {
        console.warn = warn;
        restore();
    }
});

test("UISkin: an atlas image still loading draws linearly without a warning, then gets its curve once it is ready", () => {
    const fill = triangle(64, 100);
    const { counter, restore } = fakeReadback({ 100: fill, 200: mask(64, 100, () => 0) });
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(String(message));
    try {
        const image = { ...fakeImage(300, 100, "ui"), complete: false, naturalWidth: 0, naturalHeight: 0 };
        const skin = new UISkin({ ...orbTheme(), name: "lazy-orbs" });
        skin.SetAtlas("ui", TextureAtlas.FromJSON(ORB_ATLAS, image));
        const rect = { x: 0, y: 0, width: 64, height: 100 };
        const loading = skin.DrawMeter(fakeContext(), "orb.area", rect, 0.1);
        assert.ok(!loading || Math.abs(loading.fillRect.height - 10) < 1e-6, "nothing, or linear, while loading");
        assert.deepEqual(warnings, [], "no warning while the image loads");
        Object.assign(image, { complete: true, naturalWidth: 300, naturalHeight: 100 });
        const area = skin.DrawMeter(fakeContext(), "orb.area", rect, 0.1);
        const curve = skin.CoverageOf(skin.Style("orb.area"), "up");
        assert.ok(curve, "curve computed once the image is ready");
        assert.ok(Math.abs(area.fillRect.height - 100 * SampleCoverage(curve, 0.1)) < 1e-6);
        const reads = counter.reads;
        for (let i = 0; i < 20; i++) skin.DrawMeter(fakeContext(), "orb.area", rect, i / 20);
        assert.equal(counter.reads, reads, "then no readback while drawing");
        assert.deepEqual(warnings, []);
    } finally {
        console.warn = warn;
        restore();
    }
});
