// @ts-check
/**
 * Schemas of the runtime components a scene node can carry (`node.components.<Name>`):
 * field types, defaults and ranges. The runtime reads its settings through `Resolve`, and the
 * editor builds its inspector from `Fields`, so a field exists in one place only.
 *
 * Field types: number, range (slider), boolean, string, select, color (RGBA 0..1), vec2, vec3,
 * audio / image (resource names), gradient ([[t, [r,g,b,a]], …]), curve ([[t, value], …]) and json.
 * A `string` field may carry `resource` (`vfx`, `shader`, `atlasFrame`): the kind of project
 * resource it names, so an editor can offer a picker; the value stays a plain string.
 * A `json` field may carry `points` (`{ space: "xz" | "xyz", closed?, min?, rect? }`): its value is
 * a list of points in the node's space (`[x, z]` on the node's y = 0 plane, or `[x, y, z]`), a
 * polygon when `closed`, with at least `min` points; `rect` names a `vec2` field whose rectangle
 * (centred on the node) the list replaces while it is empty. An editor can then offer a point
 * gizmo in its view; the value stays plain arrays.
 *
 * @example
 * const settings = SceneComponents.Resolve("ParticleEmitter", node.components.ParticleEmitter);
 */
export class SceneComponents {
    static ANCHORS = Object.freeze(["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right", "stretch"]);

