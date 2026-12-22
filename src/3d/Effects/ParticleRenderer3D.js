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

/**
 * G17 (SC1-26): the stretched vertex stage (`renderMode: "stretched"`). A particle's velocity comes
 * in as `aVelocity` (location 11, the geometry's `colors`, only written in this mode); the quad's
 * local +y (the texture's up) follows the velocity on screen (or on the ground for `align:
 * "ground"`), and its length is the size plus `gfParticleStretch` seconds of that motion (width:
 * the size). Rotation is ignored while a particle moves; a still particle is a plain billboard.
 * Derived from PARTICLE_VERTEX, which stays as it was for the billboard mode.
 */
const STRETCHED_VERTEX = PARTICLE_VERTEX
    .replace("uniform float gfParticleAlign;\n", "uniform float gfParticleAlign;\nuniform float gfParticleStretch;\nlayout(location = 11) in vec3 aVelocity;\n")
    .replace(`    vec2 turned = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
    bool ground = gfParticleAlign > 0.5;`, `    bool ground = gfParticleAlign > 0.5;
    vec2 motion = ground ? vec2(aVelocity.x, -aVelocity.z) : (mat3(uView) * aVelocity).xy;
    float speed = length(motion);
    vec2 turned = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
    if (speed > 1e-5) {
        vec2 along = motion / speed;
        vec2 across = vec2(along.y, -along.x);
        vec2 q = aUv - 0.5;
        turned = across * q.x * aNormal.x + along * q.y * (aNormal.x + speed * gfParticleStretch);
    }`);

/**
 * G17 (SC1-26): soft particles. Wraps a particle fragment stage (built-in or `.gfshader`): its
 * `main` runs as before, then its colour output's alpha fades to 0 where the quad nears the opaque
 * scene behind it, linearly over `gfParticleSoft` world units of view depth. The scene depth is the
 * G16 copy (`uSceneDepth`) the renderer makes before the transparent meshes for any material that
 * samples it, so only soft emitters cost the copy. Without a copy (a reflection pass) the depth is
 * the far plane and nothing fades. Both blend modes scale the source by alpha, so fading alpha
 * fades the particle. Returns null for a stage without one colour output (an `out vec4`, or
 * `outColor` of `#include <gf_fragment>` / `<gf_surface>`) and a `main`.
 * @param {string} fragment
 * @returns {string|null}
 */
export function SoftParticleFragment(fragment) {
    const outputs = [...fragment.matchAll(/^\s*(?:layout\s*\([^)]*\)\s*)?out\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+(\w+)\s*;/gm)];
    const main = /\bvoid\s+main\s*\(\s*(?:void\s*)?\)/;
    // gf_fragment (and gf_surface, which includes it) declares `outColor`.
    const included = /#include\s*<gf_(?:fragment|surface)>/.test(fragment) ? ["outColor"] : [];
    const names = [...new Set([...outputs.map(match => match[1]), ...included])];
    if (names.length !== 1 || !main.test(fragment)) return null;
    const output = names[0];
    const declare = (name, declaration) => (new RegExp(`\\buniform\\s+[^;]*\\b${name}\\s*;`).test(fragment) ? "" : `${declaration}\n`);
    return `${fragment.replace(main, "void gfParticleMain()")}
// G17: soft particles (fade where the quad meets the opaque scene; see SoftParticleFragment).
${declare("uSceneDepth", "uniform highp sampler2D uSceneDepth;")}${declare("uInverseProjection", "uniform mat4 uInverseProjection;")}uniform float gfParticleSoft;
float gfParticleSoftFade() {
    vec2 uv = gl_FragCoord.xy / vec2(textureSize(uSceneDepth, 0));
    vec4 scene = uInverseProjection * vec4(vec3(uv, texture(uSceneDepth, uv).r) * 2.0 - 1.0, 1.0);
    vec4 here = uInverseProjection * vec4(vec3(uv, gl_FragCoord.z) * 2.0 - 1.0, 1.0);
    return clamp((here.z / here.w - scene.z / scene.w) / max(gfParticleSoft, 1e-4), 0.0, 1.0);
}
void main() {
    gfParticleMain();
    ${output}.a *= gfParticleSoftFade();
}
`;
}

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
 * A particle shader document (`.gfshader` JSON) as ParticleShader / ParticleVariant return it.
 * @typedef {{format: string, version: number, name: string, domain: string, properties: any[],
 *   render: {transparent: boolean, depthWrite: boolean, cull: string, blend?: string},
 *   glsl: {vertex: string, fragment: string}}} ParticleShaderDocument
 */

