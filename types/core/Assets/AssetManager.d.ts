/**
 * Dependency-free asset registry, eager preloader and lazy loader.
 *
 * Manifests may set `{ "lazy": true }` on any asset entry. Lazy assets are
 * registered during bootstrap but only fetched after `LoadAsset(name)` or one
 * of the async getters is called.
 *
 * Assets are required by default: one that fails to load rejects `LoadAsset`/`LoadAll`, as
 * always. `{ "optional": true }` makes a failure a warning instead: the asset resolves to its
 * `fallback` (the name of another asset of the same type) or null, the game keeps loading, and
 * `IsMissing(name, type)` tells it apart. UI skins use this so a missing sprite draws the
 * built-in look instead of stopping the game.
 *
 * Texture atlases (`QueueAtlas`, manifest group `atlases`) load a JSON file of named regions
 * and its image into a `TextureAtlas` (`GetAtlas(name)`).
 *
 * Dense data (`QueueData`, manifest group `data`: terrain heights, scatter instances) loads the
 * file's exact bytes: a `.png` decodes to its samples (`{ width, height, channels, bitDepth, data }`,
 * 16-bit channels keep all 65,536 levels; see `PngDecoder`), any other file is an `ArrayBuffer`
 * (`GetData(name)`; the format, such as Float32 little-endian with a stride, is the reader's).
 */
