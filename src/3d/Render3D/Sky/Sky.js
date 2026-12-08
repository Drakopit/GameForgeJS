// @ts-check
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
export const SKY_VERTEX = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    vNdc = corner * 2.0 - 1.0;
    gl_Position = vec4(vNdc, 1.0, 1.0);
}`;

/** Fragment prologue every sky type shares; the type's GLSL (defining gfSky) follows it. */
export const SKY_FRAGMENT_HEADER = `#version 300 es
precision highp float;
in vec2 vNdc;
out vec4 outColor;
uniform mat3 uSkyRay;
uniform float uSkyExposure;
#include <gf_env>
`;

/** Fragment epilogue: one ray per pixel. */
export const SKY_FRAGMENT_MAIN = `
void main() {
    vec3 direction = normalize(uSkyRay * vec3(vNdc, 1.0));
    outColor = vec4(gfSky(direction) * uSkyExposure, 1.0);
}`;

/**
 * Fragment epilogue of a sky with layers (see SkyLayers.js): the layers' calls run in order on
 * the sky colour before exposure.
 * @param {string} calls
 * @returns {string}
 */
export const SkyLayersMain = calls => `
void main() {
    vec3 direction = normalize(uSkyRay * vec3(vNdc, 1.0));
    vec3 color = gfSky(direction);
${calls}    outColor = vec4(color * uSkyExposure, 1.0);
}`;

/**
 * @typedef {Object} SkyBinder
 * @property {(name: string, value: number|boolean|ArrayLike<number>) => void} Uniform - Sets a uniform of the sky program.
 * @property {(name: string, image: any) => boolean} Texture2D - Binds an image (or Texture) as a 2D panorama; false while missing.
 * @property {(name: string, faces: any) => boolean} Cube - Binds a cubemap from `{ cross }` or `{ faces: [px, nx, py, ny, pz, nz] }`; false while missing.
 */

/**
 * @typedef {Object} SkyType
 * @property {string} fragment - GLSL after the shared header: declares its uniforms and defines `vec3 gfSky(vec3 direction)`.
 * @property {(binder: SkyBinder, sky: Sky) => (boolean|void)} [Bind] - Sets uniforms and textures from `sky.params`; returning false skips the draw (e.g. images still loading).
 */

const GRADIENT = `
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGround;
uniform float uSkyExponent;
uniform float uSkySunGlow;
vec3 gfSky(vec3 direction) {
    float h = direction.y;
    vec3 color = h >= 0.0
        ? mix(uSkyHorizon, uSkyZenith, pow(clamp(h, 0.0, 1.0), max(uSkyExponent, 0.01)))
        : mix(uSkyHorizon, uSkyGround, sqrt(clamp(-h, 0.0, 1.0)));
    float toSun = max(dot(direction, -uEnvSunDirection), 0.0);
    return color + uEnvSunColor * uSkySunGlow * pow(toSun, 24.0);
}`;

const PROCEDURAL = `
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGround;
uniform float uSkyExponent;
uniform float uSkySunGlow;
uniform float uSkyHaze;
vec3 gfSky(vec3 direction) {
    float h = direction.y;
    vec3 toSun = normalize(-uEnvSunDirection + vec3(0.0, 1e-5, 0.0));
    float cosSun = max(dot(direction, toSun), 0.0);
    // Skydome: zenith to horizon, a haze band at the horizon that the sun warms, a forward glow.
    vec3 dome = mix(uSkyHorizon, uSkyZenith, pow(clamp(h, 0.0, 1.0), max(uSkyExponent, 0.01)));
    float haze = exp(-abs(h) * 7.0) * uSkyHaze;
    float sunUp = smoothstep(-0.2, 0.25, toSun.y);
    vec3 warm = uEnvSunColor * (0.35 + 0.65 * pow(cosSun, 3.0));
    dome += warm * haze * sunUp;
    dome += uEnvSunColor * uSkySunGlow * (pow(cosSun, 48.0) + 0.15 * pow(cosSun, 6.0));
    vec3 ground = mix(uSkyHorizon * (1.0 + haze * 0.3), uSkyGround, clamp(-h * 3.0, 0.0, 1.0));
    return h >= 0.0 ? dome : ground;
}`;

const CUBEMAP = `
uniform samplerCube uSkyCube;
vec3 gfSky(vec3 direction) {
    return texture(uSkyCube, direction).rgb;
}`;

const EQUIRECT = `
uniform sampler2D uSkyPanorama;
vec3 gfSky(vec3 direction) {
    vec2 uv = vec2(atan(direction.z, direction.x) * 0.15915494 + 0.5, acos(clamp(direction.y, -1.0, 1.0)) * 0.31830989);
    return texture(uSkyPanorama, uv).rgb;
}`;

const GradientBind = (/** @type {SkyBinder} */ binder, /** @type {Sky} */ sky) => {
    const p = sky.params;
    binder.Uniform("uSkyZenith", p.zenith ?? [0.24, 0.45, 0.78]);
    binder.Uniform("uSkyHorizon", p.horizon ?? [0.7, 0.8, 0.9]);
    binder.Uniform("uSkyGround", p.ground ?? p.horizon ?? [0.35, 0.36, 0.34]);
    binder.Uniform("uSkyExponent", p.exponent ?? 0.6);
    binder.Uniform("uSkySunGlow", p.sunGlow ?? 0);
    binder.Uniform("uSkyHaze", p.haze ?? 0.6);
};

/** @type {Map<string, SkyType>} */
const Types = new Map([
    ["gradient", { fragment: GRADIENT, Bind: GradientBind }],
    ["procedural", { fragment: PROCEDURAL, Bind: GradientBind }],
    ["cubemap", { fragment: CUBEMAP, Bind: (binder, sky) => binder.Cube("uSkyCube", sky.params) }],
    ["equirect", { fragment: EQUIRECT, Bind: (binder, sky) => binder.Texture2D("uSkyPanorama", sky.params.image) }],
]);

/**
 * Registers (or replaces) a sky type. Its `fragment` declares its uniforms and defines
 * `vec3 gfSky(vec3 direction)`; it may read the shared environment uniforms (`uEnvSunDirection`,
 * `uEnvSunColor`, `uEnvTime`, `uEnvDayPhase`, `uEnvWind`).
 * @param {string} name
 * @param {SkyType} type
 * @returns {void}
 */
export function RegisterSkyType(name, type) {
    if (typeof name !== "string" || !name) throw new TypeError("A sky type needs a name.");
    if (name === "shader") throw new Error('"shader" is the built-in custom-GLSL sky type.');
    if (typeof type?.fragment !== "string" || !/\bgfSky\s*\(/.test(type.fragment)) throw new TypeError(`Sky type "${name}" needs GLSL defining vec3 gfSky(vec3 direction).`);
    Types.set(name, Object.freeze({ ...type }));
}

/**
 * The sky type of a descriptor: a registered type, or for `shader` the descriptor's own GLSL
 * (`params.source`, uniforms from `params.uniforms`). Null when unknown.
 * @param {Sky} sky
 * @returns {SkyType|null}
 */
export function SkyTypeOf(sky) {
    if (sky.type === "shader") {
        const source = sky.params?.source;
        if (typeof source !== "string" || !/\bgfSky\s*\(/.test(source)) return null;
        return {
            fragment: source,
            Bind: (binder, descriptor) => {
                for (const [name, value] of Object.entries(descriptor.params.uniforms ?? {})) binder.Uniform(name, value);
            },
        };
    }
    return Types.get(sky.type) ?? null;
}

/** @returns {string[]} Registered sky type names (plus "shader"). */
export function SkyTypeNames() {
    return [...Types.keys(), "shader"];
}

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
    constructor({ type = "gradient", exposure = 1, rotation = 0, orthographic = {}, params = {}, layers = [], quality = 3 } = {}) {
        this.isSky = true;
        this.type = type;
        this.exposure = exposure;
        this.rotation = rotation;
        this.orthographic = { fov: orthographic.fov ?? 60, pitch: orthographic.pitch ?? 12 };
        /** @type {Record<string, any>} */
        this.params = params;
        /** @type {import("./SkyLayers.js").SkyLayer[]} Drawn in the sky pass, in order; empty: the plain sky program. */
        this.layers = layers;
        this.quality = quality;
    }
}

/** True for an orthographic projection matrix (column-major). */
export function IsOrthographic(projection) {
    return Math.abs(projection[15] - 1) < 1e-6 && Math.abs(projection[11]) < 1e-6;
}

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
export function SkyRayMatrix(out, projection, view, { rotation = 0, fov = 60, pitch = 12 } = {}) {
    // Camera-to-world rotation: the rows of the view matrix's 3x3.
    let rx = view[0], ry = view[4], rz = view[8];
    let ux = view[1], uy = view[5], uz = view[9];
    let fx = -view[2], fy = -view[6], fz = -view[10];
    let ax, bx, ay, by;
    if (IsOrthographic(projection)) {
        const t = Math.tan((Math.min(Math.max(fov, 1), 170) * Math.PI) / 360);
        ax = t * (projection[5] / projection[0]); ay = t; bx = 0; by = 0;
        if (pitch !== null && pitch !== undefined) {
            // Heading from the forward vector (or, looking straight down, from the up vector).
            let hx = fx, hz = fz, length = Math.hypot(hx, hz);
            if (length < 1e-6) { hx = ux; hz = uz; length = Math.hypot(hx, hz) || 1; }
            hx /= length; hz /= length;
            const p = (pitch * Math.PI) / 180;
            fx = Math.cos(p) * hx; fy = Math.sin(p); fz = Math.cos(p) * hz;
            // right = forward x worldUp, up = right x forward
            const rLength = Math.hypot(fz, fx) || 1;
            rx = -fz / rLength; ry = 0; rz = fx / rLength;
            ux = ry * fz - rz * fy; uy = rz * fx - rx * fz; uz = rx * fy - ry * fx;
        }
    } else {
        // Perspective: ndc.x = P0 * x - P8 at z = -1 (likewise y), so x = (ndc.x + P8) / P0.
        ax = 1 / projection[0]; bx = projection[8] / projection[0];
        ay = 1 / projection[5]; by = projection[9] / projection[5];
    }
    const columns = [
        rx * ax, ry * ax, rz * ax,
        ux * ay, uy * ay, uz * ay,
        fx + rx * bx + ux * by, fy + ry * bx + uy * by, fz + rz * bx + uz * by,
    ];
    // Turning the sky by +rotation samples it at the direction turned by -rotation.
    const c = Math.cos(-rotation), s = Math.sin(-rotation);
    for (let column = 0; column < 3; column++) {
        const x = columns[column * 3], y = columns[column * 3 + 1], z = columns[column * 3 + 2];
        out[column * 3] = c * x + s * z;
        out[column * 3 + 1] = y;
        out[column * 3 + 2] = -s * x + c * z;
    }
    return out;
}
