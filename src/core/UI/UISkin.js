// @ts-check
import { TextureAtlas } from "./TextureAtlas.js";
import { CanReadPixels, ImageReadProblem, MeterCoverage } from "./MeterCoverage.js";
import { DrawMeter, DrawNineSlice, DrawRegion, DrawText, FillRound, Insets, IsDrawable, ToCss, WithSmoothing } from "./UIDraw.js";

/** "<theme name>\0<reason>" of the area-meter fallbacks already warned on this page (see `UISkin.WarnCoverage`). */
const CoverageWarnings = new Set();

/** @typedef {import("./UIDraw.js").UIRect} UIRect */
/** @typedef {import("./UIDraw.js").UIInsets} UIInsets */
/** @typedef {import("./UIDraw.js").UIRegion} UIRegion */
/** @typedef {import("./UIDraw.js").TextStyle} TextStyle */
/** @typedef {import("./UIDraw.js").MeterLayer} MeterLayer */
/** @typedef {{path: string, message: string, severity: "error"|"warning"}} SkinProblem */
/** @typedef {{image: any, region: UIRegion|null, atlas: string, name: string}} SkinSprite */
/**
 * A style resolved for one state: what to draw (sprite or vector colours), how (nine-slice,
 * smoothing), and its text. `resolvedState` is the state that actually provided it (after the
 * fallback chain) and `styleId` the style entry that did (after component fallbacks).
 * @typedef {object} ResolvedStyle
 * @property {string} id @property {string} state @property {string} resolvedState @property {string} styleId
 * @property {SkinSprite|null} sprite @property {SkinSprite|null} overlay
 * @property {UIInsets|null} slice - Nine-slice border override (else the region's own).
 * @property {UIInsets} content - Content insets (where text/icons go), in source units × scale.
 * @property {number} scale @property {"stretch"|"tile"} fill @property {"stretch"|"tile"} edges @property {boolean} center
 * @property {boolean|undefined} smoothing
 * @property {string|null} background @property {string|null} borderColor @property {number} radius
 * @property {TextStyle|null} text
 * @property {{track?: MeterLayer, fill?: MeterLayer, mask?: MeterLayer|string, frame?: MeterLayer}|null} layers
 * @property {any} fillBounds @property {string|undefined} direction @property {any} inset @property {any} mask
 * @property {"linear"|"area"} fillMode - `area`: area-proportional fill (coverage curve, see `PrepareMeters`).
 * @property {Record<string, any>} raw - The merged style entry (game-specific keys stay available).
 */

/** Visual states a style may define, in no particular order. */
export const UI_STATES = Object.freeze(["normal", "hover", "pressed", "focused", "selected", "disabled", "locked", "cooldown", "dragging", "dropTarget", "invalidTarget"]);

/**
 * Where a state a style does not define falls back to (then on until `normal`). A theme's
 * `fallbacks.states` overrides entries.
 */
export const STATE_FALLBACKS = Object.freeze({
    hover: "normal", pressed: "hover", focused: "hover", selected: "normal", disabled: "normal",
    locked: "disabled", cooldown: "disabled", dragging: "pressed", dropTarget: "hover", invalidTarget: "disabled",
});

/** The theme schema this version reads. */
export const UI_THEME_SCHEMA = "gameforge.ui-theme/1";

/**
 * The visual state of a widget from its flags (`{enabled, pressed, hover, focused, selected,
 * locked, cooldown, dragging, dropTarget, invalidTarget}`), or a state name as it is.
 * Disabled wins, then the transient states, then pressed > hover > focused > selected.
 * @param {string|Record<string, any>|null|undefined} flags @returns {string}
 */
export function UIState(flags) {
    if (typeof flags === "string") return flags || "normal";
    if (!flags) return "normal";
    if (typeof flags.state === "string" && flags.state) return flags.state;
    if (flags.enabled === false || flags.disabled) return "disabled";
    for (const state of ["locked", "cooldown", "invalidTarget", "dropTarget", "dragging", "pressed", "hover", "focused", "selected"]) {
        if (flags[state]) return state;
    }
    return "normal";
}

/**
 * A UI skin: a versioned theme (`schema: "gameforge.ui-theme/1"`) of palette colours, fonts,
 * text styles and component styles (`skins`) with per-state variants, drawn from texture
 * atlases. Missing pieces never throw: a missing state falls back along the state chain
 * (`hover → normal`, `locked → disabled → normal`…), a missing style along the component chain
 * (`fallbacks.styles`, `extends`, then `<component>.default`), and when nothing is left the
 * draw methods return false so the caller draws its built-in (vector) look.
 *
 * Skins hold no global state: register them in a `UISkins` registry kept in the game's
 * context services (`UISkins.For(context)`).
 *
 * @example
 * const skin = new UISkin(themeJson, { atlases: { ui: atlas } });
 * if (!skin.DrawPanel(ctx, "panel.default", rect)) drawVectorPanel(rect);
 * skin.DrawButton(ctx, "button.primary", rect, UIState({ hover: true }), "Start");
 * skin.DrawMeter(ctx, "orb.hp", rect, hp / maxHp);
 */
