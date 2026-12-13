// A 3D scene document whose nodes carry `Material` JSON (textured, legacy and ggx), drawn through
// SceneManifest3D with a stand-in asset resolver, and the hash of the GL calls of two frames
// (shader sources and texture uploads included). `root` picks the engine checkout, so the same
// scene can be hashed on master to record the "legacy unchanged" reference.
import { createHash } from "node:crypto";
import { LoggingGL } from "./LegacyScene.mjs";

// Node has no DOM: a canvas stand-in class makes Texture upload these images synchronously.
globalThis.HTMLCanvasElement ??= class HTMLCanvasElement {};
const image = (name, width) => Object.assign(Object.create(globalThis.HTMLCanvasElement.prototype), { width, height: 4, name, toJSON: () => name });

/** Fake decoded images (the renderer only reads width / height when uploading). */
export const IMAGES = Object.freeze(Object.fromEntries(["albedo", "normal", "orm", "ao", "emissive", "height", "rough"]
    .map((name, index) => [name, image(name, 4 + index)])));

/** A resolver like the editor's: images by name, textures cached per name and options, `lenient` optional. */
export function Resolver(Texture, { lenient = false } = {}) {
    const cache = new Map();
    return {
        lenient,
        image: name => IMAGES[name] ?? null,
        texture(name, options = {}) {
            const image = this.image(name);
            if (!image) return null;
            const key = `${name}|${JSON.stringify(options)}`;
            if (!cache.has(key)) cache.set(key, Texture.FromImage(image, options));
            return cache.get(key);
        },
        shader: () => null,
        model: () => false,
        json: () => null,
    };
}

/** Every slot named, legacy (no brdf): the material a scene written before SC1-04 has. */
export const LEGACY_TEXTURED = Object.freeze({
    albedoColor: [0.8, 0.7, 0.6, 1], albedoMap: "albedo", normalMap: "normal", ormMap: "orm", aoMap: "ao",
    emissiveMap: "emissive", heightMap: "height", roughnessMap: "rough", roughness: 0.6, metallic: 0.2, heightScale: 0.02,
});

export function MaterialScene(materials) {
    return {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "materials", name: "materials",
        settings: { camera: { position: [6, 5, 8], target: [0, 0, 0] } },
        nodes: [
            { id: "sun", type: "Light3D", transform: { position: [0, 5, 0] }, components: { Light: { type: "directional", castShadow: true } } },
            { id: "fill", type: "Light3D", transform: {}, components: { Light: { type: "ambient" } } },
            ...materials.map((material, index) => ({
                id: `m${index}`, type: "Node3D", transform: { position: [index * 1.5, 0, 0] },
                components: { Mesh: { type: index % 2 ? "sphere" : "cube" }, ...(material === undefined ? {} : { Material: material }) },
            })),
        ],
    };
}

/** Builds `scene` with `engine` (the gameforgejs/3d module) and hashes two frames of GL calls. */
export function MaterialFrames(engine, scene, { lenient = false, options = {} } = {}) {
    const gl = LoggingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new engine.WebGL3DRenderer(canvas, { assets: null, aa: null, ...options }); // #113: the pre-FXAA-default frames
    const built = engine.SceneManifest3D.Create(scene, { aspect: 640 / 360, assets: Resolver(engine.Texture, { lenient }) });
    const start = gl.log.length;
    for (let frame = 0; frame < 2; frame++) renderer.Render(built.scene, built.camera);
    const log = gl.log.slice(start);
    return { built, log, hash: createHash("sha256").update(log.join("\n")).digest("hex") };
}
