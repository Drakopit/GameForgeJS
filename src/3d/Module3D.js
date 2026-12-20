import { OBJLoader } from "./Assets/OBJLoader.js";
import { ModelLoader } from "./Assets/ModelLoader.js";
import { WebGL3DRenderer } from "./Render3D/Renderer/WebGL3DRenderer.js";
import { LoadRadiance } from "./Render3D/Texture/Radiance.js";

/**
 * Optional model loading and WebGL2 rendering; no implicit dependency on 2D UI. `.hdr` images
 * (resources.json `images`) load as linear float data (`LoadRadiance`), e.g. for `lighting.ibl`.
 */
export function module3D(options = {}) {
    return {
        id: "3d",
        setup(context) {
            context.registerAssetLoader("model", (entry, assets) => {
                // An AssetManager load session (opt-in) also covers the model's own reads.
                const session = assets?.loadSession ?? null;
                return String(entry.path).split(/[?#]/, 1)[0].toLowerCase().endsWith(".obj")
                    ? OBJLoader.Load(entry.path)
                    : session ? ModelLoader.Load(entry.path, { session, assetId: `model:${entry.name}`, priority: entry.options?.priority }) : ModelLoader.Load(entry.path);
            });
            context.registerAssetLoader("image/hdr", entry => LoadRadiance(entry.path));
            const renderers = new Set();
            context.onDispose(() => {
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