export class UISkin {
    /**
     * @param {any} theme - Theme JSON (validated; problems are reported, not thrown).
     * @param {{name?: string, atlases?: Record<string, TextureAtlas|null>|Map<string, TextureAtlas|null>}} [options]
     */
    constructor(theme = {}, { name, atlases = {} } = {}) {
        this.theme = theme && typeof theme === "object" && !Array.isArray(theme) ? theme : {};
        this.name = name ?? (typeof this.theme.name === "string" ? this.theme.name : "");
        /** Problems found by `Validate` (and `Check`, once atlases are loaded). */
        this.problems = UISkin.Validate(theme);
        /** @type {Map<string, TextureAtlas|null>} */
        this.atlases = new Map(atlases instanceof Map ? atlases : Object.entries(atlases ?? {}));
        /** Bumped when atlases change, so cached styles are re-resolved. */
        this.version = 0;
        /** @type {Map<string, ResolvedStyle|null>} */ this.cache = new Map();
        /** @type {Record<string, string>} */
        this.stateFallbacks = { ...STATE_FALLBACKS, ...ParseStateFallbacks(this.theme.fallbacks?.states ?? this.theme.stateFallbacks) };
        this.styleFallbacks = { ...(this.theme.fallbacks?.styles ?? {}) };
        /**
         * Coverage curves of `fillMode: "area"` meters, by `styleId|state|direction`, computed
         * once from the atlas pixels when atlases are set (`PrepareMeters`), never while drawing.
         * @type {Map<string, Float32Array|null>}
         */
        this.coverage = new Map();
        /** Why a curve of `coverage` is missing, by the same key (see `ImageReadProblem`). @type {Map<string, string>} */
        this.coverageProblems = new Map();
        /** True once this skin warned that area meters draw linearly (see `WarnCoverage`). */
        this.coverageWarned = false;
        /** Theme-wide image smoothing (unset: leave the canvas's setting, off on pixel-art screens). */
        this.smoothing = typeof this.theme.smoothing === "boolean" ? this.theme.smoothing : undefined;
    }

    /** Style entries by id (`skins`, or `styles`). @returns {Record<string, any>} */
    get styles() {
        return this.theme.skins ?? this.theme.styles ?? {};
    }

    /** Palette colours (`palette`, or `colors`). @returns {Record<string, any>} */
    get palette() {
        return this.theme.palette ?? this.theme.colors ?? {};
    }

    /** Atlas id used by sprite references without an `atlas:` prefix. */
    get defaultAtlas() {
        const declared = this.theme.atlases && typeof this.theme.atlases === "object" && !Array.isArray(this.theme.atlases) ? Object.keys(this.theme.atlases) : [];
        return declared[0] ?? this.atlases.keys().next().value ?? "default";
    }

    /** Sets (or clears) an atlas by id. @param {string} id @param {TextureAtlas|null} atlas */
    SetAtlas(id, atlas) {
        this.atlases.set(id, atlas);
        this.Invalidate();
        this.coverage.clear();
        this.coverageProblems.clear();
        this.PrepareMeters();
        return this;
    }

    /** Ids of the styles whose fill mode is `area` (in the entry or one of its states). @returns {string[]} */
    AreaMeterIds() {
        return Object.entries(this.styles).filter(([, entry]) => entry && typeof entry === "object"
            && (entry.fillMode === "area" || Object.values(entry.states ?? {}).some(state => state && typeof state === "object" && state.fillMode === "area")))
            .map(([id]) => id);
    }

    /**
     * Precomputes the coverage curve of every `fillMode: "area"` meter style (each defined state,
     * its own direction) from its fill and frame alpha: one pixel readback per layer, here and
     * never while drawing. Called by `SetAtlas` and `UISkins.Load`; call it again after a lazily
     * loaded atlas image becomes ready. Without pixel readback (headless) it warns once and the
     * meters draw linearly. Returns the number of curves ready.
     * @param {{read?: typeof MeterCoverage}} [options] - `read`: the curve builder (tests).
     */
    PrepareMeters({ read = MeterCoverage } = {}) {
        const ids = this.AreaMeterIds();
        if (!ids.length) return 0;
        if (read === MeterCoverage && !CanReadPixels()) { this.WarnCoverage("no-readback"); return 0; }
        let ready = 0;
        for (const id of ids) {
            const entry = this.styles[id];
            const states = ["normal", ...Object.keys(entry.states ?? {})];
            for (const state of states) {
                const style = this.Style(id, state);
                if (!style?.layers?.fill?.image || style.fillMode !== "area") continue;
                const direction = style.direction ?? "right";
                const key = `${style.styleId}|${style.resolvedState}|${direction}`;
                if (this.coverage.get(key)) { ready++; continue; }
                const curve = read(style.layers.fill, style.layers.frame ?? null, { direction: /** @type {any} */ (direction), inset: style.inset != null ? Insets(style.inset) : null });
                this.coverage.set(key, curve);
                if (curve) { ready++; this.coverageProblems.delete(key); }
                else if (read === MeterCoverage) this.coverageProblems.set(key, ImageReadProblem(style.layers.fill.image) ?? ImageReadProblem(style.layers.frame?.image ?? style.layers.fill.image) ?? "empty");
            }
        }
        return ready;
    }

    /** The precomputed coverage curve of a resolved area style in a direction, or null. @param {ResolvedStyle} style @param {string} direction */
    CoverageOf(style, direction) {
        return this.coverage.get(`${style.styleId}|${style.resolvedState}|${direction}`) ?? null;
    }

    /**
     * The curve of an area style for drawing. A curve missing because its atlas image was still
     * loading when the atlas was set is computed once, here, when the image is ready (one readback,
     * not every frame). Null (draw linearly) otherwise; the reason is warned once (`WarnCoverage`).
     * @param {ResolvedStyle} style @param {string} direction
     */
    AreaCoverage(style, direction) {
        const key = `${style.styleId}|${style.resolvedState}|${direction}`;
        const known = this.coverage.get(key);
        if (known) return known;
        const fill = style.layers?.fill;
        let problem = this.coverageProblems.get(key) ?? (this.coverage.has(key) ? "empty" : null);
        if (problem === null || problem === "loading") {
            problem = ImageReadProblem(fill?.image);
            if (problem === "loading") return null; // still loading: linear for now, no warning yet
            if (problem === null) {
                const curve = MeterCoverage(fill, style.layers?.frame ?? null, { direction: /** @type {any} */ (direction), inset: style.inset != null ? Insets(style.inset) : null });
                this.coverage.set(key, curve);
                if (curve) { this.coverageProblems.delete(key); return curve; }
                problem = "empty";
            }
            this.coverageProblems.set(key, problem);
        }
        this.WarnCoverage(problem, style.styleId);
        return null;
    }