export class AssetManager {
    /** True for a `.hdr` (Radiance RGBE) path: such `images` decode to linear float data, not an Image. */
    static IsRadiancePath(path: any): boolean;
    /** Decode a published scene using the same authored JSON contract as manifest assets.
     * @param {Response} response
     * @param {string} label */
    static ReadSceneBinary(response: Response, label: string): Promise<any>;
    constructor({ shared, audio }?: {
        shared?: boolean;
        audio?: any;
    });
    images: {};
    audioQueue: any[];
    audios: {};
    shaders: {};
    models: {};
    jsons: {};
    /** @type {Record<string, TextureAtlas|null>} */
    atlases: Record<string, TextureAtlas | null>;
    /** Dense data: an `ArrayBuffer`, or a decoded PNG's samples. @type {Record<string, ArrayBuffer|{ width: number, height: number, channels: number, bitDepth: number, data: Uint8Array|Uint16Array }|null>} */
    data: Record<string, ArrayBuffer | {
        width: number;
        height: number;
        channels: number;
        bitDepth: number;
        data: Uint8Array | Uint16Array;
    } | null>;
    /** Optional assets that failed to load: "type:name" → error message. @type {Map<string, string>} */
    missing: Map<string, string>;
    promises: any[];
    registry: Map<any, any>;
    loading: Map<any, any>;
    loaders: Map<any, any>;
    values: Map<any, any>;
    shared: boolean;
    audio: any;
    disposed: boolean;
    /** Opt-in load session (`UseLoadSession`): reads, decodes and events go through it. @type {import("./LoadSession.js").LoadSession|null} */
    loadSession: import("./LoadSession.js").LoadSession | null;
    /** "type:name" of optional assets resolving their fallback (a fallback cycle ends with null). */
    resolvingFallbacks: Set<any>;
    /**
     * Opt-in: loads started from now on read, decode and report through `session` (a `LoadSession`):
     * priorities (an entry's `priority`: "critical" | "next" | "background"), concurrency limits,
     * cancellation and progress events. A cancelled session's late results are not stored. Without
     * a session (the default) every load fetches exactly as before. Returns the previous session.
     * @param {import("./LoadSession.js").LoadSession|null} session
     */
    UseLoadSession(session: import("./LoadSession.js").LoadSession | null): import("./LoadSession.js").LoadSession;
    /** Install an optional asset type without coupling the core to its implementation. */
    RegisterLoader(type: any, loader: any): () => void;
    GetAudioService(): any;
    Dispose(): void;
    RegisterAsset(type: any, name: any, path: any, options?: {}): void;
    RegisterImage(name: any, path: any, options?: {}): void;
    RegisterAudio(name: any, path: any, options?: {}): void;
    RegisterShader(name: any, path: any, options?: {}): void;
    RegisterModel(name: any, path: any, options?: {}): void;
    RegisterJson(name: any, path: any, options?: {}): void;
    /** Registers a lazy texture atlas (see `QueueAtlas`). */
    RegisterAtlas(name: any, path: any, options?: {}): void;
    /** Registers lazy dense data (see `QueueData`). */
    RegisterData(name: any, path: any, options?: {}): void;
    QueueAudio(name: any, path: any, options?: {}): any;
    GetAudio(name: any): any;
    LoadAudioQueue(): Promise<void>;
    TrackPromise(promise: any): any;
    QueueImage(name: any, src: any, options?: {}): any;
    LoadImage(name: any, src: any): Promise<any>;
    /**
     * Loads a `.hdr` image as `{ width, height, data }` (linear RGBA floats, e.g. an IBL panorama)
     * through the "image/hdr" loader module3D() registers.
     */
    LoadRadianceImage(name: any, path: any): Promise<any>;
    QueueShader(name: any, url: any, options?: {}): any;
    LoadShader(name: any, url: any): Promise<string>;
    QueueModel(name: any, url: any, options?: {}): any;
    LoadModel(url: any): Promise<any>;
    QueueJson(name: any, url: any, options?: {}): any;
    LoadJson(name: any, url: any): Promise<any>;
    /** Queues dense data (manifest group `data`): a `.bin`-like file's bytes, or a `.png`'s samples. */
    QueueData(name: any, path: any, options?: {}): any;
    /** Fetches dense data: the bytes as an `ArrayBuffer`, decoded to samples when the file is a PNG. */
    LoadData(name: any, url: any): Promise<ArrayBuffer | {
        width: number;
        height: number;
        channels: number;
        bitDepth: 8 | 16;
        data: Uint8Array | Uint16Array;
    }>;
    LoadAsset(name: any, type?: any): any;
    /**
     * A failed load: required assets reject as before; optional ones warn once and resolve to
     * their `fallback` asset (same type) or null.
     */
    ResolveMissing(entry: any, error: any): any;
    /** True when an optional asset failed to load (it resolved to its fallback or null). */
    IsMissing(name: any, type?: any): boolean;
    /** The typed store of an asset type (`images`, `jsons`…), or null for custom types. */
    Store(type: any): any;
    LoadAssets(names: any, type?: any): Promise<any[]>;
    LoadType(type: any, { includeLazy }?: {
        includeLazy?: boolean;
    }): Promise<any[]>;
    LoadRegisteredAsset(entry: any): Promise<any>;
    /**
     * A built-in asset type loaded through a load session: the read (and decode) take its slots and
     * report its events; the value is stored only while the session is still live.
     */
    LoadThroughSession(entry: any, session: any): Promise<any>;
    GetLoadedAsset(type: any, name: any): any;
    HasLoadedAsset(type: any, name: any): boolean;
    TouchLazyAsset(name: any, type: any): void;
    IsLazyPending(name: any, type: any): boolean;
    FindAssetEntry(name: any, type?: any): any;
    AssetKey(type: any, name: any): string;
    /**
     * Load counts for progress displays (the loading screen): the eager assets plus the lazy ones
     * already asked for; `loaded` counts loaded ones and optional ones that resolved missing.
     * @returns {{ loaded: number, total: number, loading: number }}
     */
    Progress(): {
        loaded: number;
        total: number;
        loading: number;
    };
    LoadAll({ includeLazy }?: {
        includeLazy?: boolean;
    }): Promise<void>;
    GetImage(name: any): any;
    HasImage(name: any): boolean;
    /**
     * An image for drawing this frame: the loaded image, or null while a lazy one loads (the
     * load starts on the first request) or when it is unknown or missing. Never warns, so a UI
     * renderer can call it every frame.
     * @param {string} name
     */
    RequestImage(name: string): any;
    /**
     * Queues a texture atlas: `path` is its JSON (regions); the image is `options.image` (a path,
     * or a list tried in order, e.g. `["ui.webp", "ui.png"]`), else the JSON's `image` /
     * `meta.image`, relative to the JSON. `GetAtlas(name)` returns the `TextureAtlas`.
     */
    QueueAtlas(name: any, path: any, options?: {}): any;
    LoadAtlas(name: any, url: any, options?: {}): Promise<TextureAtlas>;
    /** Loads an image element without storing it under a name. @param {string} src */
    LoadImageElement(src: string): Promise<any>;
    /** A loaded texture atlas (starts a lazy one), or null. @param {string} name */
    GetAtlas(name: string): TextureAtlas;
    GetAtlasAsync(name: any): Promise<TextureAtlas>;
    GetModel(name: any): any;
    GetShader(name: any): any;
    GetJson(name: any): any;
    /** Loaded dense data (starts a lazy one), or null while it loads or when unknown. @param {string} name */
    GetData(name: string): ArrayBuffer | {
        width: number;
        height: number;
        channels: number;
        bitDepth: number;
        data: Uint8Array | Uint16Array;
    };
    GetDataAsync(name: any): Promise<ArrayBuffer | {
        width: number;
        height: number;
        channels: number;
        bitDepth: number;
        data: Uint8Array | Uint16Array;
    }>;
    GetImageAsync(name: any): Promise<any>;
    GetAudioAsync(name: any): Promise<any>;
    GetShaderAsync(name: any): Promise<any>;
    GetModelAsync(name: any): Promise<any>;
    GetJsonAsync(name: any): Promise<any>;
}
import { TextureAtlas } from "../UI/TextureAtlas.js";
