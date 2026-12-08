import { Component } from "../../core/Component.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { ShaderMaterial } from "../Render3D/Material/ShaderMaterial.js";
import { ParticleEmitter } from "../../core/Particles/ParticleEmitter.js";
import { ShaderAsset } from "../Render3D/Shader/ShaderAsset.js";
import { TextureAtlas } from "../../core/UI/TextureAtlas.js";

const SPRITES = { soft: 0, circle: 1, square: 2 };

/**
 * The particle vertex stage: each particle is a camera-facing quad built here (position = particle
 * centre, uv = corner, normal = (size, rotation in radians, sheet frame), tangent = RGBA colour).
 * It writes the varyings of `gf_fragment` (vWorldPosition, vNormal facing the camera, vUv inside
 * the atlas frame / sheet cell, vTbn, vShadowCoord) and `vInstanceColor` = the particle's colour,
 * so an unlit `.gfshader` from the shader tool can be a particle's fragment stage unchanged.
 */
export const PARTICLE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aTangent;
uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProjection;
uniform vec4 gfParticleFrame;
uniform vec2 gfParticleSheet;
uniform float gfParticleAlign;
out vec3 vWorldPosition;
out vec3 vNormal;
out vec2 vUv;
out mat3 vTbn;
out vec4 vShadowCoord;
out vec4 vInstanceColor;
out vec2 vCorner;
void main() {
    vec4 world = uModel * vec4(aPosition, 1.0);
    vec2 corner = (aUv * 2.0 - 1.0) * aNormal.x * 0.5;
    float c = cos(aNormal.y);
    float s = sin(aNormal.y);
    vec2 turned = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
    bool ground = gfParticleAlign > 0.5;
    // Ground-aligned quads lie flat (rings, pulses, decals); the others face the camera.
    if (ground) world.xyz += vec3(turned.x, 0.0, -turned.y);
    vWorldPosition = world.xyz;
    vec4 view = uView * world;
    if (!ground) view.xy += turned;
    vec2 sheet = max(floor(gfParticleSheet), vec2(1.0));
    vec2 cell = vec2(mod(aNormal.z, sheet.x), floor(aNormal.z / sheet.x));
    vec2 local = vec2((cell.x + aUv.x) / sheet.x, 1.0 - (cell.y + 1.0 - aUv.y) / sheet.y);
    vUv = gfParticleFrame.xy + local * gfParticleFrame.zw;
    vCorner = aUv;
    mat3 toWorld = ground ? mat3(1.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0) : transpose(mat3(uView));
    vNormal = normalize(toWorld * vec3(0.0, 0.0, 1.0));
    vTbn = mat3(normalize(toWorld * vec3(1.0, 0.0, 0.0)), normalize(toWorld * vec3(0.0, 1.0, 0.0)), vNormal);
    vShadowCoord = vec4(0.0);
    vInstanceColor = aTangent;
    gl_Position = uProjection * view;
}`;

/** Properties every particle material has (the vertex stage reads them). */
const FRAME_PROPERTIES = Object.freeze([
    Object.freeze({ name: "gfParticleFrame", type: "vec4", default: [0, 0, 1, 1] }),
    Object.freeze({ name: "gfParticleSheet", type: "vec2", default: [1, 1] }),
    Object.freeze({ name: "gfParticleAlign", type: "float", default: 0 }),
]);

/**
 * The built-in particle shader: soft / circle / square sprites, or a texture (an image or an atlas
 * frame, optionally a flipbook sheet) tinted by the particle's colour.
 */
export const PARTICLE_SHADER = Object.freeze({
    format: "gameforge.shader",
    version: 1,
    name: "Particles",
    domain: "unlit",
    description: "Camera-facing particle sprites (ParticleRenderer3D).",
    properties: [
        { name: "sprite", type: "float", default: 0 },
        { name: "gfParticleTextured", type: "float", default: 0 },
        { name: "gfParticleTexture", type: "texture", default: "white" },
        ...FRAME_PROPERTIES,
    ],
    render: { transparent: true, depthWrite: false, cull: "none" },
    glsl: {
        vertex: PARTICLE_VERTEX,
        fragment: `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vCorner;