    /**
     * Warns that this theme's area meters draw linearly, and why; once per theme name and reason
     * for the page (an editor that rebuilds the skin on every edit does not repeat it).
     * @param {string} [reason] - `ImageReadProblem` reason, or "empty" (the fill has no visible pixels).
     * @param {string} [styleId]
     */
    WarnCoverage(reason = "no-readback", styleId = "") {
        this.coverageWarned = true;
        const once = `${this.name}\u0000${reason}`;
        if (CoverageWarnings.has(once)) return;
        CoverageWarnings.add(once);
        const style = styleId ? ` ("${styleId}")` : "";
        const message = {
            "no-readback": `no canvas pixel readback here; fillMode "area" meters draw linearly.`,
            tainted: `the atlas image${style} is cross-origin without CORS (a tainted canvas cannot be read back), so fillMode "area" meters draw linearly. Serve the image from the page's origin, or with CORS and crossOrigin = "anonymous" set before src.`,
            missing: `the fill layer${style} has no atlas image; fillMode "area" meters draw linearly.`,
        }[reason] ?? `no coverage curve${style} (${reason}); fillMode "area" meters draw linearly.`;
        console.warn(`UISkin '${this.name}': ${message}`);
    }

    /** Drops cached styles (after editing the theme or atlases). */
    Invalidate() {
        this.cache.clear();
        this.version++;
    }

    /** True when the skin has a style entry with this id (no fallback). @param {string} id */
    Has(id) {
        return Object.hasOwn(this.styles, id);
    }

    /**
     * A sprite reference ("atlas:region", or "region" in the default atlas) resolved to its
     * image and region, or null when the atlas, region or image is missing or not loaded yet.
     * @param {string|null|undefined} reference @returns {SkinSprite|null}
     */
    Sprite(reference) {
        if (typeof reference !== "string" || !reference) return null;
        const { atlas: prefix, region: name } = TextureAtlas.Split(reference);
        const id = prefix ?? this.defaultAtlas;
        const atlas = this.atlases.get(id);
        if (!atlas) return null;
        const region = atlas.Lookup(name);
        const image = atlas.image;
        if (!region || !IsDrawable(image)) return null;
        return { image, region, atlas: id, name };
    }

    /**
     * A colour: a palette name ("gold", or a dotted path "resource.hp"), a CSS string or a 0..1
     * array, as CSS; `fallback` when unset.
     * @param {any} value @param {string|null} [fallback=null] @returns {string|null}
     */
    Color(value, fallback = null) {
        if (value == null || value === "") return fallback;
        if (typeof value === "string") {
            const named = Lookup(this.palette, value);
            if (named != null && typeof named !== "object") return ToCss(named);
            if (Array.isArray(named)) return ToCss(named);
            return value;
        }
        return ToCss(value, fallback ?? undefined);
    }

    /** A font family list for a theme font id, or the value as a CSS family. @param {any} font */
    FontFamily(font) {
        const fonts = this.theme.fonts ?? {};
        const entry = typeof font === "string" ? fonts[font] : null;
        if (entry == null) return typeof font === "string" ? font : null;
        if (typeof entry === "string") return entry;
        const fallback = Array.isArray(entry.fallback) ? entry.fallback.join(", ") : entry.fallback;
        return [entry.family ? Quote(entry.family) : null, fallback].filter(Boolean).join(", ") || null;
    }

    /**
     * A text style by id (`text`/`textStyles` of the theme) or inline object, with fonts and
     * colours resolved, merged over `overrides`' unset keys… i.e. explicit `overrides` win.
     * Null when the id is unknown.
     * @param {string|Record<string, any>|null|undefined} style @param {TextStyle} [overrides]
     * @returns {TextStyle|null}
     */
    TextStyle(style, overrides = {}) {
        const styles = this.theme.text ?? this.theme.textStyles ?? {};
        const entry = typeof style === "string" ? styles[style] : style;
        if (!entry || typeof entry !== "object") return null;
        const fonts = this.theme.fonts ?? {};
        const font = entry.font != null ? fonts[entry.font] : null;
        /** @type {TextStyle} */
        const result = {};
        const family = this.FontFamily(entry.font ?? entry.family);
        if (family) result.family = family;
        const weight = entry.weight ?? (font && typeof font === "object" ? font.weight : undefined);
        if (weight != null) result.weight = weight;
        for (const key of ["size", "align", "valign", "lineHeight", "wrap", "ellipsis", "baseline", "fontStyle", "maxWidth", "clip"]) {
            if (entry[key] != null) /** @type {Record<string, any>} */ (result)[key] = entry[key];
        }
        if (entry.color != null) result.color = this.Color(entry.color);
        const outline = entry.outline ?? entry.stroke;
        if (outline) {
            result.outline = typeof outline === "object" && !Array.isArray(outline)
                ? { color: this.Color(outline.color ?? "#000"), width: outline.width ?? 2 }
                : { color: this.Color(outline), width: 2 };
        }
        if (entry.shadow) {
            const s = entry.shadow;
            result.shadow = Array.isArray(s) ? { x: s[0] ?? 0, y: s[1] ?? 0, blur: s[2] ?? 0, color: this.Color(s[3] ?? "rgba(0,0,0,0.6)") }
                : { x: s.x ?? 0, y: s.y ?? 0, blur: s.blur ?? 0, color: this.Color(s.color ?? "rgba(0,0,0,0.6)") };
        }
        for (const [key, value] of Object.entries(overrides ?? {})) if (value !== undefined) /** @type {any} */ (result)[key] = value;
        return result;
    }

    /**
     * The state chain of `state`: itself, its fallbacks, and `normal` last (cycles cut).
     * @param {string} state @returns {string[]}
     */
    StateChain(state) {
        /** @type {string[]} */
        const chain = [];
        let current = state || "normal";
        while (current && !chain.includes(current)) {
            chain.push(current);
            if (current === "normal") break;
            current = this.stateFallbacks[current] ?? "normal";
        }
        if (!chain.includes("normal")) chain.push("normal");
        return chain;
    }

