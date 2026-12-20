// @ts-check
import { DrawNineSlice, DrawRegion, ImageSize, Insets, IsDrawable } from "./UIDraw.js";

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
     * @param {any} image - The atlas image, or a function returning it (lazy: e.g. `() => assets.GetImage("ui")`).
     * @param {Record<string, UIRegion>} [regions]
     * @param {{name?: string, fallback?: string|null, problems?: AtlasProblem[], size?: number[]|null}} [options]
     */
    constructor(image = null, regions = {}, { name = "", fallback = null, problems = [], size = null } = {}) {
        this.name = name;
        this.imageSource = image;
        /** @type {Map<string, UIRegion>} */ this.regions = new Map();
        /** Names without their file extension ("dark" for a TexturePacker "dark.png"). @type {Map<string, string>} */
        this.aliases = new Map();
        /** Region returned for unknown names (null: none). */
        this.fallback = fallback;
        /** Problems found while reading the atlas (out of bounds, missing rects, rotated frames…). */
        this.problems = [...problems];
        /** Declared image size `[width, height]` (checked against regions), if any. */
        this.size = size;
        /** Names already reported missing (each is reported once). */
        this.missing = new Set();
        for (const [key, region] of Object.entries(regions ?? {})) this.Add(key, region);
    }

    /** The atlas image (resolving a lazy one), or null. */
    get image() {
        const source = this.imageSource;
        return (typeof source === "function" ? source() : source) ?? null;
    }

    set image(value) { this.imageSource = value; }

    /** True when the image is loaded and drawable. */
    get ready() { return IsDrawable(this.image); }

    /**
     * Adds (or replaces) a region. @param {string} name
     * @param {{x: number, y: number, width: number, height: number, border?: any}} region
     */
    Add(name, region) {
        const r = { x: Number(region.x) || 0, y: Number(region.y) || 0, width: Number(region.width) || 0, height: Number(region.height) || 0 };
        /** @type {UIRegion} */
        const value = region.border ? { ...r, border: Insets(region.border) } : r;
        this.regions.set(name, Object.freeze(value));
        const alias = StripExtension(name);
        if (alias !== name && !this.aliases.has(alias)) this.aliases.set(alias, name);
        return this;
    }

    /** @param {string} name */
    Has(name) {
        return this.Lookup(name) !== null;
    }

    /** A region by exact name or extension-less alias, or null (no warning). @param {string} name */
    Lookup(name) {
        return this.regions.get(name) ?? this.regions.get(this.aliases.get(name) ?? "") ?? null;
    }

    /** Region names, in insertion order. */
    Names() {
        return [...this.regions.keys()];
    }

    /**
     * A region by name ("panels/dark"; a TexturePacker "dark.png" is also found as "dark"), the
     * `fallback` region when it is missing, or null. Never throws.
     * @param {string} name @param {string|null} [fallback] - Overrides the atlas's fallback.
     * @returns {UIRegion|null}
     */
    Region(name, fallback = this.fallback) {
        const region = this.Lookup(name);
        if (region) return region;
        if (name && !this.missing.has(name)) {
            this.missing.add(name);
            console.warn(`TextureAtlas${this.name ? ` '${this.name}'` : ""}: region '${name}' not found.`);
        }
        return fallback && fallback !== name ? this.Lookup(fallback) : null;
    }

    /**
     * Draws a region stretched into `dest`. Returns false (nothing drawn) for a missing region
     * or an image that is not loaded yet.
     * @param {CanvasRenderingContext2D} ctx @param {string} name @param {UIRect} dest @param {{smoothing?: boolean, snap?: number|boolean}} [options]
     */
    Draw(ctx, name, dest, options = {}) {
        const region = this.Region(name);
        return region ? DrawRegion(ctx, this.image, region, dest, options) : false;
    }

    /**
     * Draws a region as a nine-slice panel (its own `border`, or `options.border`).
     * @param {CanvasRenderingContext2D} ctx @param {string} name @param {UIRect} dest
     * @param {import("./UIDraw.js").NineSliceOptions & {border?: any}} [options]
     */
    DrawNineSlice(ctx, name, dest, options = {}) {
        const region = this.Region(name);
        return region ? DrawNineSlice(ctx, this.image, region, options.border ?? region.border ?? 0, dest, options) : false;
    }

    /**
     * Checks every region against the image (or declared) size: out of bounds, empty, or a
     * border wider than the region. Returns the problems (also kept in `problems`).
     * @returns {AtlasProblem[]}
     */
    Validate() {
        /** @type {AtlasProblem[]} */ const found = [];
        const loaded = ImageSize(this.image);
        const width = loaded.width || this.size?.[0] || 0, height = loaded.height || this.size?.[1] || 0;
        for (const [name, r] of this.regions) {
            if (!(r.width > 0 && r.height > 0)) found.push({ path: name, message: "empty region", severity: "error" });
            if (width && height && (r.x < 0 || r.y < 0 || r.x + r.width > width || r.y + r.height > height)) {
                found.push({ path: name, message: `region ${r.x},${r.y} ${r.width}x${r.height} outside the ${width}x${height} image`, severity: "error" });
            }
            if (r.border && (r.border.left + r.border.right > r.width || r.border.top + r.border.bottom > r.height)) {
                found.push({ path: name, message: "nine-slice border wider than the region", severity: "warning" });
            }
        }
        const known = new Set(this.problems.map(problem => `${problem.path}|${problem.message}`));
        for (const problem of found) if (!known.has(`${problem.path}|${problem.message}`)) this.problems.push(problem);
        return found;
    }

    /**
     * Reads atlas JSON. Accepted shapes:
     * - GameForgeJS: `{ image?, size?, regions: { name: {x, y, width, height, border?} } }`
     * - UI kit: `{ image?, size?, sprites: { name: { rect: {x, y, width, height}, nineSlice?: {left, top, right, bottom} } } }`
     * - TexturePacker hash `{ frames: { "name.png": { frame: {x, y, w, h}, rotated? } }, meta: { image, size } }`
     *   or array `{ frames: [{ filename, frame, rotated? }] }` (rotated frames are skipped and reported).
     * Unreadable entries are reported in `problems`, never thrown.
     * @param {any} json @param {any} [image] - Image or lazy getter. @param {{name?: string, fallback?: string|null}} [options]
     */
    static FromJSON(json, image = null, options = {}) {
        /** @type {AtlasProblem[]} */ const problems = [];
        /** @type {Record<string, any>} */ const regions = {};
        const data = json && typeof json === "object" ? json : {};
        const rectOf = (/** @type {any} */ value, /** @type {string} */ path) => {
            const r = value && typeof value === "object" ? value : null;
            const x = Number(r?.x), y = Number(r?.y), width = Number(r?.width ?? r?.w), height = Number(r?.height ?? r?.h);
            if (![x, y, width, height].every(Number.isFinite)) { problems.push({ path, message: "missing or invalid rect", severity: "error" }); return null; }
            return { x, y, width, height };
        };
        if (data.regions && typeof data.regions === "object") {
            for (const [name, value] of Object.entries(data.regions)) {
                const rect = rectOf(value, name);
                if (rect) regions[name] = { ...rect, border: value.border ?? value.nineSlice ?? null };
            }
        }
        if (data.sprites && typeof data.sprites === "object") {
            for (const [name, value] of Object.entries(data.sprites)) {
                const rect = rectOf(value?.rect ?? value?.frame ?? value, name);
                if (rect) regions[name] = { ...rect, border: value.nineSlice ?? value.border ?? null };
            }
        }
        if (data.frames) {
            const entries = Array.isArray(data.frames) ? data.frames.map((/** @type {any} */ frame) => [frame?.filename ?? frame?.name, frame]) : Object.entries(data.frames);
            for (const [name, value] of entries) {
                if (typeof name !== "string") { problems.push({ path: "frames", message: "frame without a name", severity: "error" }); continue; }
                if (value?.rotated) { problems.push({ path: name, message: "rotated frames are not supported", severity: "error" }); continue; }
                const rect = rectOf(value?.frame, name);
                if (rect) regions[name] = { ...rect, border: value.border ?? value.nineSlice ?? null };
            }
        }
        if (!data.regions && !data.sprites && !data.frames) problems.push({ path: "", message: "no regions, sprites or frames", severity: "error" });
        const sizeValue = data.size ?? data.meta?.size;
        const size = Array.isArray(sizeValue) ? sizeValue.map(Number) : sizeValue && typeof sizeValue === "object" ? [Number(sizeValue.w ?? sizeValue.width), Number(sizeValue.h ?? sizeValue.height)] : null;
        const atlas = new TextureAtlas(image, regions, { ...options, problems, size });
        atlas.Validate();
        return atlas;
    }

    /** The image file the atlas JSON names (`image` or TexturePacker `meta.image`), if any. @param {any} json @returns {string|null} */
    static ImagePath(json) {
        return json?.image ?? json?.meta?.image ?? null;
    }

    /**
     * Ordered image alternatives, relative to the atlas JSON. A manifest override
     * takes precedence even if explicitly empty, as in AssetManager.LoadAtlas.
     * @param {object} json
     * @param {string|string[]|null} [override]
     * @returns {string[]}
     */
    static ImageCandidates(json, override = null) {
        const declared = override ?? TextureAtlas.ImagePath(json);
        return /** @type {string[]} */ ((Array.isArray(declared) ? declared : [declared]).filter(path => typeof path === "string" && path));
    }

    /**
     * Splits a sprite reference "atlas:region" into its parts (`atlas` null without a prefix).
     * @param {string} reference @returns {{atlas: string|null, region: string}}
     */
    static Split(reference) {
        const value = String(reference ?? "");
        const index = value.indexOf(":");
        return index > 0 ? { atlas: value.slice(0, index), region: value.slice(index + 1) } : { atlas: null, region: value };
    }
}

/** @param {string} name */
function StripExtension(name) {
    return String(name).replace(/\.(png|webp|jpe?g|gif|avif)$/i, "");
}
