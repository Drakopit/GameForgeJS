// TextureAtlas: named regions from kit, GameForgeJS and TexturePacker JSON; lookup and fallback.
import test from "node:test";
import assert from "node:assert/strict";
import { TextureAtlas } from "../src/core/UI/TextureAtlas.js";
import { drawImages, fakeContext, fakeImage } from "./ui-fakes.mjs";

/** The shape of a UI kit atlas (sprites with pixel rects and nine-slice margins). */
const KIT = {
    image: "ui.png", size: [2048, 1024], gutter: 4,
    sprites: {
        "panels/dark": { file: "sprites/panels/dark.png", size: [256, 224], category: "panels", nineSlice: { left: 40, top: 40, right: 40, bottom: 40 }, rect: { x: 268, y: 4, width: 256, height: 224 } },
        "buttons/primary_normal": { size: [192, 64], nineSlice: { left: 23, top: 17, right: 23, bottom: 17 }, rect: { x: 604, y: 700, width: 192, height: 64 } },
        "hud/heart_fill": { size: [128, 128], rect: { x: 1348, y: 4, width: 128, height: 128 } },
        "icons/unknown": { rect: { x: 0, y: 0, width: 32, height: 32 } },
    },
};

test("TextureAtlas: reads a UI kit atlas (rects and nine-slice margins)", () => {
    const atlas = TextureAtlas.FromJSON(KIT, fakeImage(2048, 1024, "ui"), { name: "ui" });
    assert.deepEqual(atlas.Names(), Object.keys(KIT.sprites));
    assert.deepEqual(atlas.Region("panels/dark"), { x: 268, y: 4, width: 256, height: 224, border: { left: 40, top: 40, right: 40, bottom: 40 } });
    assert.deepEqual(atlas.Region("hud/heart_fill"), { x: 1348, y: 4, width: 128, height: 128 });
    assert.equal(atlas.problems.length, 0);
    assert.deepEqual(atlas.size, [2048, 1024]);
    assert.equal(TextureAtlas.ImagePath(KIT), "ui.png");
    assert.ok(atlas.ready);
});

test("TextureAtlas: GameForgeJS regions and TexturePacker hash / array JSON", () => {
    const native = TextureAtlas.FromJSON({ regions: { a: { x: 1, y: 2, width: 3, height: 4, border: [1, 1, 1, 1] } } });
    assert.deepEqual(native.Region("a").border, { left: 1, top: 1, right: 1, bottom: 1 });
    const hash = TextureAtlas.FromJSON({ frames: { "dark.png": { frame: { x: 10, y: 20, w: 30, h: 40 }, rotated: false, trimmed: false }, "turned.png": { frame: { x: 0, y: 0, w: 5, h: 5 }, rotated: true } }, meta: { image: "sheet.png", size: { w: 64, h: 64 } } });
    assert.deepEqual(hash.Region("dark.png"), { x: 10, y: 20, width: 30, height: 40 });
    assert.deepEqual(hash.Region("dark"), { x: 10, y: 20, width: 30, height: 40 }, "found without its extension");
    assert.equal(hash.Has("turned.png"), false, "rotated frames are skipped");
    assert.match(hash.problems.map(p => p.message).join(), /rotated/);
    assert.equal(TextureAtlas.ImagePath({ meta: { image: "sheet.png" } }), "sheet.png");
    assert.deepEqual(hash.size, [64, 64]);
    const array = TextureAtlas.FromJSON({ frames: [{ filename: "x", frame: { x: 1, y: 1, w: 2, h: 2 } }] });
    assert.deepEqual(array.Region("x"), { x: 1, y: 1, width: 2, height: 2 });
});

test("TextureAtlas: missing regions fall back (never throw); bad JSON is reported", () => {
    const warn = console.warn; const warnings = [];
    console.warn = message => warnings.push(message);
    try {
        const atlas = TextureAtlas.FromJSON(KIT, fakeImage(2048, 1024), { name: "ui", fallback: "icons/unknown" });
        assert.deepEqual(atlas.Region("skills/missing"), { x: 0, y: 0, width: 32, height: 32 }, "fallback region");
        assert.equal(atlas.Region("skills/missing", null), null, "no fallback");
        atlas.Region("skills/missing");
        assert.equal(warnings.length, 1, "reported once");
        const ctx = fakeContext();
        assert.equal(atlas.Draw(ctx, "nope/nothing", { x: 0, y: 0, width: 10, height: 10 }), true, "the fallback draws");
        const strict = TextureAtlas.FromJSON(KIT, fakeImage(2048, 1024));
        assert.equal(strict.Draw(ctx, "nope/nothing", { x: 0, y: 0, width: 10, height: 10 }), false);
        assert.equal(strict.DrawNineSlice(ctx, "nope/nothing", { x: 0, y: 0, width: 10, height: 10 }), false);
        const broken = TextureAtlas.FromJSON({ sprites: { a: { rect: { x: "?" } }, b: { rect: { x: 2040, y: 0, width: 20, height: 20 } } }, size: [2048, 1024] });
        assert.deepEqual(broken.problems.map(p => p.path), ["a", "b"], "invalid rect and out of bounds");
        assert.equal(TextureAtlas.FromJSON(null).problems.length, 1);
        assert.equal(TextureAtlas.FromJSON({ sprites: { a: { rect: { x: 0, y: 0, width: 10, height: 10 }, nineSlice: { left: 8, right: 8, top: 1, bottom: 1 } } } }).Validate()[0].severity, "warning");
    } finally {
        console.warn = warn;
    }
});

test("TextureAtlas: draws regions and nine-slices; a lazy image draws once loaded", () => {
    let image = null;
    const atlas = TextureAtlas.FromJSON(KIT, () => image);
    const ctx = fakeContext();
    assert.equal(atlas.ready, false);
    assert.equal(atlas.DrawNineSlice(ctx, "panels/dark", { x: 0, y: 0, width: 400, height: 300 }), false, "not loaded yet");
    image = fakeImage(2048, 1024, "ui");
    assert.equal(atlas.DrawNineSlice(ctx, "panels/dark", { x: 0, y: 0, width: 400, height: 300 }), true);
    const calls = drawImages(ctx);
    assert.equal(calls.length, 9);
    assert.deepEqual(calls[0], ["ui", 268, 4, 40, 40, 0, 0, 40, 40]);
    assert.deepEqual(calls[8], ["ui", 268 + 216, 4 + 184, 40, 40, 360, 260, 40, 40]);
    atlas.Draw(ctx, "hud/heart_fill", { x: 1, y: 2, width: 64, height: 64 });
    assert.deepEqual(drawImages(ctx)[9], ["ui", 1348, 4, 128, 128, 1, 2, 64, 64]);
    assert.deepEqual(TextureAtlas.Split("ui:panels/dark"), { atlas: "ui", region: "panels/dark" });
    assert.deepEqual(TextureAtlas.Split("panels/dark"), { atlas: null, region: "panels/dark" });
});

test("atlas variants preserve load order, metadata and explicit overrides",()=>{
    const json={meta:{image:"sheet.png"}};
    assert.deepEqual(TextureAtlas.ImageCandidates(json),["sheet.png"]);
    assert.deepEqual(TextureAtlas.ImageCandidates(json,["a.webp","","a.png"]),["a.webp","a.png"]);
    assert.deepEqual(TextureAtlas.ImageCandidates(json,[]),[]);
    assert.deepEqual(TextureAtlas.ImageCandidates({image:["a","b"]}),["a","b"]);
});