    /**
     * Style ids tried for `id`: itself, its `fallbacks.styles` entries, the `extends` chain of
     * each, and finally the component default `<component>.default` ("button.danger" →
     * "button.default"). Cycles are cut.
     * @param {string} id @returns {string[]}
     */
    StyleChain(id) {
        /** @type {string[]} */
        const chain = [];
        const visit = (/** @type {any} */ value) => {
            if (typeof value !== "string" || !value || chain.includes(value)) return;
            chain.push(value);
            const entry = this.styles[value];
            if (entry && typeof entry === "object" && typeof entry.extends === "string") visit(entry.extends);
            visit(this.styleFallbacks[value]);
        };
        visit(id);
        const component = String(id ?? "").split(".")[0];
        if (component) visit(`${component}.default`);
        return chain;
    }

    /**
     * The style `id` resolved for `state` (a state name or flags, see `UIState`), following the
     * state and component fallback chains; null when nothing in the skin can draw it (the
     * caller then draws without the skin). Results are cached until atlases change.
     * @param {string} id @param {string|Record<string, any>} [state="normal"] @returns {ResolvedStyle|null}
     */
    Style(id, state = "normal") {
        const name = UIState(state);
        const ready = [...this.atlases.values()].map(atlas => (atlas?.ready ? 1 : 0)).join("");
        const key = `${id}|${name}|${ready}`;
        if (this.cache.has(key)) return /** @type {ResolvedStyle|null} */ (this.cache.get(key));
        let result = null;
        for (const styleId of this.StyleChain(id)) {
            const entry = this.styles[styleId];
            if (entry == null) continue;
            result = this.ResolveEntry(id, styleId, entry, name);
            if (result) break;
        }
        if (this.cache.size > 512) this.cache.clear();
        this.cache.set(key, result);
        return result;
    }

    /** @param {string} id @param {string} styleId @param {any} entry @param {string} state @returns {ResolvedStyle|null} */
    ResolveEntry(id, styleId, entry, state) {
        const base = typeof entry === "string" ? { sprite: entry } : entry;
        if (!base || typeof base !== "object") return null;
        const states = base.states && typeof base.states === "object" ? base.states : {};
        for (const candidate of this.StateChain(state)) {
            const spec = this.StateSpec(base, states, candidate, 0);
            if (!spec) continue;
            const resolved = this.Build(id, styleId, state, candidate, spec);
            if (resolved) return resolved;
        }
        return null;
    }

    /**
     * The merged entry of one state (`base` states merged under it), or null when the style does not define it.
     * @param {Record<string, any>} base @param {Record<string, any>} states @param {string} state @param {number} depth
     * @returns {Record<string, any>|null}
     */
    StateSpec(base, states, state, depth) {
        const { states: _, ...shared } = base;
        let spec = states[state];
        if (spec == null) return state === "normal" ? shared : null;
        if (typeof spec === "string") spec = { sprite: spec };
        if (typeof spec !== "object" || depth > 8) return null;
        const under = typeof spec.base === "string" ? this.StateSpec(base, states, spec.base, depth + 1) : shared;
        return { ...(under ?? shared), ...spec };
    }

    /**
     * A resolved style from a merged entry, or null when it can draw nothing now.
     * @param {string} id @param {string} styleId @param {string} state @param {string} resolvedState @param {Record<string, any>} spec
     * @returns {ResolvedStyle|null}
     */
    Build(id, styleId, state, resolvedState, spec) {
        const sprite = this.Sprite(spec.sprite);
        if (spec.sprite && !sprite && !spec.background && !spec.color) return null;
        const layers = this.Layers(spec);
        const background = this.Color(spec.background ?? (spec.sprite ? null : spec.color));
        if (!sprite && !background && !layers) return null;
        const scale = Number(spec.scale) > 0 ? Number(spec.scale) : 1;
        return {
            id, state, resolvedState, styleId,
            sprite, overlay: this.Sprite(spec.overlay),
            slice: spec.slice != null || spec.nineSlice != null ? Insets(spec.slice ?? spec.nineSlice) : null,
            content: Insets(spec.content ?? spec.contentInsets ?? spec.padding ?? 0),
            scale,
            fill: /** @type {"stretch"|"tile"} */ (spec.fill === "tile" ? "tile" : "stretch"),
            edges: /** @type {"stretch"|"tile"} */ (spec.edges === "tile" ? "tile" : "stretch"),
            center: spec.center !== false,
            smoothing: typeof spec.smoothing === "boolean" ? spec.smoothing : this.smoothing,
            background,
            borderColor: this.Color(spec.borderColor ?? null),
            radius: Number(spec.radius) || 0,
            text: spec.text != null ? this.TextStyle(spec.text) : null,
            layers,
            fillBounds: spec.fillBounds ?? null,
            direction: spec.direction,
            inset: spec.inset ?? null,
            mask: spec.mask,
            fillMode: spec.fillMode === "area" ? "area" : "linear",
            raw: spec,
        };
    }

