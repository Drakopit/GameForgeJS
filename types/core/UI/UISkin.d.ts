/**
 * The visual state of a widget from its flags (`{enabled, pressed, hover, focused, selected,
 * locked, cooldown, dragging, dropTarget, invalidTarget}`), or a state name as it is.
 * Disabled wins, then the transient states, then pressed > hover > focused > selected.
 * @param {string|Record<string, any>|null|undefined} flags @returns {string}
 */
export function UIState(flags: string | Record<string, any> | null | undefined): string;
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
export const UI_STATES: readonly string[];
/**
 * Where a state a style does not define falls back to (then on until `normal`). A theme's
 * `fallbacks.states` overrides entries.
 */
export const STATE_FALLBACKS: Readonly<{
    hover: "normal";
    pressed: "hover";
    focused: "hover";
    selected: "normal";
    disabled: "normal";
    locked: "disabled";
    cooldown: "disabled";
    dragging: "pressed";
    dropTarget: "hover";
    invalidTarget: "disabled";
}>;
/** The theme schema this version reads. */
export const UI_THEME_SCHEMA: "gameforge.ui-theme/1";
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
     * Validates theme JSON against `gameforge.ui-theme/1` without throwing: returns the problems
     * (errors make parts of the theme unusable; warnings are tolerated). Themes without a
     * `schema` (UI-kit drafts) are read as version 1 with a warning.
     * @param {any} theme @returns {SkinProblem[]}
     */
    static Validate(theme: any): SkinProblem[];
    /**
     * @param {any} theme - Theme JSON (validated; problems are reported, not thrown).
     * @param {{name?: string, atlases?: Record<string, TextureAtlas|null>|Map<string, TextureAtlas|null>}} [options]
     */
    constructor(theme?: any, { name, atlases }?: {
        name?: string;
        atlases?: Record<string, TextureAtlas | null> | Map<string, TextureAtlas | null>;
    });
    theme: any;
    name: any;
    /** Problems found by `Validate` (and `Check`, once atlases are loaded). */
    problems: SkinProblem[];
    /** @type {Map<string, TextureAtlas|null>} */
    atlases: Map<string, TextureAtlas | null>;
    /** Bumped when atlases change, so cached styles are re-resolved. */
    version: number;
    /** @type {Map<string, ResolvedStyle|null>} */ cache: Map<string, ResolvedStyle | null>;
    /** @type {Record<string, string>} */
    stateFallbacks: Record<string, string>;
    styleFallbacks: any;
    /**
     * Coverage curves of `fillMode: "area"` meters, by `styleId|state|direction`, computed
     * once from the atlas pixels when atlases are set (`PrepareMeters`), never while drawing.
     * @type {Map<string, Float32Array|null>}
     */
    coverage: Map<string, Float32Array | null>;
    /** Why a curve of `coverage` is missing, by the same key (see `ImageReadProblem`). @type {Map<string, string>} */
    coverageProblems: Map<string, string>;
    /** True once this skin warned that area meters draw linearly (see `WarnCoverage`). */
    coverageWarned: boolean;
    /** Theme-wide image smoothing (unset: leave the canvas's setting, off on pixel-art screens). */
    smoothing: any;
    /** Style entries by id (`skins`, or `styles`). @returns {Record<string, any>} */
    get styles(): Record<string, any>;
    /** Palette colours (`palette`, or `colors`). @returns {Record<string, any>} */
    get palette(): Record<string, any>;
    /** Atlas id used by sprite references without an `atlas:` prefix. */
    get defaultAtlas(): any;
    /** Sets (or clears) an atlas by id. @param {string} id @param {TextureAtlas|null} atlas */
    SetAtlas(id: string, atlas: TextureAtlas | null): this;
    /** Ids of the styles whose fill mode is `area` (in the entry or one of its states). @returns {string[]} */
    AreaMeterIds(): string[];
    /**
     * Precomputes the coverage curve of every `fillMode: "area"` meter style (each defined state,
     * its own direction) from its fill and frame alpha: one pixel readback per layer, here and
     * never while drawing. Called by `SetAtlas` and `UISkins.Load`; call it again after a lazily
     * loaded atlas image becomes ready. Without pixel readback (headless) it warns once and the
     * meters draw linearly. Returns the number of curves ready.
     * @param {{read?: typeof MeterCoverage}} [options] - `read`: the curve builder (tests).
     */
    PrepareMeters({ read }?: {
        read?: typeof MeterCoverage;
    }): number;
    /** The precomputed coverage curve of a resolved area style in a direction, or null. @param {ResolvedStyle} style @param {string} direction */
    CoverageOf(style: ResolvedStyle, direction: string): Float32Array<ArrayBufferLike>;
    /**
     * The curve of an area style for drawing. A curve missing because its atlas image was still
     * loading when the atlas was set is computed once, here, when the image is ready (one readback,
     * not every frame). Null (draw linearly) otherwise; the reason is warned once (`WarnCoverage`).
     * @param {ResolvedStyle} style @param {string} direction
     */
    AreaCoverage(style: ResolvedStyle, direction: string): Float32Array<ArrayBufferLike>;
    /**
     * Warns that this theme's area meters draw linearly, and why; once per theme name and reason
     * for the page (an editor that rebuilds the skin on every edit does not repeat it).
     * @param {string} [reason] - `ImageReadProblem` reason, or "empty" (the fill has no visible pixels).
     * @param {string} [styleId]
     */
    WarnCoverage(reason?: string, styleId?: string): void;
    /** Drops cached styles (after editing the theme or atlases). */
    Invalidate(): void;
    /** True when the skin has a style entry with this id (no fallback). @param {string} id */
    Has(id: string): boolean;
    /**
     * A sprite reference ("atlas:region", or "region" in the default atlas) resolved to its
     * image and region, or null when the atlas, region or image is missing or not loaded yet.
     * @param {string|null|undefined} reference @returns {SkinSprite|null}
     */
    Sprite(reference: string | null | undefined): SkinSprite | null;
    /**
     * A colour: a palette name ("gold", or a dotted path "resource.hp"), a CSS string or a 0..1
     * array, as CSS; `fallback` when unset.
     * @param {any} value @param {string|null} [fallback=null] @returns {string|null}
     */
    Color(value: any, fallback?: string | null): string | null;
    /** A font family list for a theme font id, or the value as a CSS family. @param {any} font */
    FontFamily(font: any): string;
    /**
     * A text style by id (`text`/`textStyles` of the theme) or inline object, with fonts and
     * colours resolved, merged over `overrides`' unset keys… i.e. explicit `overrides` win.
     * Null when the id is unknown.
     * @param {string|Record<string, any>|null|undefined} style @param {TextStyle} [overrides]
     * @returns {TextStyle|null}
     */
    TextStyle(style: string | Record<string, any> | null | undefined, overrides?: TextStyle): TextStyle | null;
    /**
     * The state chain of `state`: itself, its fallbacks, and `normal` last (cycles cut).
     * @param {string} state @returns {string[]}
     */
    StateChain(state: string): string[];
    /**
     * Style ids tried for `id`: itself, its `fallbacks.styles` entries, the `extends` chain of
     * each, and finally the component default `<component>.default` ("button.danger" →
     * "button.default"). Cycles are cut.
     * @param {string} id @returns {string[]}
     */
    StyleChain(id: string): string[];
    /**
     * The style `id` resolved for `state` (a state name or flags, see `UIState`), following the
     * state and component fallback chains; null when nothing in the skin can draw it (the
     * caller then draws without the skin). Results are cached until atlases change.
     * @param {string} id @param {string|Record<string, any>} [state="normal"] @returns {ResolvedStyle|null}
     */
    Style(id: string, state?: string | Record<string, any>): ResolvedStyle | null;
    /** @param {string} id @param {string} styleId @param {any} entry @param {string} state @returns {ResolvedStyle|null} */
    ResolveEntry(id: string, styleId: string, entry: any, state: string): ResolvedStyle | null;
    /**
     * The merged entry of one state (`base` states merged under it), or null when the style does not define it.
     * @param {Record<string, any>} base @param {Record<string, any>} states @param {string} state @param {number} depth
     * @returns {Record<string, any>|null}
     */
    StateSpec(base: Record<string, any>, states: Record<string, any>, state: string, depth: number): Record<string, any> | null;
    /**
     * A resolved style from a merged entry, or null when it can draw nothing now.
     * @param {string} id @param {string} styleId @param {string} state @param {string} resolvedState @param {Record<string, any>} spec
     * @returns {ResolvedStyle|null}
     */
    Build(id: string, styleId: string, state: string, resolvedState: string, spec: Record<string, any>): ResolvedStyle | null;
    /** Meter layers of a style (`layers: {track, fill, mask, frame}` or the same keys at top level). @param {Record<string, any>} spec */
    Layers(spec: Record<string, any>): {
        track: {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            color?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            color: string;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            border: any;
            scale: any;
            fill: any;
            color?: undefined;
            radius?: undefined;
        } | {
            color: string;
            radius: any;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
        };
        fill: {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            color?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            color: string;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            border: any;
            scale: any;
            fill: any;
            color?: undefined;
            radius?: undefined;
        } | {
            color: string;
            radius: any;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
        };
        frame: {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            color?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            color: string;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            border: any;
            scale: any;
            fill: any;
            color?: undefined;
            radius?: undefined;
        } | {
            color: string;
            radius: any;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
        };
        mask: {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            color?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            color: string;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
            radius?: undefined;
        } | {
            image: any;
            region: import("./UIDraw.js").UIRegion;
            border: any;
            scale: any;
            fill: any;
            color?: undefined;
            radius?: undefined;
        } | {
            color: string;
            radius: any;
            image?: undefined;
            region?: undefined;
            border?: undefined;
            scale?: undefined;
            fill?: undefined;
        };
    };
    /** `rect` inset by a style's content insets (scaled). @param {ResolvedStyle} style @param {UIRect} rect @returns {UIRect} */
    ContentRect(style: ResolvedStyle, rect: UIRect): UIRect;
    /**
     * Draws a resolved style's box: its sprite (nine-sliced with its border) or its colours, then
     * its overlay. Returns true when something was drawn.
     * @param {CanvasRenderingContext2D} ctx @param {ResolvedStyle} style @param {UIRect} rect @param {{smoothing?: boolean}} [options]
     */
    DrawBox(ctx: CanvasRenderingContext2D, style: ResolvedStyle, rect: UIRect, options?: {
        smoothing?: boolean;
    }): boolean;
    /** @param {CanvasRenderingContext2D} ctx @param {SkinSprite} sprite @param {ResolvedStyle} style @param {UIRect} rect @param {boolean|undefined} smoothing */
    DrawSpriteBox(ctx: CanvasRenderingContext2D, sprite: SkinSprite, style: ResolvedStyle, rect: UIRect, smoothing: boolean | undefined): boolean;
    /**
     * Draws a panel style. Returns false (nothing drawn) when the skin cannot draw it.
     * @param {CanvasRenderingContext2D} ctx @param {string} id @param {UIRect} rect
     * @param {string|Record<string, any>} [state] @param {{smoothing?: boolean}} [options]
     */
    DrawPanel(ctx: CanvasRenderingContext2D, id: string, rect: UIRect, state?: string | Record<string, any>, options?: {
        smoothing?: boolean;
    }): boolean;
    /**
     * Draws a button style in a state, and its label (the style's `text` style, inside its
     * content insets) when given. Returns false when the skin cannot draw it.
     * @param {CanvasRenderingContext2D} ctx @param {string} id @param {UIRect} rect
     * @param {string|Record<string, any>} [state] @param {string} [label] @param {{smoothing?: boolean, text?: TextStyle}} [options]
     */
    DrawButton(ctx: CanvasRenderingContext2D, id: string, rect: UIRect, state?: string | Record<string, any>, label?: string, options?: {
        smoothing?: boolean;
        text?: TextStyle;
    }): boolean;
    /**
     * Draws a meter style (bar, gauge or orb) at `fraction` (0..1). `options.direction` /
     * `text` override the style's. Returns the meter geometry, or null when the skin cannot draw
     * it.
     * @param {CanvasRenderingContext2D} ctx @param {string} id @param {UIRect} rect @param {number} fraction
     * @param {{direction?: "right"|"left"|"up"|"down", text?: string, state?: string|Record<string, any>, smoothing?: boolean, effects?: any[]}} [options]
     */
    DrawMeter(ctx: CanvasRenderingContext2D, id: string, rect: UIRect, fraction: number, options?: {
        direction?: "right" | "left" | "up" | "down";
        text?: string;
        state?: string | Record<string, any>;
        smoothing?: boolean;
        effects?: any[];
    }): import("./UIDraw.js").MeterInfo;
    /**
     * Draws text with a theme text style (see `UIDraw.DrawText` for point and box targets);
     * `overrides` win over the style. Returns false (nothing drawn) for an unknown style.
     * @param {CanvasRenderingContext2D} ctx @param {string} text @param {{x: number, y: number, width?: number, height?: number}} target
     * @param {string|Record<string, any>} style @param {TextStyle} [overrides]
     */
    DrawText(ctx: CanvasRenderingContext2D, text: string, target: {
        x: number;
        y: number;
        width?: number;
        height?: number;
    }, style: string | Record<string, any>, overrides?: TextStyle): boolean;
    /**
     * The sprite reference of an icon id (`icons` of the theme: flat ids or nested groups,
     * "skills.fireball"), else `fallback`, else the theme's `icons.fallback`; null when none.
     * @param {string} id @param {string|null} [fallback] @returns {string|null}
     */
    Icon(id: string, fallback?: string | null): string | null;
    /**
     * Draws a sprite (reference or icon id) stretched into `rect`. Returns false when missing.
     * @param {CanvasRenderingContext2D} ctx @param {string} reference @param {UIRect} rect @param {{smoothing?: boolean}} [options]
     */
    DrawSprite(ctx: CanvasRenderingContext2D, reference: string, rect: UIRect, options?: {
        smoothing?: boolean;
    }): boolean;
    /**
     * Checks every sprite reference of the theme against the loaded atlases (missing atlas or
     * region); the problems are added to `problems` and returned.
     * @returns {SkinProblem[]}
     */
    Check(): SkinProblem[];
    /**
     * Loads the theme's font files (`fonts.<id>.src` / `files`, relative to `base`) with the
     * FontFace API when the browser has it; failures are warnings (the fallback families draw
     * meanwhile).
     * @param {string} base
     */
    LoadFonts(base: string): Promise<void>;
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
    static SERVICE: string;
    /**
     * The registry of a game context (created on first use unless `create` is false).
     * @param {{services?: Map<string, any>}|null|undefined} context @param {boolean} [create=true] @returns {UISkins|null}
     */
    static For(context: {
        services?: Map<string, any>;
    } | null | undefined, create?: boolean): UISkins | null;
    /** @type {Map<string, UISkin>} */ skins: Map<string, UISkin>;
    /** @type {string|null} */ defaultName: string | null;
    /** Registers a skin (a `UISkin` or theme JSON) by name. @param {string} name @param {UISkin|any} skin */
    Register(name: string, skin: UISkin | any): UISkin;
    /** A skin by name, or the default skin (null when none). @param {string|null} [name] @returns {UISkin|null} */
    Get(name?: string | null): UISkin | null;
    /** Makes a registered skin the default. @param {string} name */
    Use(name: string): UISkin;
    /** @param {string} name */
    Remove(name: string): void;
    Names(): string[];
    /**
     * Loads a theme JSON and its atlases (paths relative to the theme; atlas images relative to
     * their JSON) and registers the skin. Atlases load as optional assets through `assets`
     * (an `AssetManager`, or a private one): a missing atlas leaves the skin drawing its
     * fallbacks. Problems are reported in `skin.problems`, never thrown (only an unreadable
     * theme file rejects).
     * @param {string} url @param {{name?: string, assets?: any, fetch?: typeof fetch}} [options]
     * @returns {Promise<UISkin>}
     */
    Load(url: string, { name, assets, fetch: fetcher }?: {
        name?: string;
        assets?: any;
        fetch?: typeof fetch;
    }): Promise<UISkin>;
}
export type UIRect = import("./UIDraw.js").UIRect;
export type UIInsets = import("./UIDraw.js").UIInsets;
export type UIRegion = import("./UIDraw.js").UIRegion;
export type TextStyle = import("./UIDraw.js").TextStyle;
export type MeterLayer = import("./UIDraw.js").MeterLayer;
export type SkinProblem = {
    path: string;
    message: string;
    severity: "error" | "warning";
};
export type SkinSprite = {
    image: any;
    region: UIRegion | null;
    atlas: string;
    name: string;
};
/**
 * A style resolved for one state: what to draw (sprite or vector colours), how (nine-slice,
 * smoothing), and its text. `resolvedState` is the state that actually provided it (after the
 * fallback chain) and `styleId` the style entry that did (after component fallbacks).
 */
export type ResolvedStyle = {
    id: string;
    state: string;
    resolvedState: string;
    styleId: string;
    sprite: SkinSprite | null;
    overlay: SkinSprite | null;
    /**
     * - Nine-slice border override (else the region's own).
     */
    slice: UIInsets | null;
    /**
     * - Content insets (where text/icons go), in source units × scale.
     */
    content: UIInsets;
    scale: number;
    fill: "stretch" | "tile";
    edges: "stretch" | "tile";
    center: boolean;
    smoothing: boolean | undefined;
    background: string | null;
    borderColor: string | null;
    radius: number;
    text: TextStyle | null;
    layers: {
        track?: MeterLayer;
        fill?: MeterLayer;
        mask?: MeterLayer | string;
        frame?: MeterLayer;
    } | null;
    fillBounds: any;
    direction: string | undefined;
    inset: any;
    mask: any;
    /**
     * - `area`: area-proportional fill (coverage curve, see `PrepareMeters`).
     */
    fillMode: "linear" | "area";
    /**
     * - The merged style entry (game-specific keys stay available).
     */
    raw: Record<string, any>;
};
import { TextureAtlas } from "./TextureAtlas.js";
import { MeterCoverage } from "./MeterCoverage.js";
