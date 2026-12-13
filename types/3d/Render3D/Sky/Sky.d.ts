/**
 * Registers (or replaces) a sky type. Its `fragment` declares its uniforms and defines
 * `vec3 gfSky(vec3 direction)`; it may read the shared environment uniforms (`uEnvSunDirection`,
 * `uEnvSunColor`, `uEnvTime`, `uEnvDayPhase`, `uEnvWind`).
 * @param {string} name
 * @param {SkyType} type
 * @returns {void}
 */
export function RegisterSkyType(name: string, type: SkyType): void;
/**
 * The sky type of a descriptor: a registered type, or for `shader` the descriptor's own GLSL
 * (`params.source`, uniforms from `params.uniforms`). Null when unknown.
 * @param {Sky} sky
 * @returns {SkyType|null}
 */
export function SkyTypeOf(sky: Sky): SkyType | null;
/** @returns {string[]} Registered sky type names (plus "shader"). */
export function SkyTypeNames(): string[];
/** True for an orthographic projection matrix (column-major). */
export function IsOrthographic(projection: any): boolean;
/**
 * The 3x3 matrix (column-major) mapping `vec3(ndc.x, ndc.y, 1)` to a world-space view direction
 * (unnormalized). Perspective projections give the camera's real rays (asymmetric frusta and
 * mirrored reflection views included); orthographic ones a virtual perspective of `fov` degrees
 * around the camera heading, at `pitch` degrees (null: the camera's own pitch). `rotation`
 * turns the sky about the world up axis (radians).
 * @param {Float32Array|number[]} out - 9 numbers.
 * @param {ArrayLike<number>} projection - Column-major projection matrix.
 * @param {ArrayLike<number>} view - Column-major view matrix.
 * @param {{rotation?: number, fov?: number, pitch?: number|null}} [options]
 * @returns {Float32Array|number[]} out
 */
export function SkyRayMatrix(out: Float32Array | number[], projection: ArrayLike<number>, view: ArrayLike<number>, { rotation, fov, pitch }?: {
    rotation?: number;
    fov?: number;
    pitch?: number | null;
}): Float32Array | number[];
/**
 * Sky: a full-screen background pass that works with perspective and orthographic cameras.
 *
 * The renderer draws one full-screen triangle at the far plane after the opaque meshes (depth
 * test LEQUAL, no depth write), so the sky only shades pixels nothing covers and never clips
 * against the scene. Each pixel's view ray is `normalize(uSkyRay * vec3(ndc, 1))`: `SkyRayMatrix`
 * builds that 3x3 matrix on the CPU from the camera. Perspective cameras use their real rays;
 * orthographic cameras (whose rays are all parallel) use a configurable *virtual perspective*
 * (field of view, optional fixed pitch) around the camera's heading, so a horizon still shows.
 *
 * A sky type is a GLSL function `vec3 gfSky(vec3 direction)` plus a binder for its uniforms and
 * textures. Built-ins: `gradient`, `procedural` (skydome), `cubemap` (6 images or a 4x3 cross),
 * `equirect` (panorama) and `shader` (custom GLSL in the descriptor). Games add their own with
 * `RegisterSkyType` without touching the engine. The sky is drawn only: it never takes part in
 * picking, collision, culling or game logic.
 */
/** Full-screen triangle at the far plane (z = w): behind everything, never clipped. */
export const SKY_VERTEX: "#version 300 es\nprecision highp float;\nout vec2 vNdc;\nvoid main() {\n    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));\n    vNdc = corner * 2.0 - 1.0;\n    gl_Position = vec4(vNdc, 1.0, 1.0);\n}";
/** Fragment prologue every sky type shares; the type's GLSL (defining gfSky) follows it. */
export const SKY_FRAGMENT_HEADER: "#version 300 es\nprecision highp float;\nin vec2 vNdc;\nout vec4 outColor;\nuniform mat3 uSkyRay;\nuniform float uSkyExposure;\n#include <gf_env>\n";
/** Fragment epilogue: one ray per pixel. */
export const SKY_FRAGMENT_MAIN: "\nvoid main() {\n    vec3 direction = normalize(uSkyRay * vec3(vNdc, 1.0));\n    outColor = vec4(gfSky(direction) * uSkyExposure, 1.0);\n}";
/**
 * Fragment epilogue of a sky with layers (see SkyLayers.js): the layers' calls run in order on
 * the sky colour before exposure.
 * @param {string} calls
 * @returns {string}
 */
export function SkyLayersMain(calls: string): string;
/**
 * A sky to draw behind a scene (`scene.sky`). Plain data, updated in place by an Environment.
 */
export class Sky {
    /**
     * @param {Object} [options]
     * @param {string} [options.type="gradient"] - Registered sky type or "shader".
     * @param {number} [options.exposure=1] - Colour multiplier.
     * @param {number} [options.rotation=0] - Rotation about the world up axis, radians.
     * @param {{fov?: number, pitch?: number|null}} [options.orthographic] - Virtual perspective for orthographic cameras: field of view (degrees, default 60) and pitch (degrees above the horizon; null keeps the camera's pitch).
     * @param {Object} [options.params] - Type parameters (colours, images, GLSL source...).
     * @param {import("./SkyLayers.js").SkyLayer[]} [options.layers] - Sky layers drawn over the sky in order (sun, moon, stars, clouds, distant bands; see SkyLayers.js).
     * @param {number} [options.quality=3] - Quality level 0..3 the layers' GLSL is built for.
     */
    constructor({ type, exposure, rotation, orthographic, params, layers, quality }?: {
        type?: string;
        exposure?: number;
        rotation?: number;
        orthographic?: {
            fov?: number;
            pitch?: number | null;
        };
        params?: any;
        layers?: import("./SkyLayers.js").SkyLayer[];
        quality?: number;
    });
    isSky: boolean;
    type: string;
    exposure: number;
    rotation: number;
    orthographic: {
        fov: number;
        pitch: number;
    };
    /** @type {Record<string, any>} */
    params: Record<string, any>;
    /** @type {import("./SkyLayers.js").SkyLayer[]} Drawn in the sky pass, in order; empty: the plain sky program. */
    layers: import("./SkyLayers.js").SkyLayer[];
    quality: number;
}
export type SkyBinder = {
    /**
     * - Sets a uniform of the sky program.
     */
    Uniform: (name: string, value: number | boolean | ArrayLike<number>) => void;
    /**
     * - Binds an image (or Texture) as a 2D panorama; false while missing.
     */
    Texture2D: (name: string, image: any) => boolean;
    /**
     * - Binds a cubemap from `{ cross }` or `{ faces: [px, nx, py, ny, pz, nz] }`; false while missing.
     */
    Cube: (name: string, faces: any) => boolean;
};
export type SkyType = {
    /**
     * - GLSL after the shared header: declares its uniforms and defines `vec3 gfSky(vec3 direction)`.
     */
    fragment: string;
    /**
     * - Sets uniforms and textures from `sky.params`; returning false skips the draw (e.g. images still loading).
     */
    Bind?: (binder: SkyBinder, sky: Sky) => (boolean | void);
};