    /** Meter layers of a style (`layers: {track, fill, mask, frame}` or the same keys at top level). @param {Record<string, any>} spec */
    Layers(spec) {
        const source = spec.layers && typeof spec.layers === "object" ? spec.layers
            : (spec.track || spec.fill && typeof spec.fill === "string" && spec.fill !== "stretch" && spec.fill !== "tile" || spec.frame)
                ? { track: spec.track, fill: spec.fill, frame: spec.frame, mask: typeof spec.mask === "string" && !["rect", "rounded", "circle"].includes(spec.mask) ? spec.mask : undefined }
                : null;
        if (!source) return null;
        const layer = (/** @type {any} */ value) => {
            if (value == null) return undefined;
            if (typeof value === "string") {
                const sprite = this.Sprite(value);
                if (sprite) return { image: sprite.image, region: sprite.region };
                // Not a sprite: a palette name or CSS colour (an unknown sprite draws nothing).
                return value.includes("/") ? undefined : { color: this.Color(value) };
            }
            if (Array.isArray(value)) return { color: ToCss(value) };
            if (typeof value === "object") {
                const sprite = this.Sprite(value.sprite);
                return sprite ? { image: sprite.image, region: sprite.region, border: value.slice ?? value.border, scale: value.scale, fill: value.fill }
                    : value.color != null ? { color: this.Color(value.color), radius: value.radius } : undefined;
            }
            return undefined;
        };
        const result = { track: layer(source.track), fill: layer(source.fill), frame: layer(source.frame), mask: layer(source.mask) };
        return result.track || result.fill || result.frame ? result : null;
    }

    /** `rect` inset by a style's content insets (scaled). @param {ResolvedStyle} style @param {UIRect} rect @returns {UIRect} */
    ContentRect(style, rect) {
        const c = style.content, k = style.scale;
        return { x: rect.x + c.left * k, y: rect.y + c.top * k, width: Math.max(0, rect.width - (c.left + c.right) * k), height: Math.max(0, rect.height - (c.top + c.bottom) * k) };
    }

    /**
     * Draws a resolved style's box: its sprite (nine-sliced with its border) or its colours, then
     * its overlay. Returns true when something was drawn.
     * @param {CanvasRenderingContext2D} ctx @param {ResolvedStyle} style @param {UIRect} rect @param {{smoothing?: boolean}} [options]
     */
    DrawBox(ctx, style, rect, options = {}) {
        const smoothing = typeof options.smoothing === "boolean" ? options.smoothing : style.smoothing;
        let drawn = false;
        if (style.sprite) drawn = this.DrawSpriteBox(ctx, style.sprite, style, rect, smoothing);
        if (!drawn && style.background) {
            FillRound(ctx, rect.x, rect.y, rect.width, rect.height, Math.min(style.radius, rect.width / 2, rect.height / 2), style.background);
            if (style.borderColor) {
                ctx.save();
                ctx.strokeStyle = style.borderColor;
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (style.radius > 0 && typeof ctx.roundRect === "function") ctx.roundRect(rect.x, rect.y, rect.width, rect.height, style.radius);
                else ctx.rect(rect.x, rect.y, rect.width, rect.height);
                ctx.stroke();
                ctx.restore();
            }
            drawn = true;
        }
        if (style.overlay) this.DrawSpriteBox(ctx, style.overlay, style, rect, smoothing);
        return drawn;
    }

    /** @param {CanvasRenderingContext2D} ctx @param {SkinSprite} sprite @param {ResolvedStyle} style @param {UIRect} rect @param {boolean|undefined} smoothing */
    DrawSpriteBox(ctx, sprite, style, rect, smoothing) {
        const border = style.slice ?? sprite.region?.border;
        if (border) return DrawNineSlice(ctx, sprite.image, sprite.region, border, rect, { scale: style.scale, fill: style.fill, edges: style.edges, center: style.center, smoothing, snap: true });
        return DrawRegion(ctx, sprite.image, sprite.region, rect, { smoothing });
    }

    /**
     * Draws a panel style. Returns false (nothing drawn) when the skin cannot draw it.
     * @param {CanvasRenderingContext2D} ctx @param {string} id @param {UIRect} rect
     * @param {string|Record<string, any>} [state] @param {{smoothing?: boolean}} [options]
     */
    DrawPanel(ctx, id, rect, state = "normal", options = {}) {
        const style = this.Style(id, state);
        return style ? this.DrawBox(ctx, style, rect, options) : false;
    }

    /**
     * Draws a button style in a state, and its label (the style's `text` style, inside its
     * content insets) when given. Returns false when the skin cannot draw it.
     * @param {CanvasRenderingContext2D} ctx @param {string} id @param {UIRect} rect
     * @param {string|Record<string, any>} [state] @param {string} [label] @param {{smoothing?: boolean, text?: TextStyle}} [options]
     */
    DrawButton(ctx, id, rect, state = "normal", label = "", options = {}) {
        const style = this.Style(id, state);
        if (!style || !this.DrawBox(ctx, style, rect, options)) return false;
        if (label) {
            const text = { align: /** @type {CanvasTextAlign} */ ("center"), valign: /** @type {"middle"} */ ("middle"), ellipsis: true, ...(style.text ?? {}), ...(options.text ?? {}) };
            const offset = Array.isArray(style.raw.pressedOffset) && style.resolvedState === "pressed" ? style.raw.pressedOffset : [0, 0];
            const box = this.ContentRect(style, rect);
            DrawText(ctx, label, { ...box, x: box.x + offset[0], y: box.y + offset[1] }, text);
        }
        return true;
    }

    /**
     * Draws a meter style (bar, gauge or orb) at `fraction` (0..1). `options.direction` /
     * `text` override the style's. Returns the meter geometry, or null when the skin cannot draw
     * it.
     * @param {CanvasRenderingContext2D} ctx @param {string} id @param {UIRect} rect @param {number} fraction
     * @param {{direction?: "right"|"left"|"up"|"down", text?: string, state?: string|Record<string, any>, smoothing?: boolean, effects?: any[]}} [options]
     */
    DrawMeter(ctx, id, rect, fraction, options = {}) {
        const style = this.Style(id, options.state ?? "normal");
        if (!style?.layers) return null;
        const { track, fill, frame, mask } = style.layers;
        const shape = typeof style.mask === "string" && ["rect", "rounded", "circle"].includes(style.mask) ? style.mask : undefined;
        const direction = options.direction ?? style.direction ?? "right";
        // Area meters sample their precomputed curve (no pixel readback here); without one they
        // draw linearly (warned once).
        let coverage = null;
        if (style.fillMode === "area") {
            coverage = this.AreaCoverage(style, direction);
        }
        return DrawMeter(ctx, rect, fraction, {
            direction: /** @type {any} */ (direction),
            fillMode: coverage ? "area" : "linear", coverage,
            track, fill, frame,
            mask: /** @type {any} */ (mask ?? shape),
            radius: style.radius,
            fillBounds: style.fillBounds, inset: style.inset,
            text: options.text, textStyle: style.text ?? undefined,
            effects: options.effects,
            smoothing: typeof options.smoothing === "boolean" ? options.smoothing : style.smoothing,
        });
    }