in vec4 vInstanceColor;
in vec3 vWorldPosition;
uniform float sprite;
uniform float gfParticleTextured;
uniform sampler2D gfParticleTexture;
uniform bool uReflectionClip;
uniform float uReflectionClipHeight;
out vec4 outColor;
void main() {
    if (uReflectionClip && vWorldPosition.y < uReflectionClipHeight) discard;
    vec4 color = vInstanceColor;
    if (gfParticleTextured > 0.5) {
        color *= texture(gfParticleTexture, vUv);
    } else {
        vec2 p = vCorner * 2.0 - 1.0;
        float d = dot(p, p);
        color.a *= sprite < 0.5 ? pow(max(0.0, 1.0 - d), 2.0) : (sprite < 1.5 ? step(d, 1.0) : 1.0);
    }
    if (color.a <= 0.002) discard;
    outColor = color;
}`,
    },
});

/**
 * A particle material's shader from a `.gfshader` (the editor's shader tool): its fragment stage
 * and properties over the particle vertex stage. Throws for a document that is not a shader.
 * @param {any} source - The .gfshader JSON, text or ShaderAsset. @param {string} [name]
 */
export function ParticleShader(source, name) {
    const asset = ShaderAsset.Parse(source, { name });
    const properties = asset.properties.filter(property => !FRAME_PROPERTIES.some(frame => frame.name === property.name)).map(property => ({ ...property }));
    return {
        format: "gameforge.shader", version: 1, name: `${asset.name} (particles)`, domain: "unlit",
        properties: [...properties, ...FRAME_PROPERTIES],
        render: { transparent: true, depthWrite: false, cull: "none", ...(asset.render.blend === "additive" ? { blend: "additive" } : {}) },
        glsl: { vertex: PARTICLE_VERTEX, fragment: asset.fragment },
    };
}

/**
 * Draws a `ParticleEmitter` in a Scene3D as one dynamic mesh (one draw call), in the
 * editor's viewport and in Play alike. The emitter's material settings pick the look:
 * `texture` (an image name), `frame` ("atlas:region" of a texture atlas), `sheet` (a flipbook
 * grid inside the image or frame) and `shader` (a `.gfshader` name, drawn by `ParticleShader`).
 * Names resolve through the emitter's `assets` (`images`, `atlases`, `shaders` or their getters);
 * until one is loaded the built-in sprite is drawn.
 *
 * @example
 * level.AddEntity(new ParticleRenderer3D(level.scene, emitter));
 */
export class ParticleRenderer3D extends Component {
    /**
     * @param {import("../Render3D/Scene/Scene3D.js").Scene3D|null} scene - Where the mesh is added (on start).
     * @param {import("../../core/Particles/ParticleEmitter.js").ParticleEmitter} emitter
     * @param {{assets?: any}} [options] - Where material names resolve (default: the emitter's assets).
     */
    constructor(scene, emitter, { assets = null } = {}) {
        super();
        this.scene = scene;
        this.emitter = emitter;
        this.assets = assets;
        this.defaultMaterial = new ShaderMaterial({ shader: PARTICLE_SHADER, name: "Particles" });
        this.material = this.defaultMaterial;
        /** The material settings the current material was built for ("" = not resolved yet). */
        this.materialKey = null;
        /** Why the configured texture / frame / shader is not drawn (null when it is). */
        this.materialProblem = null;
        this.mesh = null;
        this.Rebuild();
    }

    /** Re-creates the batch when the emitter's capacity changed. */
    Rebuild() {
        const capacity = this.emitter.capacity;
        if (this.mesh && this.capacityBuilt === capacity) return;
        const wasAdded = this.mesh && this.added;
        if (wasAdded) this.scene?.Remove(this.mesh);
        const vertices = capacity * 4;
        const uvs = new Float32Array(vertices * 2);
        const indices = new (vertices > 65535 ? Uint32Array : Uint16Array)(capacity * 6);
        for (let p = 0; p < capacity; p++) {
            uvs.set([0, 0, 1, 0, 1, 1, 0, 1], p * 8);
            const v = p * 4;
            indices.set([v, v + 1, v + 2, v, v + 2, v + 3], p * 6);
        }
        this.geometry = new Geometry3D({
            positions: new Float32Array(vertices * 3),
            normals: new Float32Array(vertices * 3),
            uvs,
            tangents: new Float32Array(vertices * 4),
            indices,
        });
        this.mesh = new Mesh({ name: `${this.emitter.name || "Particles"} (particles)`, geometry: this.geometry, material: this.material, castShadow: false, receiveShadow: false, frustumCulled: false });
        this.capacityBuilt = capacity;
        if (wasAdded) this.scene?.Add(this.mesh);
    }

    OnStart() {
        this.scene?.Add(this.mesh);
        this.added = true;
    }

    /** The assets material names resolve through. */
    Assets() {
        return this.assets ?? this.emitter?.assets ?? null;
    }

    /**
     * Picks the material for the emitter's `texture` / `frame` / `sheet` / `shader`; retried each
     * frame while a named resource is not loaded yet.
     */
    UpdateMaterial() {
        const s = this.emitter.settings;
        const key = `${s.shader}|${s.texture}|${s.frame}`;
        if (key === this.materialKey) return;
        const assets = this.Assets();
        let material = this.defaultMaterial, problem = null, resolved = true;
        // The image and its rect (uv, origin bottom-left as uploaded) for texture / frame.
        let image = null, rect = [0, 0, 1, 1];
        if (s.frame) {
            const { atlas: atlasName, region } = TextureAtlas.Split(s.frame);
            const atlas = atlasName ? assets?.atlases?.[atlasName] ?? assets?.GetAtlas?.(atlasName) ?? null : null;
            const area = atlas?.Lookup?.(region) ?? null;
            const source = atlas?.image ?? null;
            const width = source?.naturalWidth || source?.width || 0, height = source?.naturalHeight || source?.height || 0;
            if (!atlas) { problem = `atlas "${atlasName ?? s.frame}" is not loaded`; resolved = false; }
            else if (!area) problem = `atlas "${atlasName}" has no region "${region}"`;
            else if (!width || !height) { problem = `atlas "${atlasName}" image is not loaded`; resolved = false; }
            else {
                image = source;
                rect = [area.x / width, 1 - (area.y + area.height) / height, area.width / width, area.height / height];
            }
        } else if (s.texture) {
            image = assets?.images?.[s.texture] ?? assets?.GetImage?.(s.texture) ?? null;
            if (!image) { problem = `image "${s.texture}" is not loaded`; resolved = false; }
        }
        if (s.shader) {
            const source = assets?.shaders?.[s.shader] ?? assets?.GetShader?.(s.shader) ?? null;
            if (!source) { problem = `shader "${s.shader}" is not loaded`; resolved = false; }
            else {
                try {
                    material = this.customMaterials?.get(source) ?? new ShaderMaterial({ shader: ParticleShader(source, s.shader), name: s.shader });
                    (this.customMaterials ??= new Map()).set(source, material);
                    // A texture property of the shader takes the emitter's image when it has one.
                    const textureProperty = material.asset.properties.find(property => property.type === "texture");
                    if (image && textureProperty) material.SetProperty(textureProperty.name, image);
                } catch (error) {
                    problem = `shader "${s.shader}": ${error.message}`;
                    material = this.defaultMaterial;
                }
            }
        }
        if (material === this.defaultMaterial) {
            material.SetProperty("gfParticleTextured", image ? 1 : 0);
            material.SetProperty("gfParticleTexture", image ?? "white");
        }
        material.SetProperty("gfParticleFrame", rect);
        this.material = material;
        if (this.mesh) this.mesh.material = material;
        if (problem !== this.materialProblem && problem) console.warn(`ParticleRenderer3D "${this.emitter.name}": ${problem}; drawing the built-in sprite.`);
        this.materialProblem = problem;
        this.materialKey = resolved ? key : null;
    }

    /** Copies the live particles into the batch (call once per frame, after the emitter's update). */
    Sync() {
        this.Rebuild();
        this.UpdateMaterial();
        const settings = this.emitter.settings;
        this.material.blend = settings.blend;
        if (this.material === this.defaultMaterial) this.material.SetProperty("sprite", SPRITES[settings.sprite] ?? 0);
        else this.ApplyShaderProperties(settings);
        this.material.SetProperty("gfParticleSheet", settings.sheet);
        this.material.SetProperty("gfParticleAlign", settings.align === "ground" ? 1 : 0);
        const { positions, normals, tangents } = this.geometry;
        let p = 0;
        this.emitter.ForEach((x, y, z, color, size, angle = 0, frame = 0) => {
            for (let corner = 0; corner < 4; corner++) {
                const v = p * 4 + corner;
                positions[v * 3] = x; positions[v * 3 + 1] = y; positions[v * 3 + 2] = z;
                normals[v * 3] = size; normals[v * 3 + 1] = angle; normals[v * 3 + 2] = frame;
                tangents.set(color, v * 4);
            }
            p++;
        });
        // Unused slots collapse to nothing.
        normals.fill(0, p * 12);
        this.geometry.MarkUpdated();
    }

    /**
     * A custom shader's `shaderProperties` (unknown names are reported once and skipped) and its
     * `lifeProperty`: the life fraction (0..1) of the emitter's first live particle, for
     * one-particle effects (a ground pulse's phase).
     */
    ApplyShaderProperties(settings) {
        const material = this.material;
        const values = settings.shaderProperties && typeof settings.shaderProperties === "object" ? settings.shaderProperties : {};
        for (const [name, value] of Object.entries(values)) {
            if (!material.asset.GetProperty(name)) { this.WarnOnce(`property:${name}`, `shader "${settings.shader}" has no property ${name}`); continue; }
            try { material.SetProperty(name, value); } catch (error) { this.WarnOnce(`value:${name}`, error.message); }
        }
        const life = settings.lifeProperty;
        if (life && material.asset.GetProperty(life)?.type === "float") {
            let t = 0;
            const emitter = this.emitter;
            if (emitter.count > 0) { const d = emitter.data; t = Math.min(1, d[6] / d[7]); }
            material.SetProperty(life, t);
        }
    }

    WarnOnce(key, message) {
        this.warned ??= new Set();
        if (this.warned.has(key)) return;
        this.warned.add(key);
        console.warn(`ParticleRenderer3D "${this.emitter.name}": ${message}`);
    }

    OnUpdate() {
        this.Sync();
    }

    OnDestroy() {
        if (this.added) this.scene?.Remove(this.mesh);
        this.added = false;
        this.scene = null;
    }
}

/**
 * Code-first 3D particles: a ParticleEmitter drawn in `scene` (one level entity).
 * @param {any} scene - The Scene3D. @param {Record<string, any>} [settings] - `ParticleEmitter` values.
 * @param {{target?: any, name?: string}} [options]
 * @example
 * level.AddEntity(Particles3D(level.scene, { rate: 30, blend: "additive" }, { target: torch }));
 */
export function Particles3D(scene, settings = {}, options = {}) {
    return new ParticleEmitter(settings, { ...options, renderer: emitter => new ParticleRenderer3D(scene, emitter) });
}