/**
 * A particle material's shader from a `.gfshader` (the editor's shader tool): its fragment stage
 * and properties over the particle vertex stage. Throws for a document that is not a shader.
 * @param {any} source - The .gfshader JSON, text or ShaderAsset. @param {string} [name]
 * @param {{stretched?: boolean, soft?: boolean}} [variant] - G17 variants (see ParticleVariant).
 * @returns {ParticleShaderDocument}
 */
export function ParticleShader(source, name, variant = {}) {
    const asset = ShaderAsset.Parse(source, { name });
    const properties = asset.properties.filter(property => !FRAME_PROPERTIES.some(frame => frame.name === property.name)).map(property => ({ ...property }));
    return ParticleVariant({
        format: "gameforge.shader", version: 1, name: `${asset.name} (particles)`, domain: "unlit",
        properties: [...properties, ...FRAME_PROPERTIES],
        render: { transparent: true, depthWrite: false, cull: "none", ...(asset.render.blend === "additive" ? { blend: "additive" } : {}) },
        glsl: { vertex: PARTICLE_VERTEX, fragment: asset.fragment },
    }, variant);
}

/**
 * A particle shader (PARTICLE_SHADER or a `ParticleShader`) for `renderMode: "stretched"` and / or
 * `soft` (G17, SC1-26): the stretched vertex stage with its `gfParticleStretch` property, the soft
 * fragment wrapper with its `gfParticleSoft` property. Without either it is the shader itself.
 * Throws when `soft` is asked of a fragment stage SoftParticleFragment cannot wrap.
 * @param {ParticleShaderDocument} shader @param {{stretched?: boolean, soft?: boolean}} [variant]
 * @returns {ParticleShaderDocument}
 */