    /**
     * Draws text with a theme text style (see `UIDraw.DrawText` for point and box targets);
     * `overrides` win over the style. Returns false (nothing drawn) for an unknown style.
     * @param {CanvasRenderingContext2D} ctx @param {string} text @param {{x: number, y: number, width?: number, height?: number}} target
     * @param {string|Record<string, any>} style @param {TextStyle} [overrides]
     */
    DrawText(ctx, text, target, style, overrides = {}) {
        const resolved = this.TextStyle(style, overrides);
        if (!resolved) return false;
        DrawText(ctx, text, target, resolved);
        return true;
    }

    /**
     * The sprite reference of an icon id (`icons` of the theme: flat ids or nested groups,
     * "skills.fireball"), else `fallback`, else the theme's `icons.fallback`; null when none.
     * @param {string} id @param {string|null} [fallback] @returns {string|null}
     */
    Icon(id, fallback = null) {
        const icons = this.theme.icons ?? {};
        const value = icons[id] ?? Lookup(icons, id);
        if (typeof value === "string") return value;
        if (fallback) return icons[fallback] ?? Lookup(icons, fallback) ?? fallback;
        return typeof icons.fallback === "string" ? icons.fallback : null;
    }

    /**
     * Draws a sprite (reference or icon id) stretched into `rect`. Returns false when missing.
     * @param {CanvasRenderingContext2D} ctx @param {string} reference @param {UIRect} rect @param {{smoothing?: boolean}} [options]
     */
    DrawSprite(ctx, reference, rect, options = {}) {
        const sprite = this.Sprite(reference) ?? this.Sprite(this.Icon(reference) ?? "");
        if (!sprite) return false;
        const smoothing = typeof options.smoothing === "boolean" ? options.smoothing : this.smoothing;
        return WithSmoothing(ctx, smoothing, () => DrawRegion(ctx, sprite.image, sprite.region, rect));
    }

