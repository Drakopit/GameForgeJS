/**
 * A particle material's shader from a `.gfshader` (the editor's shader tool): its fragment stage
 * and properties over the particle vertex stage. Throws for a document that is not a shader.
 * @param {any} source - The .gfshader JSON, text or ShaderAsset. @param {string} [name]
 */
export function ParticleShader(source: any, name?: string): {
    format: string;
    version: number;
    name: string;
    domain: string;
    properties: any[];
    render: {
        blend?: string;
        transparent: boolean;
        depthWrite: boolean;
        cull: string;
    };
    glsl: {
        vertex: string;
        fragment: any;
    };
};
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
    material: ShaderMaterial;
    /** The material settings the current material was built for ("" = not resolved yet). */
    materialKey: any;
    /** Why the configured texture / frame / shader is not drawn (null when it is). */
    materialProblem: any;
    mesh: Mesh;
    /** Re-creates the batch when the emitter's capacity changed. */
    Rebuild(): void;
    geometry: Geometry3D;
    capacityBuilt: any;
    added: boolean;
    /** The assets material names resolve through. */
    Assets(): any;
    /**
     * Picks the material for the emitter's `texture` / `frame` / `sheet` / `shader`; retried each
     * frame while a named resource is not loaded yet.
     */
    UpdateMaterial(): void;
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
import { ParticleEmitter } from "../../core/Particles/ParticleEmitter.js";
import { Component } from "../../core/Component.js";
import { ShaderMaterial } from "../Render3D/Material/ShaderMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