export function ParticleVariant(shader, { stretched = false, soft = false } = {}) {
    if (!stretched && !soft) return shader;
    const fragment = soft ? SoftParticleFragment(shader.glsl.fragment) : shader.glsl.fragment;
    if (fragment === null) throw new Error("soft particles need a fragment stage with one colour output (out vec4) and a main()");
    return {
        ...shader,
        name: `${shader.name}${stretched ? " stretched" : ""}${soft ? " soft" : ""}`,
        properties: [
            ...shader.properties,
            ...(stretched ? [{ name: "gfParticleStretch", type: "float", default: 0.1 }] : []),
            ...(soft ? [{ name: "gfParticleSoft", type: "float", default: 0 }] : []),
        ],
        glsl: { vertex: stretched ? STRETCHED_VERTEX : shader.glsl.vertex, fragment },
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
 * G17 (SC1-26), all opt-in: `renderMode: "stretched"` stretches each quad along its velocity
 * (`stretch` seconds of motion); `soft` > 0 fades the quads over that many world units where they
 * meet the opaque scene (it reads the G16 scene depth copy, made only while such an emitter is
 * drawn); `emissive` multiplies the particle colour (RGB), so values above 1 are HDR light that
 * bloom picks up. In the LDR path the framebuffer clamps each channel to 1 (as overlapping
 * additive particles already do): no bloom from it and brighter colours drift towards white.
 * Both variants apply to a `.gfshader` too (soft: when its fragment stage has one colour output).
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
        /** The built-in material per G17 variant ("stretched|soft" flags; "00" = defaultMaterial). */
        this.builtInMaterials = new Map([["00", this.defaultMaterial]]);
        this.material = this.defaultMaterial;
        /** The material settings the current material was built for ("" = not resolved yet). */
        this.materialKey = null;
        /** Why the configured texture / frame / shader is not drawn (null when it is). */
        this.materialProblem = null;
        this.mesh = null;
        this.Rebuild();
    }

    /** Re-creates the batch when the emitter's capacity (or whether it carries velocities) changed. */
    Rebuild() {
        const capacity = this.emitter.capacity;
        // Stretched quads read each particle's velocity from the geometry's `colors` (location 11).
        const velocities = this.emitter.settings.renderMode === "stretched";
        if (this.mesh && this.capacityBuilt === capacity && this.velocitiesBuilt === velocities) return;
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
            ...(velocities ? { colors: new Float32Array(vertices * 3) } : {}),
            indices,
        });
        this.mesh = new Mesh({ name: `${this.emitter.name || "Particles"} (particles)`, geometry: this.geometry, material: this.material, castShadow: false, receiveShadow: false, frustumCulled: false });
        this.capacityBuilt = capacity;
        this.velocitiesBuilt = velocities;
        if (wasAdded) this.scene?.Add(this.mesh);
    }

    OnStart() {
        // MF-30: the configured material from the start (it was picked on the first update, which
        // the loading screen holds back): the renderer's prewarm and the loading screen see its program.
        this.UpdateMaterial();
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
        const stretched = s.renderMode === "stretched", soft = s.soft > 0;
        const key = `${s.shader}|${s.texture}|${s.frame}|${stretched}|${soft}`;
        if (key === this.materialKey) return;
        const assets = this.Assets();
        const builtIn = this.BuiltInMaterial(stretched, soft);
        let material = builtIn, problem = null, resolved = true;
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
                    // One material per shader source and G17 variant.
                    const variants = (this.customMaterials ??= new Map()).get(source) ?? new Map();
                    this.customMaterials.set(source, variants);
                    // A fragment stage soft particles cannot wrap is drawn without the fade.
                    const softened = soft && SoftParticleFragment(ShaderAsset.Parse(source, { name: s.shader }).fragment) !== null;
                    if (soft && !softened) this.WarnOnce(`soft:${s.shader}`, `shader "${s.shader}" has no single colour output to fade; drawn without soft particles`);
                    const variant = `${Number(stretched)}${Number(softened)}`;
                    material = variants.get(variant) ?? new ShaderMaterial({ shader: ParticleShader(source, s.shader, { stretched, soft: softened }), name: s.shader });
                    variants.set(variant, material);
                    // A texture property of the shader takes the emitter's image when it has one.
                    const textureProperty = material.asset.properties.find(property => property.type === "texture");
                    if (image && textureProperty) material.SetProperty(textureProperty.name, image);
                } catch (error) {
                    problem = `shader "${s.shader}": ${error.message}`;
                    material = builtIn;
                }
            }
        }
        this.builtIn = material === builtIn;
        if (this.builtIn) {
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

    /**
     * The built-in particle material for a G17 variant (created on first use).
     * @param {boolean} stretched @param {boolean} soft
     */
    BuiltInMaterial(stretched, soft) {
        const key = `${Number(stretched)}${Number(soft)}`;
        let material = this.builtInMaterials.get(key);
        if (!material) this.builtInMaterials.set(key, material = new ShaderMaterial({ shader: ParticleVariant(PARTICLE_SHADER, { stretched, soft }), name: "Particles" }));
        return material;
    }

    /** Copies the live particles into the batch (call once per frame, after the emitter's update). */
    Sync() {
        this.Rebuild();
        this.UpdateMaterial();
        const settings = this.emitter.settings;
        this.material.blend = settings.blend;
        if (this.builtIn) this.material.SetProperty("sprite", SPRITES[settings.sprite] ?? 0);
        else this.ApplyShaderProperties(settings);
        this.material.SetProperty("gfParticleSheet", settings.sheet);
        this.material.SetProperty("gfParticleAlign", settings.align === "ground" ? 1 : 0);
        if (this.material.asset.GetProperty("gfParticleStretch")) this.material.SetProperty("gfParticleStretch", settings.stretch);
        if (this.material.asset.GetProperty("gfParticleSoft")) this.material.SetProperty("gfParticleSoft", settings.soft);
        const { positions, normals, tangents, colors: velocities } = this.geometry;
        // HDR emission: the colour times `emissive` (RGB); 1 leaves it as it was.
        const emissive = settings.emissive, lit = [0, 0, 0, 0];
        let p = 0;
        this.emitter.ForEach((x, y, z, color, size, angle = 0, frame = 0, _t = 0, velocity = null) => {
            if (emissive !== 1) {
                lit[0] = color[0] * emissive; lit[1] = color[1] * emissive; lit[2] = color[2] * emissive; lit[3] = color[3];
                color = lit;
            }
            for (let corner = 0; corner < 4; corner++) {
                const v = p * 4 + corner;
                positions[v * 3] = x; positions[v * 3 + 1] = y; positions[v * 3 + 2] = z;
                normals[v * 3] = size; normals[v * 3 + 1] = angle; normals[v * 3 + 2] = frame;
                tangents.set(color, v * 4);
                if (velocities && velocity) velocities.set(velocity, v * 3);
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
