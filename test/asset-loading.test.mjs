// AssetManager: required assets fail as before, optional ones warn and fall back; lazy images on
// request; texture atlases from a manifest's `atlases` group.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeImage } from "./ui-fakes.mjs";

/** Fake network: `files` by URL (objects are JSON; ".png" names load as images unless listed in `broken`). */
function fakeNetwork(files, broken = []) {
    const requested = [];
    const fetch = async url => {
        requested.push(url);
        const body = files[url];
        return { ok: body !== undefined, url, json: async () => structuredClone(body), text: async () => String(body) };
    };
    class Image {
        set src(value) {
            requested.push(value);
            queueMicrotask(() => {
                if (broken.some(name => value.endsWith(name)) || !value.match(/\.(png|webp)$/)) this.onerror?.();
                else { Object.assign(this, fakeImage(64, 32, value)); this.onload?.(); }
            });
        }
    }
    return { fetch, Image, requested };
}

async function withNetwork(network, run) {
    const saved = { fetch: globalThis.fetch, Image: globalThis.Image, warn: console.warn, log: console.log };
    const warnings = [];
    globalThis.fetch = network.fetch; globalThis.Image = network.Image;
    console.warn = message => warnings.push(String(message));
    try { return await run(warnings); }
    finally { globalThis.fetch = saved.fetch; globalThis.Image = saved.Image; console.warn = saved.warn; }
}

test("assets: a missing required image still fails the load (unchanged)", async () => {
    const { AssetManager } = await import("../src/core/Assets/AssetManager.js");
    await withNetwork(fakeNetwork({}, ["gone.png"]), async () => {
        const assets = new AssetManager({ shared: false });
        assets.QueueImage("hero", "http://game/hero.png");
        assets.QueueImage("gone", "http://game/gone.png");
        await assert.rejects(assets.LoadAll(), /failed to load image/);
    });
});

test("assets: a missing optional image warns, resolves to its fallback or null, and the game loads", async () => {
    const { AssetManager } = await import("../src/core/Assets/AssetManager.js");
    await withNetwork(fakeNetwork({}, ["gone.png", "also-gone.png"]), async warnings => {
        const assets = new AssetManager({ shared: false });
        assets.QueueImage("hero", "http://game/hero.png");
        assets.QueueImage("placeholder", "http://game/placeholder.png");
        assets.QueueImage("portrait", "http://game/gone.png", { optional: true, fallback: "placeholder" });
        assets.QueueImage("banner", "http://game/also-gone.png", { required: false });
        await assets.LoadAll();
        assert.equal(assets.GetImage("hero").name, "http://game/hero.png");
        assert.equal(assets.GetImage("portrait").name, "http://game/placeholder.png", "fallback asset");
        assert.equal(assets.GetImage("banner"), null);
        assert.equal(assets.IsMissing("portrait", "image"), true);
        assert.equal(assets.IsMissing("hero", "image"), false);
        assert.equal(warnings.filter(w => w.includes("optional image")).length, 2, "one warning each");
        assets.GetImage("banner"); assets.GetImage("banner");
        assert.equal(warnings.filter(w => w.includes("'banner' not found")).length, 0, "no per-frame warnings");
    });
});

test("assets: optional JSON from a manifest; old manifests load the same", async () => {
    const { AssetManager } = await import("../src/core/Assets/AssetManager.js");
    const { ResourceManifestLoader } = await import("../src/core/Assets/ResourceManifestLoader.js");
    const files = {
        "http://game/config/resources.json": {
            images: [{ name: "hero", path: "../img/hero.png" }],
            jsons: [{ name: "level", path: "level.json" }, { name: "extra", path: "extra.json", optional: true }],
        },
        "http://game/config/level.json": { id: 1 },
    };
    await withNetwork(fakeNetwork(files), async () => {
        const assets = new AssetManager({ shared: false });
        await ResourceManifestLoader.Load("http://game/config/resources.json", assets);
        assert.deepEqual(assets.GetJson("level"), { id: 1 });
        assert.equal(assets.GetJson("extra"), null);
        assert.equal(assets.GetImage("hero").name, "http://game/img/hero.png");
    });
});

test("assets: a lazy image requested by the UI starts loading and is drawn once ready", async () => {
    const { AssetManager } = await import("../src/core/Assets/AssetManager.js");
    const network = fakeNetwork({});
    await withNetwork(network, async warnings => {
        const assets = new AssetManager({ shared: false });
        assets.RegisterImage("icon", "http://game/icon.png");
        assert.equal(network.requested.length, 0, "lazy: nothing fetched at registration");
        assert.equal(assets.RequestImage("icon"), null, "not loaded yet");
        assert.equal(assets.RequestImage("icon"), null);
        assert.equal(network.requested.length, 1, "one request");
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(assets.RequestImage("icon").name, "http://game/icon.png");
        assert.equal(assets.RequestImage("unknown"), null);
        assert.equal(warnings.length, 0, "RequestImage never warns");
    });
});

test("assets: texture atlases from the manifest's atlases group (image list tried in order)", async () => {
    const { AssetManager } = await import("../src/core/Assets/AssetManager.js");
    const { ResourceManifestLoader } = await import("../src/core/Assets/ResourceManifestLoader.js");
    const files = {
        "http://game/resources.json": {
            atlases: [
                { name: "ui", path: "ui/atlas.json", image: ["atlas.webp", "atlas.png"] },
                { name: "extra", path: "ui/missing.json", optional: true },
            ],
        },
        "http://game/ui/atlas.json": { image: "atlas.png", sprites: { "panels/dark": { rect: { x: 0, y: 0, width: 32, height: 32 }, nineSlice: { left: 8, top: 8, right: 8, bottom: 8 } } } },
    };
    const network = fakeNetwork(files, ["atlas.webp"]);
    await withNetwork(network, async () => {
        const assets = new AssetManager({ shared: false });
        await ResourceManifestLoader.Load("http://game/resources.json", assets);
        const atlas = assets.GetAtlas("ui");
        assert.equal(atlas.image.name, "http://game/ui/atlas.png", "webp failed, png relative to the atlas JSON");
        assert.equal(atlas.Region("panels/dark").border.left, 8);
        assert.equal(assets.GetAtlas("extra"), null, "optional atlas missing");
        assert.ok(network.requested.includes("http://game/ui/atlas.webp"));
        assert.throws(() => ResourceManifestLoader.Validate({ atlases: [{ name: "x" }] }), /requires a name and path/);
        // Managers without atlas support (custom ones) skip the group.
        const custom = { QueueImage() {}, LoadAll: async () => {} };
        await ResourceManifestLoader.Load("http://game/resources.json", custom);
    });
});
