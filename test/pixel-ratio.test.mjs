// Screens drawn at a pixel ratio: sharp backing store, logical units everywhere else.
import test from "node:test";
import assert from "node:assert/strict";
import { CanvasRatio, DisplayRatio, LogicalSize } from "../src/core/Window/PixelRatio.js";

function fakeDom() {
    const transforms = [];
    const context = { imageSmoothingEnabled: true, setTransform: (...m) => transforms.push(m) };
    const canvas = {
        width: 300, height: 150, style: {}, attrs: {},
        setAttribute(name, value) { this.attrs[name] = value; if (name === "width" || name === "height") this[name] = Number(value); },
        getContext: () => context,
        getBoundingClientRect: () => ({ left: 10, top: 20, width: 1920, height: 1080 }),
    };
    globalThis.window = { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2 };
    globalThis.document = { createElement: () => canvas, body: { appendChild() {}, style: {} } };
    return { canvas, context, transforms };
}

test("pixel ratio: DisplayRatio covers every device pixel, never below 1 or above the cap", () => {
    assert.equal(DisplayRatio(1920, 1440, 1), 1.33);
    assert.equal(DisplayRatio(1440, 1440, 2), 2);
    assert.equal(DisplayRatio(800, 1440, 1), 1, "a canvas shown smaller keeps one pixel per unit");
    assert.equal(DisplayRatio(3840, 1100, 2), 3, "capped");
    assert.equal(DisplayRatio(0, 1440, 2), 1);
    assert.equal(CanvasRatio({}), 1);
    assert.deepEqual(LogicalSize({ width: 2880, height: 1620, gameforgeRatio: 2 }), { width: 1440, height: 810 });
});

test("pixel ratio: a Screen resized at a ratio keeps logical Width/Height and draws in logical units", async () => {
    const { canvas, context, transforms } = fakeDom();
    try {
        const { Screen } = await import("../src/2d/Window/Screen.js");
        const { Vector2D } = await import("../src/core/Math/Vector2D.js");
        const screen = new Screen("ui", 800, 600);
        assert.equal(screen.Width, 800);
        screen.Resize(new Vector2D(1440, 810), 2);
        assert.deepEqual([canvas.width, canvas.height], [2880, 1620], "backing store at the ratio");
        assert.deepEqual([screen.Width, screen.Height], [1440, 810], "games still see logical units");
        assert.deepEqual(transforms.at(-1), [2, 0, 0, 2, 0, 0]);
        assert.equal(context.imageSmoothingEnabled, false, "pixel-art smoothing setting survives the resize");
        screen.Resize(new Vector2D(1000, 500));
        assert.deepEqual([canvas.width, screen.Width], [2000, 1000], "the ratio sticks until changed");
        screen.Resize(new Vector2D(1000, 500), 1);
        assert.deepEqual([canvas.width, screen.Width], [1000, 1000], "ratio 1 is the old behaviour");

        // Pointer input maps client pixels to logical units, whatever the backing store.
        screen.Resize(new Vector2D(1440, 810), 2);
        const { Touch } = await import("../src/core/Input/Touch.js");
        const point = Touch.ToScreen(new Vector2D(10 + 960, 20 + 540), screen);
        assert.deepEqual([point.x, point.y], [720, 405]);
    } finally {
        delete globalThis.window;
        delete globalThis.document;
    }
});

test("pixel ratio: the UI renderer clears the whole backing store and lays out in logical units", async () => {
    const { UIRenderer2D } = await import("../src/core/UI/UIRenderer2D.js");
    const calls = [];
    const ctx = new Proxy({ canvas: { width: 2880, height: 1620, gameforgeRatio: 2 } }, {
        get: (target, key) => key in target ? target[key] : (...args) => calls.push([key, ...args]),
        set: (target, key, value) => { target[key] = value; return true; },
    });
    const laid = [];
    const canvas = { settings: { visible: true }, Layout: (w, h) => { laid.push([w, h]); return { scale: 1 }; }, Elements: () => [] };
    const renderer = new UIRenderer2D(canvas, { context: ctx, clear: true, pointer: false });
    renderer.Draw();
    assert.deepEqual(laid, [[1440, 810]]);
    assert.ok(calls.some(call => call[0] === "clearRect" && call[3] === 2880 && call[4] === 1620));
    assert.ok(calls.some(call => call[0] === "setTransform" && call[1] === 2 && call[4] === 2));
});
