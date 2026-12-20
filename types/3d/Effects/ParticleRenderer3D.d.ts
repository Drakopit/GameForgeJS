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
export function SoftParticleFragment(fragment: string): string | null;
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
export function ParticleShader(source: any, name?: string, variant?: {
    stretched?: boolean;
    soft?: boolean;
}): ParticleShaderDocument;
/**
 * A particle shader (PARTICLE_SHADER or a `ParticleShader`) for `renderMode: "stretched"` and / or
 * `soft` (G17, SC1-26): the stretched vertex stage with its `gfParticleStretch` property, the soft
 * fragment wrapper with its `gfParticleSoft` property. Without either it is the shader itself.
 * Throws when `soft` is asked of a fragment stage SoftParticleFragment cannot wrap.
 * @param {ParticleShaderDocument} shader @param {{stretched?: boolean, soft?: boolean}} [variant]
 * @returns {ParticleShaderDocument}
 */
export function ParticleVariant(shader: ParticleShaderDocument, { stretched, soft }?: {
    stretched?: boolean;
    soft?: boolean;
}): ParticleShaderDocument;
/**
 * Code-first 3D particles: a ParticleEmitter drawn in `scene` (one level entity).
 * @param {any} scene - The Scene3D. @param {Record<string, any>} [settings] - `ParticleEmitter` values.
 * @param {{target?: any, name?: string}} [options]
 * @example
 * level.AddEntity(Particles3D(level.scene, { rate: 30, blend: "additive" }, { target: torch }));
 */
export function Particles3D(scene: any, settings?: Record<string, any>, options?: {
    target?: any;
    name?: string;
}): ParticleEmitter;
/**
 * The particle vertex stage: each particle is a camera-facing quad built here (position = particle
 * centre, uv = corner, normal = (size, rotation in radians, sheet frame), tangent = RGBA colour).
 * It writes the varyings of `gf_fragment` (vWorldPosition, vNormal facing the camera, vUv inside
 * the atlas frame / sheet cell, vTbn, vShadowCoord) and `vInstanceColor` = the particle's colour,
 * so an unlit `.gfshader` from the shader tool can be a particle's fragment stage unchanged.
 */
export const PARTICLE_VERTEX: "#version 300 es\nprecision highp float;\nlayout(location = 0) in vec3 aPosition;\nlayout(location = 1) in vec3 aNormal;\nlayout(location = 2) in vec2 aUv;\nlayout(location = 3) in vec4 aTangent;\nuniform mat4 uModel;\nuniform mat4 uView;\nuniform mat4 uProjection;\nuniform vec4 gfParticleFrame;\nuniform vec2 gfParticleSheet;\nuniform float gfParticleAlign;\nout vec3 vWorldPosition;\nout vec3 vNormal;\nout vec2 vUv;\nout mat3 vTbn;\nout vec4 vShadowCoord;\nout vec4 vInstanceColor;\nout vec2 vCorner;\nvoid main() {\n    vec4 world = uModel * vec4(aPosition, 1.0);\n    vec2 corner = (aUv * 2.0 - 1.0) * aNormal.x * 0.5;\n    float c = cos(aNormal.y);\n    float s = sin(aNormal.y);\n    vec2 turned = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);\n    bool ground = gfParticleAlign > 0.5;\n    // Ground-aligned quads lie flat (rings, pulses, decals); the others face the camera.\n    if (ground) world.xyz += vec3(turned.x, 0.0, -turned.y);\n    vWorldPosition = world.xyz;\n    vec4 view = uView * world;\n    if (!ground) view.xy += turned;\n    vec2 sheet = max(floor(gfParticleSheet), vec2(1.0));\n    vec2 cell = vec2(mod(aNormal.z, sheet.x), floor(aNormal.z / sheet.x));\n    vec2 local = vec2((cell.x + aUv.x) / sheet.x, 1.0 - (cell.y + 1.0 - aUv.y) / sheet.y);\n    vUv = gfParticleFrame.xy + local * gfParticleFrame.zw;\n    vCorner = aUv;\n    mat3 toWorld = ground ? mat3(1.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0) : transpose(mat3(uView));\n    vNormal = normalize(toWorld * vec3(0.0, 0.0, 1.0));\n    vTbn = mat3(normalize(toWorld * vec3(1.0, 0.0, 0.0)), normalize(toWorld * vec3(0.0, 1.0, 0.0)), vNormal);\n    vShadowCoord = vec4(0.0);\n    vInstanceColor = aTangent;\n    gl_Position = uProjection * view;\n}";
/**
 * The built-in particle shader: soft / circle / square sprites, or a texture (an image or an atlas
 * frame, optionally a flipbook sheet) tinted by the particle's colour.
 */
