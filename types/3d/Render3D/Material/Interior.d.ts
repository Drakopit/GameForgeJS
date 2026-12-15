/**
 * Checks an `interior` value (null / undefined: none; else an object of INTERIOR_FIELDS keys).
 * @param {unknown} value
 * @param {string} path
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateInterior(value: unknown, path: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
/**
 * An `interior` value as a material keeps it: null when off, else every key over the defaults
 * (`map` kept as given: a Texture, an image name to resolve, or null).
 * @param {unknown} value
 * @returns {InteriorSettings|null}
 */
export function NormalizeInterior(value: unknown): InteriorSettings | null;
/**
 * CPU reference: where the view ray through a pane point leaves its room box.
 * @param {ArrayLike<number>} f - The point in its room cell, [0, 1]² (x across, y up).
 * @param {ArrayLike<number>} direction - The ray in room units: x across / roomSize.x, y up /
 *   roomSize.y, z into the wall / depth (z > 0).
 * @returns {{point: number[], face: "left"|"right"|"floor"|"ceiling"|"back"}} `point` in [0, 1]³ (z: depth fraction).
 */
export function InteriorRoomPoint(f: ArrayLike<number>, direction: ArrayLike<number>): {
    point: number[];
    face: "left" | "right" | "floor" | "ceiling" | "back";
};
/**
 * CPU reference: the atlas image position (within one room image, [0, 1]², y up) of a room point.
 * @param {ArrayLike<number>} point - From InteriorRoomPoint.
 * @param {number} backWall
 * @returns {number[]}
 */
export function InteriorImageUv(point: ArrayLike<number>, backWall: number): number[];
/**
 * The GF_INTERIOR form of the standard vertex stage (includes expanded), or null without its edit points.
 * @param {string} vertex
 * @returns {string|null}
 */
export function InteriorVertex(vertex: string): string | null;
/**
 * The GF_INTERIOR form of the standard fragment stage (includes expanded): INTERIOR_CHUNK before
 * main(), the instance colour moved from the albedo (its alpha kept) to the room light, and the
 * emissive colour replaced by the room light. Null without the edit points.
 * @param {string} fragment
 * @returns {string|null}
 */
export function InteriorFragment(fragment: string): string | null;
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
export const INTERIOR_DEFAULTS: Readonly<{
    map: any;
    cells: readonly number[];
    roomSize: readonly number[];
    depth: 3;
    backWall: 0.5;
    intensity: 1;
    transmission: 0.85;
    seed: 0;
}>;
/**
 * The fields of a material's `interior` object (`SceneComponents` format; `map` is a texture slot,
 * a resources.json image uploaded as sRGB).
 * @type {readonly Readonly<SchemaField & {slot?: boolean, colorSpace?: string}>[]}
 */
export const INTERIOR_FIELDS: readonly Readonly<SchemaField & {
    slot?: boolean;
    colorSpace?: string;
}>[];
/** The fragment stage's GF_INTERIOR declarations and lookup. */
export const INTERIOR_CHUNK: "// GF_INTERIOR (#181): rooms behind the pane from an atlas (Material/Interior.js).\nin vec3 vInteriorOrigin;\nuniform sampler2D uInteriorMap;\nuniform bool uHasInteriorMap;\nuniform vec4 uInteriorAtlas;    // atlas columns, rows; room width, height (world)\nuniform vec4 uInteriorRoom;     // depth (world), back wall share, intensity, transmission\nuniform float uInteriorSeed;\nfloat gfInteriorHash(vec3 p) {\n    p = fract(p * vec3(0.1031, 0.1030, 0.0973));\n    p += dot(p, p.yzx + 33.33);\n    return fract((p.x + p.y) * p.z);\n}\n// The room light seen through the pane at a world point (the view direction points to the eye).\nvec3 gfInterior(vec3 worldPosition, vec3 viewDirection, vec3 surfaceNormal) {\n    vec3 n = normalize(surfaceNormal);\n    // The room is behind the pane as seen from the eye, whichever way the pane's normal points.\n    if (dot(n, viewDirection) < 0.0) n = -n;\n    vec3 up = abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);\n    vec3 right = normalize(cross(up, n));\n    up = cross(n, right);\n    vec3 local = worldPosition - vInteriorOrigin;\n    vec2 coord = vec2(dot(local, right), dot(local, up)) / uInteriorAtlas.zw;\n    vec2 cell = floor(coord);\n    vec2 f = coord - cell;\n    vec3 d = -viewDirection;\n    vec3 dir = vec3(dot(d, right) / uInteriorAtlas.z, dot(d, up) / uInteriorAtlas.w, max(dot(d, -n), 1e-4) / uInteriorRoom.x);\n    dir.xy = mix(dir.xy, vec2(1e-6), lessThan(abs(dir.xy), vec2(1e-6)));\n    vec3 start = vec3(f, 0.0);\n    vec3 exits = (step(vec3(0.0), dir) - start) / dir;\n    float t = min(min(exits.x, exits.y), exits.z);\n    vec3 hit = start + dir * t;\n    float h = gfInteriorHash(vec3(cell, uInteriorSeed) + floor(vInteriorOrigin * 3.7 + 0.5));\n    float rooms = uInteriorAtlas.x * uInteriorAtlas.y;\n    float index = min(floor(h * rooms), rooms - 1.0);\n    if (fract(h * 61.0) > 0.5) hit.x = 1.0 - hit.x;\n    float e = uInteriorRoom.y / (1.0 - uInteriorRoom.y);\n    vec2 image = clamp(0.5 + (hit.xy - 0.5) * (e / (e + hit.z)), vec2(0.002), vec2(0.998));\n    vec2 tile = vec2(mod(index, uInteriorAtlas.x), floor(index / uInteriorAtlas.x));\n    // Atlas rows from the top (the image's first row is room 0); textures are uploaded flipped (v up).\n    vec2 uv = vec2((tile.x + image.x) / uInteriorAtlas.x, (uInteriorAtlas.y - 1.0 - tile.y + image.y) / uInteriorAtlas.y);\n    // Mip level from the continuous room coordinate (the atlas lookup jumps between rooms).\n    vec2 gx = dFdx(coord) / uInteriorAtlas.xy, gy = dFdy(coord) / uInteriorAtlas.xy;\n    vec3 room = uHasInteriorMap ? textureGrad(uInteriorMap, uv, gx, gy).rgb : vec3(0.5 + 0.5 * (1.0 - hit.z));\n    return room * uInteriorRoom.z * uInteriorRoom.w;\n}\n";
/**
 * A material's interior as it keeps it (`NormalizeInterior`).
 */
export type InteriorSettings = {
    /**
     * - The room atlas (a Texture, an image name to resolve, or null: a plain grey room).
     */
    map: any;
    /**
     * - Room images across and down the atlas.
     */
    cells: number[];
    /**
     * - Room width and height (world units).
     */
    roomSize: number[];
    /**
     * - Room depth (world units).
     */
    depth: number;
    /**
     * - Share of each image the back wall covers.
     */
    backWall: number;
    /**
     * - Multiplies the room light.
     */
    intensity: number;
    /**
     * - Share of the room light the glass lets through.
     */
    transmission: number;
    /**
     * - Changes the room choice.
     */
    seed: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
