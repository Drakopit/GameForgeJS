import { OBJLoader } from "./Assets/OBJLoader.js";
import { ModelLoader, ModelSourceCache } from "./Assets/ModelLoader.js";
import { WebGL3DRenderer } from "./Render3D/Renderer/WebGL3DRenderer.js";
import { LoadRadiance } from "./Render3D/Texture/Radiance.js";
import { MeshLodBake } from "./Render3D/Mesh/MeshLodBake.js";

/**
 * Optional model loading and WebGL2 rendering; no implicit dependency on 2D UI. `.hdr` images
 * (resources.json `images`) load as linear float data (`LoadRadiance`), e.g. for `lighting.ibl`.
 * A model entry's `lods` (a `.lods.bin` next to the model, relative to it) loads with the model:
 * its baked levels of detail replace decimation at load (see `MeshLodBake`).
 */
/** MF-10: one glTF source cache per asset store (its documents share buffers and images by URL). */
const SOURCE_CACHES = new WeakMap();
function sourceCacheOf(assets) {
    if (!assets || typeof assets !== "object") return new ModelSourceCache();
    let cache = SOURCE_CACHES.get(assets);
    if (!cache) SOURCE_CACHES.set(assets, cache = new ModelSourceCache());
    return cache;
}

export function module3D(options = {}) {
    return {
        id: "3d",
        setup(context) {
            context.registerAssetLoader("model", (entry, assets) => {
                // An AssetManager load session (opt-in) also covers the model's own reads.
                const session = assets?.loadSession ?? null;
                // MF-10: the documents of this asset store share their buffers and images by URL.
                const sources = sourceCacheOf(assets);
                const model = String(entry.path).split(/[?#]/, 1)[0].toLowerCase().endsWith(".obj")
                    ? OBJLoader.Load(entry.path)
                    : session ? ModelLoader.Load(entry.path, { session, sources, assetId: `model:${entry.name}`, priority: entry.options?.priority }) : ModelLoader.Load(entry.path, { sources });
                const lods = entry.options?.lods;
                if (typeof lods !== "string" || !lods) return model;
                const url = new URL(lods, new URL(entry.path, globalThis.location?.href ?? "http://localhost/")).href;
                return Promise.all([model, MeshLodBake.Load(url)]).then(([parts, baked]) => {
                    if (baked && parts && typeof parts === "object") MeshLodBake.Attach(parts, baked);
                    return parts;
                });
            });
            context.registerAssetLoader("image/hdr", entry => LoadRadiance(entry.path));
            const renderers = new Set();
            context.onDispose(() => {
                if (context.assets) SOURCE_CACHES.get(context.assets)?.Clear();
                for (const renderer of renderers) renderer.Dispose();
                // The game is over: its contexts' shared programs go too (kept across level changes until now).
                for (const renderer of renderers) WebGL3DRenderer.ReleaseContext(renderer.gl);
                renderers.clear();
                context.services.delete("renderer3d");
                context.services.delete("createRenderer3d");
            });
            const createRenderer = (canvas, overrides = {}) => {
                const renderer = new WebGL3DRenderer(canvas, { ...options, ...overrides, assets: context.assets });
                renderers.add(renderer);
                return renderer;
            };
            context.services.set("createRenderer3d", createRenderer);
            if (context.canvas) context.services.set("renderer3d", createRenderer(context.canvas));
        },
    };
}