export const PARTICLE_SHADER: Readonly<{
    format: "gameforge.shader";
    version: 1;
    name: "Particles";
    domain: "unlit";
    description: "Camera-facing particle sprites (ParticleRenderer3D).";
    properties: (Readonly<{
        name: "gfParticleFrame";
        type: "vec4";
        default: number[];
    }> | Readonly<{
        name: "gfParticleSheet";
        type: "vec2";
        default: number[];
    }> | Readonly<{
        name: "gfParticleAlign";
        type: "float";
        default: 0;
    }> | {
        name: string;
        type: string;
        default: number;
    } | {
        name: string;
        type: string;
        default: string;
    })[];
    render: {
        transparent: boolean;
        depthWrite: boolean;
        cull: string;
    };
    glsl: {
        vertex: string;
        fragment: string;
    };
}>;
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
    constructor(scene: import("../Render3D/Scene/Scene3D.js").Scene3D | null, emitter: import("../../core/Particles/ParticleEmitter.js").ParticleEmitter, { assets }?: {
        assets?: any;
    });
    scene: import("../index.js").Scene3D;
    emitter: ParticleEmitter;
    assets: any;
    defaultMaterial: ShaderMaterial;
    /** The built-in material per G17 variant ("stretched|soft" flags; "00" = defaultMaterial). */
    builtInMaterials: Map<string, ShaderMaterial>;
    material: ShaderMaterial;
    /** The material settings the current material was built for ("" = not resolved yet). */
    materialKey: any;
    /** Why the configured texture / frame / shader is not drawn (null when it is). */
    materialProblem: any;
    mesh: Mesh;
    /** Re-creates the batch when the emitter's capacity (or whether it carries velocities) changed. */
    Rebuild(): void;
    geometry: Geometry3D;
    capacityBuilt: number;
    velocitiesBuilt: boolean;
    added: boolean;
    /** The assets material names resolve through. */
    Assets(): any;
    /**
     * Picks the material for the emitter's `texture` / `frame` / `sheet` / `shader`; retried each
     * frame while a named resource is not loaded yet.
     */
    UpdateMaterial(): void;
    builtIn: boolean;
    /**
     * The built-in particle material for a G17 variant (created on first use).
     * @param {boolean} stretched @param {boolean} soft
     */
    BuiltInMaterial(stretched: boolean, soft: boolean): ShaderMaterial;
    /** Copies the live particles into the batch (call once per frame, after the emitter's update). */
    Sync(): void;
    /**
     * A custom shader's `shaderProperties` (unknown names are reported once and skipped) and its
     * `lifeProperty`: the life fraction (0..1) of the emitter's first live particle, for
     * one-particle effects (a ground pulse's phase).
     */
    ApplyShaderProperties(settings: any): void;
    WarnOnce(key: any, message: any): void;
    OnUpdate(): void;
}
/**
 * A particle shader document (`.gfshader` JSON) as ParticleShader / ParticleVariant return it.
 */
export type ParticleShaderDocument = {
    format: string;
    version: number;
    name: string;
    domain: string;
    properties: any[];
    render: {
        transparent: boolean;
        depthWrite: boolean;
        cull: string;
        blend?: string;
    };
    glsl: {
        vertex: string;
        fragment: string;
    };
};
import { ParticleEmitter } from "../../core/Particles/ParticleEmitter.js";
import { Component } from "../../core/Component.js";
import { ShaderMaterial } from "../Render3D/Material/ShaderMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