    /**
     * Checks every sprite reference of the theme against the loaded atlases (missing atlas or
     * region); the problems are added to `problems` and returned.
     * @returns {SkinProblem[]}
     */
    Check() {
        /** @type {SkinProblem[]} */ const found = [];
        const check = (/** @type {any} */ reference, /** @type {string} */ path) => {
            if (typeof reference !== "string" || !reference || !reference.includes("/")) return;
            const { atlas: prefix, region } = TextureAtlas.Split(reference);
            const atlas = this.atlases.get(prefix ?? this.defaultAtlas);
            if (!atlas) found.push({ path, message: `atlas '${prefix ?? this.defaultAtlas}' is not loaded`, severity: "error" });
            else if (!atlas.Lookup(region)) found.push({ path, message: `sprite '${reference}' not found in atlas '${prefix ?? this.defaultAtlas}'`, severity: "error" });
        };
        const walk = (/** @type {any} */ value, /** @type {string} */ path) => {
            if (typeof value === "string") check(value, path);
            else if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${path}[${index}]`));
            else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) walk(item, `${path}.${key}`);
        };
        walk(this.styles, "skins");
        walk(this.theme.icons ?? {}, "icons");
        const known = new Set(this.problems.map(problem => `${problem.path}|${problem.message}`));
        for (const problem of found) if (!known.has(`${problem.path}|${problem.message}`)) this.problems.push(problem);
        return found;
    }

    /**
     * Loads the theme's font files (`fonts.<id>.src` / `files`, relative to `base`) with the
     * FontFace API when the browser has it; failures are warnings (the fallback families draw
     * meanwhile).
     * @param {string} base
     */
    async LoadFonts(base) {
        const fonts = this.theme.fonts ?? {};
        const FontFaceClass = /** @type {any} */ (globalThis).FontFace;
        const documentFonts = /** @type {any} */ (globalThis).document?.fonts;
        if (typeof FontFaceClass !== "function" || !documentFonts) return;
        await Promise.all(Object.entries(fonts).map(async ([id, entry]) => {
            if (!entry || typeof entry !== "object" || !entry.family) return;
            const files = [entry.src, ...(Array.isArray(entry.files) ? entry.files : [])].filter(file => typeof file === "string");
            if (!files.length) return;
            try {
                const face = new FontFaceClass(entry.family, files.map(file => `url(${JSON.stringify(ResolveUrl(file, base))})`).join(", "), { weight: String(entry.weight ?? "normal"), style: entry.style ?? "normal" });
                documentFonts.add(await face.load());
            } catch (error) {
                console.warn(`UISkin '${this.name}': font '${id}' could not load (${/** @type {any} */ (error)?.message ?? error}); using its fallback.`);
            }
        }));
        this.Invalidate();
    }

    /**
     * Validates theme JSON against `gameforge.ui-theme/1` without throwing: returns the problems
     * (errors make parts of the theme unusable; warnings are tolerated). Themes without a
     * `schema` (UI-kit drafts) are read as version 1 with a warning.
     * @param {any} theme @returns {SkinProblem[]}
     */
    static Validate(theme) {
        /** @type {SkinProblem[]} */ const problems = [];
        const error = (/** @type {string} */ path, /** @type {string} */ message) => problems.push({ path, message, severity: "error" });
        const warn = (/** @type {string} */ path, /** @type {string} */ message) => problems.push({ path, message, severity: "warning" });
        if (!theme || typeof theme !== "object" || Array.isArray(theme)) { error("", "theme must be an object"); return problems; }
        if (theme.schema === undefined) warn("schema", `no schema; read as ${UI_THEME_SCHEMA}`);
        else if (typeof theme.schema !== "string" || !theme.schema.startsWith("gameforge.ui-theme/")) error("schema", `unknown schema '${theme.schema}'`);
        else if (theme.schema !== UI_THEME_SCHEMA) error("schema", `unsupported version '${theme.schema}' (this engine reads ${UI_THEME_SCHEMA})`);
        if (theme.name !== undefined && typeof theme.name !== "string") warn("name", "name should be a string");
        const atlasIds = new Set();
        if (theme.atlases !== undefined) {
            if (!theme.atlases || typeof theme.atlases !== "object" || Array.isArray(theme.atlases)) error("atlases", "atlases must be an object of { json, image }");
            else for (const [id, atlas] of Object.entries(theme.atlases)) {
                atlasIds.add(id);
                if (!atlas || typeof atlas !== "object" || typeof atlas.json !== "string") error(`atlases.${id}`, "an atlas needs a json path");
                if (atlas?.image !== undefined && typeof atlas.image !== "string" && !(Array.isArray(atlas.image) && atlas.image.every((/** @type {any} */ path) => typeof path === "string"))) {
                    error(`atlases.${id}.image`, "image must be a path or a list of paths");
                }
            }
        } else if (typeof theme.atlas === "string") {
            warn("atlas", "single 'atlas' path (draft format); use atlases: { id: { json, image } }");
            atlasIds.add("default");
        }
        const palette = theme.palette ?? theme.colors;
        if (palette !== undefined && (!palette || typeof palette !== "object")) error("palette", "palette must be an object");
        const skins = theme.skins ?? theme.styles;
        if (skins !== undefined && (!skins || typeof skins !== "object" || Array.isArray(skins))) { error("skins", "skins must be an object"); return problems; }
        for (const [id, entry] of Object.entries(skins ?? {})) {
            const path = `skins.${id}`;
            if (typeof entry === "string") continue;
            if (!entry || typeof entry !== "object") { error(path, "a style must be an object or a sprite reference"); continue; }
            if (entry.extends !== undefined && !Object.hasOwn(skins, entry.extends)) error(`${path}.extends`, `unknown style '${entry.extends}'`);
            if (entry.states !== undefined) {
                if (!entry.states || typeof entry.states !== "object") error(`${path}.states`, "states must be an object");
                else for (const [state, value] of Object.entries(entry.states)) {
                    if (!UI_STATES.includes(state)) warn(`${path}.states.${state}`, `unknown state '${state}'`);
                    if (typeof value !== "string" && (!value || typeof value !== "object")) error(`${path}.states.${state}`, "a state must be a sprite reference or an object");
                    if (value && typeof value === "object" && value.base !== undefined && !UI_STATES.includes(value.base)) warn(`${path}.states.${state}.base`, `unknown base state '${value.base}'`);
                }
            }
            if (entry.direction !== undefined && !["right", "left", "up", "down"].includes(entry.direction)) error(`${path}.direction`, `unknown direction '${entry.direction}'`);
            if (entry.fillMode !== undefined && entry.fillMode !== "linear" && entry.fillMode !== "area") error(`${path}.fillMode`, `unknown fill mode '${entry.fillMode}' (linear or area)`);
            if (entry.fillBounds !== undefined && !ValidBounds(entry.fillBounds)) error(`${path}.fillBounds`, "fillBounds must be [left, top, right, bottom] insets or {x, y, width, height}");
            for (const key of ["content", "contentInsets", "slice", "inset"]) {
                if (entry[key] !== undefined && !ValidInsets(entry[key])) error(`${path}.${key}`, `${key} must be a number or [left, top, right, bottom]`);
            }
            const sprites = [entry.sprite, entry.overlay, ...Object.values(entry.states ?? {}).flatMap(value => (typeof value === "string" ? [value] : [value?.sprite, value?.overlay])),
                ...Object.values(entry.layers ?? {}), entry.track, entry.frame];
            for (const reference of sprites) {
                if (typeof reference !== "string") continue;
                const { atlas } = TextureAtlas.Split(reference);
                if (atlas && atlasIds.size && !atlasIds.has(atlas)) error(path, `sprite '${reference}' names unknown atlas '${atlas}'`);
            }
        }
        const fallbacks = theme.fallbacks?.states ?? theme.stateFallbacks;
        if (fallbacks !== undefined) {
            const parsed = ParseStateFallbacks(fallbacks);
            for (const [from, to] of Object.entries(parsed)) {
                if (!UI_STATES.includes(from) || !UI_STATES.includes(to)) warn("fallbacks.states", `unknown state in '${from} → ${to}'`);
            }
            /** @type {Record<string, string>} */
            const merged = { ...STATE_FALLBACKS, ...parsed };
            for (const start of Object.keys(merged)) {
                const seen = new Set();
                let state = start;
                while (state && state !== "normal" && !seen.has(state)) { seen.add(state); state = merged[state]; }
                if (state && state !== "normal" && seen.has(state)) { error("fallbacks.states", `state fallback cycle at '${start}'`); break; }
            }
        }
        return problems;
    }
}

/**
 * The skins of one game, kept in its context services (`UISkins.For(context)`), never global:
 * two games on one page keep their own skins. The first registered skin is the default.
 *
 * @example
 * const skins = UISkins.For(context);
 * await skins.Load("assets/ui/themes/main/theme.json", { assets: context.assets });
 * hudFrame.SetSkin(skins.Get());
 */
export class UISkins {
    /** Service name in `context.services`. */
    static SERVICE = "uiSkins";

    /**
     * The registry of a game context (created on first use unless `create` is false).
     * @param {{services?: Map<string, any>}|null|undefined} context @param {boolean} [create=true] @returns {UISkins|null}
     */
    static For(context, create = true) {
        const services = context?.services;
        if (!services || typeof services.get !== "function") return create ? new UISkins() : null;
        let skins = services.get(UISkins.SERVICE);
        if (!skins && create) { skins = new UISkins(); services.set(UISkins.SERVICE, skins); }
        return skins ?? null;
    }

    constructor() {
        /** @type {Map<string, UISkin>} */ this.skins = new Map();
        /** @type {string|null} */ this.defaultName = null;
    }

    /** Registers a skin (a `UISkin` or theme JSON) by name. @param {string} name @param {UISkin|any} skin */
    Register(name, skin) {
        const value = skin instanceof UISkin ? skin : new UISkin(skin, { name });
        this.skins.set(name, value);
        this.defaultName ??= name;
        return value;
    }

    /** A skin by name, or the default skin (null when none). @param {string|null} [name] @returns {UISkin|null} */
    Get(name = null) {
        if (name) return this.skins.get(name) ?? null;
        return this.defaultName ? this.skins.get(this.defaultName) ?? null : null;
    }

    /** Makes a registered skin the default. @param {string} name */
    Use(name) {
        if (!this.skins.has(name)) throw new Error(`UISkins: no skin '${name}'.`);
        this.defaultName = name;
        return this.skins.get(name);
    }

    /** @param {string} name */
    Remove(name) {
        this.skins.delete(name);
        if (this.defaultName === name) this.defaultName = this.skins.keys().next().value ?? null;
    }

    Names() {
        return [...this.skins.keys()];
    }

    /**
     * Loads a theme JSON and its atlases (paths relative to the theme; atlas images relative to
     * their JSON) and registers the skin. Atlases load as optional assets through `assets`
     * (an `AssetManager`, or a private one): a missing atlas leaves the skin drawing its
     * fallbacks. Problems are reported in `skin.problems`, never thrown (only an unreadable
     * theme file rejects).
     * @param {string} url @param {{name?: string, assets?: any, fetch?: typeof fetch}} [options]
     * @returns {Promise<UISkin>}
     */
    async Load(url, { name, assets = null, fetch: fetcher = globalThis.fetch } = {}) {
        const response = await fetcher(url);
        if (!response.ok) throw new Error(`UISkins: theme not found: ${url}`);
        const theme = await response.json();
        const base = response.url || url;
        const skin = new UISkin(theme, { name: name ?? theme?.name ?? url });
        const declared = theme?.atlases && typeof theme.atlases === "object" && !Array.isArray(theme.atlases)
            ? Object.entries(theme.atlases)
            : typeof theme?.atlas === "string" ? [["default", { json: theme.atlas }]] : [];
        let manager = assets;
        if (!manager || typeof manager.QueueAtlas !== "function") {
            const { AssetManager } = await import("../Assets/AssetManager.js");
            manager = new AssetManager({ shared: false });
        }
        await Promise.all(declared.map(async ([id, atlas]) => {
            if (!atlas || typeof atlas.json !== "string") return;
            const key = `${skin.name}:${id}`;
            manager.QueueAtlas(key, ResolveUrl(atlas.json, base), { image: atlas.image, optional: true, lazy: true });
            skin.SetAtlas(/** @type {string} */ (id), /** @type {any} */ (await manager.LoadAsset(key, "atlas")));
        }));
        // Area meters: coverage curves from the loaded atlas pixels, once, before any draw.
        skin.PrepareMeters();
        skin.Check();
        await skin.LoadFonts(base);
        for (const problem of skin.problems) console.warn(`UISkin '${skin.name}' ${problem.path}: ${problem.message}`);
        this.Register(skin.name, skin);
        return skin;
    }
}

/** "a→b" strings, [from, to] pairs or {from: to}: a state fallback table. @returns {Record<string, string>} */
/** @param {any} value @returns {Record<string, string>} */
function ParseStateFallbacks(value) {
    /** @type {Record<string, string>} */ const result = {};
    if (Array.isArray(value)) {
        for (const item of value) {
            if (typeof item === "string") {
                const [from, to] = item.split(/\s*(?:→|->)\s*/);
                if (from && to) result[from.trim()] = to.trim();
            } else if (Array.isArray(item) && item.length === 2) result[item[0]] = item[1];
        }
    } else if (value && typeof value === "object") {
        for (const [from, to] of Object.entries(value)) if (typeof to === "string") result[from] = to;
    }
    return result;
}

/** @param {any} value */
function ValidInsets(value) {
    if (typeof value === "number") return value >= 0;
    if (Array.isArray(value)) return (value.length === 2 || value.length === 4) && value.every(v => typeof v === "number" && v >= 0);
    return Boolean(value && typeof value === "object");
}

/** @param {any} value */
function ValidBounds(value) {
    if (Array.isArray(value)) return value.length === 4 && value.every(v => typeof v === "number" && v >= 0);
    if (value && typeof value === "object") {
        if ("width" in value) return ["x", "y", "width", "height"].every(key => typeof value[key] === "number" && value[key] >= 0);
        return ["left", "top", "right", "bottom"].some(key => key in value);
    }
    return false;
}

/** A dotted path in an object ("resource.hp"). */
/** @param {any} object @param {string} path */
function Lookup(object, path) {
    if (!object || typeof path !== "string") return undefined;
    if (Object.hasOwn(object, path)) return object[path];
    let value = object;
    for (const part of path.split(".")) {
        if (!value || typeof value !== "object" || !Object.hasOwn(value, part)) return undefined;
        value = value[part];
    }
    return value;
}

/** A CSS font family name, quoted when it has spaces. @param {string} family */
function Quote(family) {
    return /[\s,]/.test(family) && !/^["']/.test(family) ? `"${family}"` : family;
}

/** @param {string} path @param {string} base */
function ResolveUrl(path, base) {
    try { return new URL(path, new URL(base, globalThis.location?.href ?? "http://localhost/")).href; }
    catch { return path; }
}
