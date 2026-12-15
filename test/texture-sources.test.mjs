// Texture image sources: EnsureGPU uploads every image class it can take as it is (HTMLImageElement,
// HTMLCanvasElement, OffscreenCanvas, ImageBitmap, ImageData) at once, a URL once it loads, and
// anything else stays on the fallback. Average reads an image's mean colour on the CPU.
import test from "node:test";
import assert from "node:assert/strict";
import { Texture } from "../src/3d/Render3D/Texture/Texture.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

const CLASSES = ["HTMLImageElement", "HTMLCanvasElement", "OffscreenCanvas", "ImageBitmap", "ImageData"];

/** Stand-ins for the browser's image classes on globalThis (Node has none of them), removed after `body`. */
function withImageClasses(body) {
    const saved = new Map(CLASSES.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const classes = {};
    for (const name of CLASSES) {
        classes[name] = { [name]: class { constructor(width = 4, height = 2) { this.width = width; this.height = height; } } }[name];
        Object.defineProperty(globalThis, name, { value: classes[name], configurable: true, writable: true });
    }
    try {
        return body(classes);
    } finally {
        for (const [name, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
    }
}

function uploads(gl) {
    const calls = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "uploads") return calls;
            if (key === "texImage2D") return (...args) => { calls.push(args[5]); return target.texImage2D(...args); };
            return target[key];
        },
    });
}

test("EnsureGPU uploads each image class at once (OffscreenCanvas and ImageData too)", () => {
    withImageClasses(classes => {
        for (const name of CLASSES) {
            const gl = uploads(RecordingGL()), image = new classes[name](8, 4), fallback = { fallback: true };
            assert.equal(Texture.IsImageSource(image), true, name);
            const texture = new Texture(image);
            const gpu = texture.EnsureGPU(gl, fallback);
            assert.notEqual(gpu, fallback, `${name} leaves the fallback`);
            assert.equal(gpu, texture.glTexture);
            assert.deepEqual(gl.uploads, [image], `${name} is uploaded as it is`);
            assert.equal(texture.ready, true);
            assert.deepEqual(texture.size, [8, 4]);
            assert.equal(texture.image, image);
            assert.equal(texture.version, 1);
            assert.equal(texture.EnsureGPU(gl, fallback), gpu, "uploaded once per context");
            assert.equal(gl.uploads.length, 1);
        }
    });
});

test("EnsureGPU: no source, an unknown object or a URL before it loads give the fallback", () => {
    const gl = uploads(RecordingGL()), fallback = { fallback: true };
    assert.equal(new Texture(null).EnsureGPU(gl, fallback), fallback);
    assert.equal(Texture.IsImageSource({ width: 4, height: 4 }), false, "no image classes here (Node)");
    assert.equal(new Texture({ width: 4, height: 4 }).EnsureGPU(gl, fallback), fallback);
    assert.equal(Texture.IsImageSource("a.png"), false);
    assert.equal(gl.uploads.length, 0);
});

test("Average: ImageData-like pixels, sRGB decode, cached until the next upload", () => {
    // Two texels: (255, 0, 0) and (0, 0, 255); alpha ignored.
    const pixels = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 0, 0, 0, 255, 255]) };
    const texture = new Texture(pixels);
    assert.deepEqual(texture.Average(), [0.5, 0, 0.5]);
    assert.equal(texture.Average(), texture.Average(), "cached");
    const mid = { width: 1, height: 1, data: new Uint8ClampedArray([188, 188, 188, 255]) };
    const decoded = Texture.AverageColor(mid, { decodeSrgb: true });
    assert.ok(Math.abs(decoded[0] - 0.5029) < 1e-3, `${decoded[0]}`);
    assert.deepEqual(Texture.AverageColor(mid), [188 / 255, 188 / 255, 188 / 255]);
    // A URL: nothing to read until it is uploaded; then that image, re-read after another upload.
    const url = new Texture("grass.png");
    assert.equal(url.Average(), null);
    const gl = RecordingGL();
    url.Upload(gl, pixels);
    assert.deepEqual(url.Average(), [0.5, 0, 0.5]);
    url.Upload(gl, mid);
    assert.equal(url.version, 2);
    assert.deepEqual(url.Average(), [188 / 255, 188 / 255, 188 / 255]);
    // No pixels and no canvas readback (Node): null.
    assert.equal(Texture.AverageColor({ width: 4, height: 4 }), null);
    assert.equal(Texture.AverageColor(null), null);
});
