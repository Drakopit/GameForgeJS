// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * #181: interior mapping (van Dongen 2008, the single-image "2D atlas" form) on a StandardMaterial:
 * rooms seen through a window pane, with parallax, from an atlas of room images.
 *
 * - **Opt-in per material:** `interior: { map, cells, roomSize, depth, backWall, intensity,
 *   transmission, seed }` (null by default: nothing changes). A material with it draws the
 *   GF_INTERIOR variant of the lit program (not for foliage, water or terrain materials).
 * - **Rooms:** the pane (either side: the room is always behind it as seen from the eye) is cut
 *   into rooms of `roomSize` (world units, across and up), anchored at
 *   the object's origin (so all the panes of one window piece, and the window's UVs, do not matter:
 *   a kit piece whose bay is `roomSize` wide shows one room per bay and storey). Each room is a box
 *   `depth` deep behind the pane; the view ray through a fragment leaves the box through a wall,
 *   the floor, the ceiling or the back wall, and that point is looked up in the room's image.
 * - **Atlas:** `cells` = [columns, rows] room images in `map` (sRGB). Each image is the room seen
 *   from in front of the pane's centre with a one-point perspective whose back wall fills the
 *   central `backWall` share of the image (0.5: half its width): a point at depth fraction z maps
 *   to 0.5 + (p − 0.5) · e / (e + z), e = backWall / (1 − backWall). `InteriorRoomPoint` and
 *   `InteriorImageUv` are the CPU references (also what an atlas generator uses).
 * - **Choice:** a room per cell from a hash of the cell, the object's origin and `seed`; half of
 *   them mirrored.
 * - **Light:** the room is emitted light: image × the material's emissive radiance (`emissiveColor`
 *   × `emissiveIntensity`) × `intensity` × `transmission` (the glass in front), and, in an
 *   InstancedMesh, × the instance colour (rgb; its alpha stays the albedo alpha). The pane's own
 *   lighting (albedo, roughness, reflections) is drawn as usual on top: glass with reflections.
 *   So lit and dark windows of one kit piece batch together (`SceneManifest3D` batch
 *   `instanceTints`: each object's emissive becomes its instance colour).
 */

/** Defaults of an `interior` object (and of the keys it leaves out). */
export const INTERIOR_DEFAULTS = Object.freeze({
    map: null, cells: Object.freeze([4, 2]), roomSize: Object.freeze([3, 3]), depth: 3, backWall: 0.5, intensity: 1, transmission: 0.85, seed: 0,
});

/**
 * The fields of a material's `interior` object (`SceneComponents` format; `map` is a texture slot,
 * a resources.json image uploaded as sRGB).
 * @type {readonly Readonly<SchemaField & {slot?: boolean, colorSpace?: string}>[]}
 */
export const INTERIOR_FIELDS = Object.freeze([
    { key: "map", type: "string", slot: true, colorSpace: "srgb", default: "", description: "Room atlas: resources.json image of cells room images (one-point perspective, back wall in the centre)." },
    { key: "cells", type: "vec2", min: 1, step: 1, default: [4, 2], description: "Room images across and down the atlas." },
    { key: "roomSize", type: "vec2", min: 0.01, step: 0.1, default: [3, 3], description: "Width and height of one room in world units, anchored at the object's origin (a kit bay and storey)." },
    { key: "depth", type: "number", min: 0.01, step: 0.1, default: 3, description: "How deep each room goes behind the pane (world units)." },
    { key: "backWall", type: "range", min: 0.05, max: 0.95, step: 0.01, default: 0.5, description: "Share of each atlas image the back wall covers (the images' perspective)." },
    { key: "intensity", type: "number", min: 0, step: 0.1, default: 1, description: "Multiplies the room light (the material's emissive colour × intensity, and an instance's colour)." },
    { key: "transmission", type: "range", min: 0, max: 1, step: 0.01, default: 0.85, description: "Share of the room light the glass lets through." },
    { key: "seed", type: "number", step: 1, default: 0, description: "Changes which room each window shows." },
].map(field => Object.freeze({ ...field, default: Array.isArray(field.default) ? Object.freeze([...field.default]) : field.default })));

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const pair = (value, fallback, min) => Array.isArray(value) && value.length >= 2 && value.every(Number.isFinite)
    ? [Math.max(Number(value[0]), min), Math.max(Number(value[1]), min)] : [...fallback];
const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;

/**
 * Checks an `interior` value (null / undefined: none; else an object of INTERIOR_FIELDS keys).
 * @param {unknown} value
 * @param {string} path
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateInterior(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || value === false) return { errors, warnings };
    if (!isObject(value)) { errors.push({ path, message: "expected null or { map, cells, roomSize, depth, backWall, intensity, transmission, seed }" }); return { errors, warnings }; }
    const v = /** @type {Record<string, any>} */ (value);
    const keys = INTERIOR_FIELDS.map(field => field.key);
    for (const key of Object.keys(v)) if (!keys.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    for (const key of ["cells", "roomSize"]) if (key in v && !(Array.isArray(v[key]) && v[key].length === 2 && v[key].every(n => typeof n === "number" && n > 0)))
        errors.push({ path: `${path}.${key}`, message: "expected [x, y], both > 0" });
    for (const key of ["depth", "intensity", "transmission", "backWall", "seed"]) if (key in v && !(typeof v[key] === "number" && Number.isFinite(v[key])))
        errors.push({ path: `${path}.${key}`, message: "expected a number" });
    return { errors, warnings };
}

/**
 * An `interior` value as a material keeps it: null when off, else every key over the defaults
 * (`map` kept as given: a Texture, an image name to resolve, or null).
 * @param {unknown} value
 * @returns {InteriorSettings|null}
 */
export function NormalizeInterior(value) {
    if (!isObject(value)) return null;
    const v = /** @type {Record<string, any>} */ (value);
    const d = INTERIOR_DEFAULTS;
    return {
        map: v.map ?? null,
        cells: pair(v.cells, d.cells, 1).map(Math.round),
        roomSize: pair(v.roomSize, d.roomSize, 1e-3),
        depth: Math.max(Number(v.depth ?? d.depth) || d.depth, 1e-3),
        backWall: clamp(Number(v.backWall ?? d.backWall), 0.05, 0.95, d.backWall),
        intensity: Math.max(Number(v.intensity ?? d.intensity) || 0, 0),
        transmission: clamp(Number(v.transmission ?? d.transmission), 0, 1, d.transmission),
        seed: Number(v.seed ?? d.seed) || 0,
    };
}

/**
 * CPU reference: where the view ray through a pane point leaves its room box.
 * @param {ArrayLike<number>} f - The point in its room cell, [0, 1]² (x across, y up).
 * @param {ArrayLike<number>} direction - The ray in room units: x across / roomSize.x, y up /
 *   roomSize.y, z into the wall / depth (z > 0).
 * @returns {{point: number[], face: "left"|"right"|"floor"|"ceiling"|"back"}} `point` in [0, 1]³ (z: depth fraction).
 */
export function InteriorRoomPoint(f, direction) {
    const start = [f[0], f[1], 0];
    let t = Infinity, axis = 2;
    for (let i = 0; i < 3; i++) {
        if (direction[i] === 0) continue;
        const ti = ((direction[i] > 0 ? 1 : 0) - start[i]) / direction[i];
        if (ti < t) { t = ti; axis = i; }
    }
    const point = start.map((value, i) => value + direction[i] * t);
    const face = axis === 2 ? "back" : axis === 0 ? (direction[0] > 0 ? "right" : "left") : (direction[1] > 0 ? "ceiling" : "floor");
    return { point, face };
}

/**
 * CPU reference: the atlas image position (within one room image, [0, 1]², y up) of a room point.
 * @param {ArrayLike<number>} point - From InteriorRoomPoint.
 * @param {number} backWall
 * @returns {number[]}
 */
export function InteriorImageUv(point, backWall) {
    const e = backWall / (1 - backWall);
    const scale = e / (e + point[2]);
    return [0.5 + (point[0] - 0.5) * scale, 0.5 + (point[1] - 0.5) * scale];
}

/** GF_INTERIOR's vertex edit: the object's origin (world), for the room cells and their choice. */
const VERTEX_DECLARATION = "out vec4 vInstanceColor;\n";
const VERTEX_WORLD = "    vWorldPosition = worldPosition.xyz;\n";

/**
 * The GF_INTERIOR form of the standard vertex stage (includes expanded), or null without its edit points.
 * @param {string} vertex
 * @returns {string|null}
 */
export function InteriorVertex(vertex) {
    const text = String(vertex ?? "");
    if (text.split(VERTEX_DECLARATION).length !== 2 || text.split(VERTEX_WORLD).length !== 2) return null;
    return text.replace(VERTEX_DECLARATION, VERTEX_DECLARATION + "out vec3 vInteriorOrigin;\n")
        .replace(VERTEX_WORLD, VERTEX_WORLD + "    vInteriorOrigin = deform[3].xyz;\n");
}

/** The fragment stage's GF_INTERIOR declarations and lookup. */
export const INTERIOR_CHUNK = `// GF_INTERIOR (#181): rooms behind the pane from an atlas (Material/Interior.js).
in vec3 vInteriorOrigin;
uniform sampler2D uInteriorMap;
uniform bool uHasInteriorMap;
uniform vec4 uInteriorAtlas;    // atlas columns, rows; room width, height (world)
uniform vec4 uInteriorRoom;     // depth (world), back wall share, intensity, transmission
uniform float uInteriorSeed;
float gfInteriorHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}
// The room light seen through the pane at a world point (the view direction points to the eye).
vec3 gfInterior(vec3 worldPosition, vec3 viewDirection, vec3 surfaceNormal) {
    vec3 n = normalize(surfaceNormal);
    // The room is behind the pane as seen from the eye, whichever way the pane's normal points.
    if (dot(n, viewDirection) < 0.0) n = -n;
    vec3 up = abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
    vec3 right = normalize(cross(up, n));
    up = cross(n, right);
    vec3 local = worldPosition - vInteriorOrigin;
    vec2 coord = vec2(dot(local, right), dot(local, up)) / uInteriorAtlas.zw;
    vec2 cell = floor(coord);
    vec2 f = coord - cell;
    vec3 d = -viewDirection;
    vec3 dir = vec3(dot(d, right) / uInteriorAtlas.z, dot(d, up) / uInteriorAtlas.w, max(dot(d, -n), 1e-4) / uInteriorRoom.x);
    dir.xy = mix(dir.xy, vec2(1e-6), lessThan(abs(dir.xy), vec2(1e-6)));
    vec3 start = vec3(f, 0.0);
    vec3 exits = (step(vec3(0.0), dir) - start) / dir;
    float t = min(min(exits.x, exits.y), exits.z);
    vec3 hit = start + dir * t;
    float h = gfInteriorHash(vec3(cell, uInteriorSeed) + floor(vInteriorOrigin * 3.7 + 0.5));
    float rooms = uInteriorAtlas.x * uInteriorAtlas.y;
    float index = min(floor(h * rooms), rooms - 1.0);
    if (fract(h * 61.0) > 0.5) hit.x = 1.0 - hit.x;
    float e = uInteriorRoom.y / (1.0 - uInteriorRoom.y);
    vec2 image = clamp(0.5 + (hit.xy - 0.5) * (e / (e + hit.z)), vec2(0.002), vec2(0.998));
    vec2 tile = vec2(mod(index, uInteriorAtlas.x), floor(index / uInteriorAtlas.x));
    // Atlas rows from the top (the image's first row is room 0); textures are uploaded flipped (v up).
    vec2 uv = vec2((tile.x + image.x) / uInteriorAtlas.x, (uInteriorAtlas.y - 1.0 - tile.y + image.y) / uInteriorAtlas.y);
    // Mip level from the continuous room coordinate (the atlas lookup jumps between rooms).
    vec2 gx = dFdx(coord) / uInteriorAtlas.xy, gy = dFdy(coord) / uInteriorAtlas.xy;
    vec3 room = uHasInteriorMap ? textureGrad(uInteriorMap, uv, gx, gy).rgb : vec3(0.5 + 0.5 * (1.0 - hit.z));
    return room * uInteriorRoom.z * uInteriorRoom.w;
}
`;

const MAIN = "\nvoid main() {";
const BASE_COLOR = "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;\n";
const EMISSIVE = "    vec3 emissive = uEmissiveColor;\n";

/**
 * The GF_INTERIOR form of the standard fragment stage (includes expanded): INTERIOR_CHUNK before
 * main(), the instance colour moved from the albedo (its alpha kept) to the room light, and the
 * emissive colour replaced by the room light. Null without the edit points.
 * @param {string} fragment
 * @returns {string|null}
 */
export function InteriorFragment(fragment) {
    const text = String(fragment ?? "");
    if (text.split(MAIN).length !== 2 || text.split(BASE_COLOR).length !== 2 || text.split(EMISSIVE).length !== 2 || text.includes("gfInterior(")) return null;
    return text.replace(MAIN, "\n" + INTERIOR_CHUNK + MAIN)
        .replace(BASE_COLOR, "    vec4 baseColor = uAlbedoColor * albedoSample * vec4(1.0, 1.0, 1.0, vInstanceColor.a);\n")
        .replace(EMISSIVE, "    vec3 emissive = uEmissiveColor * vInstanceColor.rgb * gfInterior(vWorldPosition, viewDirection, vNormal);\n");
}

/**
 * A material's interior as it keeps it (`NormalizeInterior`).
 * @typedef {Object} InteriorSettings
 * @property {any} map - The room atlas (a Texture, an image name to resolve, or null: a plain grey room).
 * @property {number[]} cells - Room images across and down the atlas.
 * @property {number[]} roomSize - Room width and height (world units).
 * @property {number} depth - Room depth (world units).
 * @property {number} backWall - Share of each image the back wall covers.
 * @property {number} intensity - Multiplies the room light.
 * @property {number} transmission - Share of the room light the glass lets through.
 * @property {number} seed - Changes the room choice.
 */