    static SCHEMAS = Object.freeze({
        AudioSource: Object.freeze({
            label: "Audio Source",
            fields: Object.freeze([
                { key: "clip", type: "audio", default: "" },
                { key: "mode", type: "select", options: ["sound", "music"], default: "sound" },
                { key: "volume", type: "range", min: 0, max: 1, step: 0.01, default: 1 },
                { key: "pitch", type: "range", min: 0.25, max: 4, step: 0.01, default: 1 },
                { key: "loop", type: "boolean", default: false },
                { key: "playOnStart", type: "boolean", default: true },
                { key: "fade", type: "number", min: 0, max: 30, step: 0.1, default: 1 },
                { key: "spatial", type: "boolean", default: false },
                { key: "minDistance", type: "number", min: 0, step: 0.5, default: 1 },
                { key: "maxDistance", type: "number", min: 0, step: 1, default: 30 },
            ].map(Object.freeze)),
        }),
        ParticleEmitter: Object.freeze({
            label: "Particle Emitter",
            fields: Object.freeze([
                { key: "playOnStart", type: "boolean", default: true },
                { key: "loop", type: "boolean", default: true },
                { key: "duration", type: "number", min: 0.05, max: 600, step: 0.1, default: 2 },
                { key: "rate", type: "number", min: 0, max: 5000, step: 1, default: 20 },
                { key: "burst", type: "number", min: 0, max: 5000, step: 1, default: 0 },
                { key: "maxParticles", type: "number", min: 1, max: 5000, step: 1, default: 200 },
                { key: "lifetime", type: "vec2", min: 0.01, step: 0.05, default: [0.8, 1.6] },
                { key: "speed", type: "vec2", min: 0, step: 0.1, default: [1, 3] },
                { key: "direction", type: "vec3", step: 0.1, default: [0, 1, 0] },
                { key: "spread", type: "range", min: 0, max: 180, step: 1, default: 25 },
                { key: "gravity", type: "vec3", step: 0.1, default: [0, -2, 0] },
                { key: "shape", type: "select", options: ["point", "sphere", "box", "cone"], default: "point" },
                { key: "shapeSize", type: "vec3", min: 0, step: 0.1, default: [0.5, 0.5, 0.5] },
                { key: "space", type: "select", options: ["world", "local"], default: "world" },
                { key: "colorOverLife", type: "gradient", default: [[0, [1, 0.85, 0.4, 1]], [1, [1, 0.3, 0.1, 0]]] },
                { key: "sizeOverLife", type: "curve", default: [[0, 0.25], [1, 0.05]] },
                { key: "blend", type: "select", options: ["alpha", "additive"], default: "additive" },
                { key: "sprite", type: "select", options: ["soft", "circle", "square"], default: "soft" },
                { key: "seed", type: "number", min: 0, step: 1, default: 0 },
                // Added with gameforge.vfx/1; the defaults draw exactly what the fields above drew.
                { key: "startDelay", type: "number", min: 0, max: 600, step: 0.05, default: 0 },
                { key: "bursts", type: "json", default: [] },
                { key: "rotation", type: "vec2", step: 1, default: [0, 0] },
                { key: "spin", type: "vec2", step: 1, default: [0, 0] },
                { key: "sizeScale", type: "vec2", min: 0, step: 0.05, default: [1, 1] },
                { key: "texture", type: "image", default: "" },
                { key: "frame", type: "string", resource: "atlasFrame", default: "" },
                { key: "sheet", type: "vec2", min: 1, max: 64, step: 1, default: [1, 1] },
                { key: "frameMode", type: "select", options: ["life", "random", "fixed"], default: "life" },
                { key: "shader", type: "string", resource: "shader", default: "" },
                { key: "minQuality", type: "number", min: 0, max: 3, step: 1, default: 0 },
                { key: "align", type: "select", options: ["camera", "ground"], default: "camera" },
                { key: "shaderProperties", type: "json", default: {} },
                { key: "lifeProperty", type: "string", default: "" },
                // G17 (SC1-26), 3D only (ParticleRenderer3D); the defaults draw exactly what the
                // fields above drew. renderMode "stretched": quads stretched along the velocity,
                // `stretch` seconds of motion long (plus the size). soft: fade distance in world
                // units where a quad meets the opaque scene (0 = off; reads the G16 scene depth).
                // emissive: colour multiplier, > 1 is HDR light that feeds bloom (LDR clamps it).
                { key: "renderMode", type: "select", options: ["billboard", "stretched"], default: "billboard" },
                { key: "stretch", type: "number", min: 0, max: 10, step: 0.01, default: 0.1 },
                { key: "soft", type: "number", min: 0, max: 100, step: 0.05, default: 0 },
                { key: "emissive", type: "number", min: 0, max: 1000, step: 0.1, default: 1 },
                // SC2-11: ground collision (y up). "plane": the horizontal plane y = collisionPlane
                // (world units); "scene": the level's physics colliders (terrain heightfields
                // included), one ray per moving particle along its step. A hit puts the particle on
                // the surface, keeps `bounce` of its speed into it (reflected) and loses
                // `collisionFriction` of its speed along it, and `collisionLife` of its remaining
                // life (1: it dies on the first hit). "none" (default) changes nothing.
                { key: "collision", type: "select", options: ["none", "plane", "scene"], default: "none" },
                { key: "collisionPlane", type: "number", step: 0.1, default: 0 },
                { key: "bounce", type: "range", min: 0, max: 1, step: 0.01, default: 0.3 },
                { key: "collisionFriction", type: "range", min: 0, max: 1, step: 0.01, default: 0.2 },
                { key: "collisionLife", type: "range", min: 0, max: 1, step: 0.01, default: 0 },
                // #189: turbulence: the strength (units/s²) of a smooth, divergence-free swirling
                // field the particles drift through, `turbulenceScale` units per swirl, changing
                // `turbulenceSpeed` times per second (0 = off); drag: share of the velocity lost per
                // second, e^(−drag·t) (0 = none). With both 0 nothing changes.
                { key: "turbulence", type: "number", min: 0, max: 1000, step: 0.1, default: 0 },
                { key: "turbulenceScale", type: "number", min: 0.01, max: 1000, step: 0.1, default: 2 },
                { key: "turbulenceSpeed", type: "number", min: 0, max: 100, step: 0.05, default: 0.25 },
                { key: "drag", type: "number", min: 0, max: 100, step: 0.05, default: 0 },
            ].map(Object.freeze)),
        }),
        VisualEffect: Object.freeze({
            label: "Visual Effect",
            fields: Object.freeze([
                { key: "effect", type: "string", resource: "vfx", default: "" },
                { key: "playOnStart", type: "boolean", default: true },
                { key: "loop", type: "select", options: ["effect", "on", "off"], default: "effect" },
                { key: "seed", type: "number", min: 0, step: 1, default: 0 },
                { key: "timeScale", type: "range", min: 0, max: 4, step: 0.05, default: 1 },
            ].map(Object.freeze)),
        }),
        UICanvas: Object.freeze({
            label: "UI Canvas",
            fields: Object.freeze([
                { key: "initialData", type: "json", default: {} },
                { key: "referenceSize", type: "vec2", min: 1, step: 1, default: [960, 540] },
                { key: "scaleMode", type: "select", options: ["fit", "none"], default: "fit" },
                { key: "fontFamily", type: "string", default: "system-ui, sans-serif" },
                { key: "skin", type: "string", default: "" },
                { key: "visible", type: "boolean", default: true },
            ].map(Object.freeze)),
        }),
        UIElement: Object.freeze({
            label: "UI Element",
            fields: Object.freeze([
                { key: "kind", type: "select", options: ["panel", "text", "progress", "button", "image", "meter"], default: "text" },
                { key: "anchor", type: "select", options: this.ANCHORS, default: "top-left" },
                { key: "offset", type: "vec2", step: 1, default: [16, 16] },
                { key: "size", type: "vec2", min: 0, step: 1, default: [200, 40] },
                { key: "text", type: "string", default: "" },
                { key: "align", type: "select", options: ["left", "center", "right"], default: "left" },
                { key: "fontWeight", type: "number", min: 0, max: 1000, step: 100, default: 0 },
                { key: "fontSize", type: "number", min: 4, max: 200, step: 1, default: 18 },
                { key: "color", type: "color", default: [1, 1, 1, 1] },
                { key: "background", type: "color", default: [0.06, 0.08, 0.12, 0.72] },
                { key: "radius", type: "number", min: 0, max: 200, step: 1, default: 6 },
                { key: "padding", type: "number", min: 0, max: 200, step: 1, default: 8 },
                { key: "value", type: "string", default: "1" },
                { key: "max", type: "number", min: 0, step: 1, default: 1 },
                { key: "fill", type: "color", default: [0.35, 0.8, 0.45, 1] },
                { key: "direction", type: "select", options: ["auto", "right", "left", "up", "down"], default: "auto" },
                { key: "action", type: "string", default: "" },
                { key: "activateOnPress", type: "boolean", default: false },
                { key: "image", type: "image", default: "" },
                { key: "imageRegion", type: "json", default: {} },
                { key: "style", type: "string", default: "" },
                { key: "enabled", type: "boolean", default: true },
                { key: "selected", type: "boolean", default: false },
                { key: "visible", type: "boolean", default: true },
            ].map(Object.freeze)),
        }),
        AnimationPlayer: Object.freeze({
            label: "Animation Player",
            fields: Object.freeze([
                { key: "initial", type: "string", default: "" },
                { key: "playOnStart", type: "boolean", default: true },
                { key: "speed", type: "range", min: 0, max: 4, step: 0.05, default: 1 },
                // ANI-01: clips are AnimationClip JSON (gameforge.anim-clip/1 without its schema
                // key), { name, asset } (a clip document) or { name, gltf } (the model's glTF clip).
                { key: "clips", type: "json", default: [] },
                { key: "transitions", type: "json", default: [] },
                { key: "parameters", type: "json", default: {} },
                { key: "layers", type: "json", default: [] },
                { key: "rootMotion", type: "boolean", default: false },
            ].map(Object.freeze)),
        }),
        Skeleton2D: Object.freeze({
            label: "Skeleton 2D",
            fields: Object.freeze([
                // ANI-01: a gameforge.skeleton2d/1 document (bones, slots, skins, IK, animations).
                { key: "skeleton", type: "string", resource: "skeleton2d", default: "" },
                { key: "skin", type: "string", default: "default" },
                { key: "scale", type: "number", min: 0.01, max: 100, step: 0.05, default: 1 },
                { key: "flipX", type: "boolean", default: false },
                { key: "debugBones", type: "boolean", default: false },
            ].map(Object.freeze)),
        }),
        SequencePlayer: Object.freeze({
            label: "Sequence Player",
            fields: Object.freeze([
                { key: "sequence", type: "string", resource: "sequence", default: "" },
                { key: "playOnStart", type: "boolean", default: true },
                { key: "loop", type: "boolean", default: false },
                { key: "speed", type: "range", min: 0, max: 4, step: 0.05, default: 1 },
                { key: "skippable", type: "boolean", default: true },
                // CIN-02: draw the sequence's letterbox, fade and subtitle tracks on the level's UI screen.
                { key: "overlays", type: "boolean", default: true },
            ].map(Object.freeze)),
        }),
    });

