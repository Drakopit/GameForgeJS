/** @typedef {import("./UIDraw.js").UIRegion} UIRegion */
/** @typedef {import("./UIDraw.js").UIRect} UIRect */
/** @typedef {{path: string, message: string, severity: "error"|"warning"}} AtlasProblem */
/**
 * Named regions of one image (a sprite sheet / UI atlas). Regions use the `{x, y, width,
 * height}` convention of `InputPromptAtlas` descriptors, plus optional nine-slice `border`
 * insets `{left, top, right, bottom}`. A missing region never throws: `Region()` returns the
 * configured `fallback` region or null, and draws return false so callers draw their fallback.
 *
 * `FromJSON` reads the GameForgeJS atlas format, the "sprites" format of UI kits
 * (`{ sprites: { id: { rect, nineSlice } } }`) and TexturePacker JSON (hash and array).
 *
 * @example
 * const atlas = TextureAtlas.FromJSON(json, image);
 * atlas.DrawNineSlice(ctx, "panels/dark", { x: 10, y: 10, width: 300, height: 200 });
 * atlas.Draw(ctx, "icons/potion", { x: 20, y: 20, width: 48, height: 48 });
 */
export class TextureAtlas {
    /**
     * Reads atlas JSON. Accepted shapes:
     * - GameForgeJS: `{ image?, size?, regions: { name: {x, y, width, height, border?} } }`
     * - UI kit: `{ image?, size?, sprites: { name: { rect: {x, y, width, height}, nineSlice?: {left, top, right, bottom} } } }`
     * - TexturePacker hash `{ frames: { "name.png": { frame: {x, y, w, h}, rotated? } }, meta: { image, size } }`
     *   or array `{ frames: [{ filename, frame, rotated? }] }` (rotated frames are skipped and reported).
     * Unreadable entries are reported in `problems`, never thrown.
     * @param {any} json @param {any} [image] - Image or lazy getter. @param {{name?: string, fallback?: string|null}} [options]
     */
    static FromJSON(json: any, image?: any, options?: {
        name?: string;
        fallback?: string | null;
    }): TextureAtlas;
    /** The image file the atlas JSON names (`image` or TexturePacker `meta.image`), if any. @param {any} json @returns {string|null} */
    static ImagePath(json: any): string | null;
    /**
     * Ordered image alternatives, relative to the atlas JSON. A manifest override
     * takes precedence even if explicitly empty, as in AssetManager.LoadAtlas.
     * @param {object} json
     * @param {string|string[]|null} [override]
     * @returns {string[]}
     */
    static ImageCandidates(json: object, override?: string | string[] | null): string[];
    /**
     * Splits a sprite reference "atlas:region" into its parts (`atlas` null without a prefix).
     * @param {string} reference @returns {{atlas: string|null, region: string}}
     */
    static Split(reference: string): {
        atlas: string | null;
        region: string;
    };
    /**
     * @param {any} image - The atlas image, or a function returning it (lazy: e.g. `() => assets.GetImage("ui")`).
     * @param {Record<string, UIRegion>} [regions]
     * @param {{name?: string, fallback?: string|null, problems?: AtlasProblem[], size?: number[]|null}} [options]
     */
    constructor(image?: any, regions?: Record<string, UIRegion>, { name, fallback, problems, size }?: {
        name?: string;
        fallback?: string | null;
        problems?: AtlasProblem[];
        size?: number[] | null;
    });
    name: string;
    imageSource: any;
    /** @type {Map<string, UIRegion>} */ regions: Map<string, UIRegion>;
    /** Names without their file extension ("dark" for a TexturePacker "dark.png"). @type {Map<string, string>} */
    aliases: Map<string, string>;
    /** Region returned for unknown names (null: none). */
    fallback: string;
    /** Problems found while reading the atlas (out of bounds, missing rects, rotated frames…). */
    problems: AtlasProblem[];
    /** Declared image size `[width, height]` (checked against regions), if any. */
    size: number[];
    /** Names already reported missing (each is reported once). */
    missing: Set<any>;
    set image(value: any);
    /** The atlas image (resolving a lazy one), or null. */
    get image(): any;
    /** True when the image is loaded and drawable. */
    get ready(): boolean;
    /**
     * Adds (or replaces) a region. @param {string} name
     * @param {{x: number, y: number, width: number, height: number, border?: any}} region
     */
    Add(name: string, region: {
        x: number;
        y: number;
        width: number;
        height: number;
        border?: any;
    }): this;
    /** @param {string} name */
    Has(name: string): boolean;
    /** A region by exact name or extension-less alias, or null (no warning). @param {string} name */
    Lookup(name: string): import("./UIDraw.js").UIRegion;
    /** Region names, in insertion order. */
    Names(): string[];
    /**
     * A region by name ("panels/dark"; a TexturePacker "dark.png" is also found as "dark"), the
     * `fallback` region when it is missing, or null. Never throws.
     * @param {string} name @param {string|null} [fallback] - Overrides the atlas's fallback.
     * @returns {UIRegion|null}
     */
    Region(name: string, fallback?: string | null): UIRegion | null;
    /**
     * Draws a region stretched into `dest`. Returns false (nothing drawn) for a missing region
     * or an image that is not loaded yet.
     * @param {CanvasRenderingContext2D} ctx @param {string} name @param {UIRect} dest @param {{smoothing?: boolean, snap?: number|boolean}} [options]
     */
    Draw(ctx: CanvasRenderingContext2D, name: string, dest: UIRect, options?: {
        smoothing?: boolean;
        snap?: number | boolean;
    }): boolean;
    /**
     * Draws a region as a nine-slice panel (its own `border`, or `options.border`).
     * @param {CanvasRenderingContext2D} ctx @param {string} name @param {UIRect} dest
     * @param {import("./UIDraw.js").NineSliceOptions & {border?: any}} [options]
     */
    DrawNineSlice(ctx: CanvasRenderingContext2D, name: string, dest: UIRect, options?: import("./UIDraw.js").NineSliceOptions & {
        border?: any;
    }): boolean;
    /**
     * Checks every region against the image (or declared) size: out of bounds, empty, or a
     * border wider than the region. Returns the problems (also kept in `problems`).
     * @returns {AtlasProblem[]}
     */
    Validate(): AtlasProblem[];
}
export type UIRegion = import("./UIDraw.js").UIRegion;
export type UIRect = import("./UIDraw.js").UIRect;
export type AtlasProblem = {
    path: string;
    message: string;
    severity: "error" | "warning";
};