    /** Names of the components with a schema, in menu order. */
    static Names() {
        return Object.keys(this.SCHEMAS);
    }

    /** @param {string} name */
    static Has(name) {
        return Object.hasOwn(this.SCHEMAS, name);
    }

    /** @param {string} name @returns {readonly any[]} */
    static Fields(name) {
        return /** @type {Record<string, any>} */ (this.SCHEMAS)[name]?.fields ?? [];
    }

    /** Default values of a component (fresh copies). @param {string} name */
    static Defaults(name) {
        return Object.fromEntries(this.Fields(name).map(field => [field.key, structuredClone(field.default)]));
    }

    /**
     * A component's values over its defaults, numbers clamped to the schema's range and select
     * values checked; unknown keys are kept (games may add their own).
     * @param {string} name
     * @param {Record<string, any>} [values]
     */
    static Resolve(name, values = {}) {
        return this.ResolveFields(this.Fields(name), values);
    }

    /**
     * `Resolve` over any field list in this format (the scene's `Light`, `settings.render`, ...):
     * values over the fields' defaults, numbers clamped, select values checked, unknown keys kept.
     * @param {readonly any[]} fields
     * @param {Record<string, any>} [values]
     */
    static ResolveFields(fields, values = {}) {
        const defaults = Object.fromEntries(fields.map(field => [field.key, structuredClone(field.default)]));
        const result = { ...defaults, ...structuredClone(values ?? {}) };
        for (const field of fields) {
            const value = result[field.key];
            if ((field.type === "number" || field.type === "range") && typeof value === "number") {
                result[field.key] = Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, value));
            } else if ((field.type === "number" || field.type === "range") && typeof value !== "number") {
                result[field.key] = structuredClone(field.default);
            } else if (field.type === "select" && !field.options.includes(value)) {
                result[field.key] = field.default;
            } else if (field.type === "boolean") {
                result[field.key] = Boolean(value);
            } else if ((field.type === "vec2" || field.type === "vec3") && !(Array.isArray(value) && value.length >= (field.type === "vec2" ? 2 : 3))) {
                result[field.key] = structuredClone(field.default);
            }
        }
        return result;
    }
}

