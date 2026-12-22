import { Logger } from "../Logger.js";
import { AudioManager } from "../Audio/AudioManager.js";
import { TextureAtlas } from "../UI/TextureAtlas.js";
import { PngDecoder } from "./PngDecoder.js";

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
    constructor({ shared = true, audio = null } = {}) {
        if (shared && AssetManager.instance) {
            return AssetManager.instance;
        }

        this.images = {};
        this.audioQueue = [];
        this.audios = {};
        this.shaders = {};
        this.models = {};
        this.jsons = {};
        /** @type {Record<string, TextureAtlas|null>} */
        this.atlases = {};
        /** Dense data: an `ArrayBuffer`, or a decoded PNG's samples. @type {Record<string, ArrayBuffer|{ width: number, height: number, channels: number, bitDepth: number, data: Uint8Array|Uint16Array }|null>} */
        this.data = {};
        /** Optional assets that failed to load: "type:name" → error message. @type {Map<string, string>} */
        this.missing = new Map();
        this.promises = [];
        this.registry = new Map();
        this.loading = new Map();
        this.loaders = new Map();
        this.values = new Map();
        this.shared = shared;
        this.audio = audio;
        this.disposed = false;
        /** Opt-in load session (`UseLoadSession`): reads, decodes and events go through it. @type {import("./LoadSession.js").LoadSession|null} */
        this.loadSession = null;
        /** "type:name" of optional assets resolving their fallback (a fallback cycle ends with null). */
        this.resolvingFallbacks = new Set();

        if (shared) AssetManager.instance = this;
    }

    /**
     * Opt-in: loads started from now on read, decode and report through `session` (a `LoadSession`):
     * priorities (an entry's `priority`: "critical" | "next" | "background"), concurrency limits,
     * cancellation and progress events. A cancelled session's late results are not stored. Without
     * a session (the default) every load fetches exactly as before. Returns the previous session.
     * @param {import("./LoadSession.js").LoadSession|null} session
     */
    UseLoadSession(session) {
        const previous = this.loadSession;
        this.loadSession = session ?? null;
        return previous;
    }

    /** Install an optional asset type without coupling the core to its implementation. */
    RegisterLoader(type, loader) {
        if (!type || typeof loader !== "function") throw new TypeError("RegisterLoader requires a type and function.");
        if (this.loaders.has(type)) throw new Error(`Asset loader '${type}' is already registered.`);
        this.loaders.set(type, loader);
        return () => { if (this.loaders.get(type) === loader) this.loaders.delete(type); };
    }

    GetAudioService() {
        const audio = this.audio ?? (this.shared ? AudioManager.instance : null);
        if (!audio) throw new Error("Audio assets require audioModule().");
        audio.Initialize();
        if (!audio.isInitialized) throw new Error("Audio could not initialize Web Audio for decoding assets.");
        return audio;
    }

    Dispose() {
        if (this.disposed) return;
        this.disposed = true;
        // Late results of the session's loads are not published anywhere.
        this.loadSession?.Cancel("AssetManager disposed");
        this.loadSession = null;
        this.registry.clear();
        this.loaders.clear();
        this.values.clear();
        this.loading.clear();
        this.promises.length = 0;
        this.audioQueue.length = 0;
        this.images = {}; this.audios = {}; this.models = {}; this.shaders = {}; this.jsons = {}; this.atlases = {}; this.data = {};
        this.missing.clear();
        if (AssetManager.instance === this) AssetManager.instance = null;
    }

    RegisterAsset(type, name, path, options = {}) {
        if (this.disposed) throw new Error("Cannot register assets on a disposed manager.");
        if (!name || !path) {
            throw new Error("AssetManager: assets must have a name and path.");
        }

        this.registry.set(this.AssetKey(type, name), {
            type,
            name,
            path,
            lazy: Boolean(options.lazy),
            optional: options.optional === true || options.required === false,
            options,
        });
    }

    RegisterImage(name, path, options = {}) {
        this.RegisterAsset("image", name, path, { ...options, lazy: true });
    }

    RegisterAudio(name, path, options = {}) {
        this.RegisterAsset("audio", name, path, { ...options, lazy: true });
    }

    RegisterShader(name, path, options = {}) {
        this.RegisterAsset("shader", name, path, { ...options, lazy: true });
    }

    RegisterModel(name, path, options = {}) {
        this.RegisterAsset("model", name, path, { ...options, lazy: true });
    }

    RegisterJson(name, path, options = {}) {
        this.RegisterAsset("json", name, path, { ...options, lazy: true });
    }

    /** Registers a lazy texture atlas (see `QueueAtlas`). */
    RegisterAtlas(name, path, options = {}) {
        this.RegisterAsset("atlas", name, path, { ...options, lazy: true });
    }

    /** Registers lazy dense data (see `QueueData`). */
    RegisterData(name, path, options = {}) {
        this.RegisterAsset("data", name, path, { ...options, lazy: true });
    }

    QueueAudio(name, path, options = {}) {
        this.RegisterAsset("audio", name, path, options);
        if (options.lazy) return null;
        if (this.audios[name] || this.audioQueue.some(item => item.name === name)) return this.audios[name] ?? null;
        this.audioQueue.push({ name, path });
        return null;
    }

    GetAudio(name) {
        this.TouchLazyAsset(name, "audio");
        if (!this.audios[name] && !this.IsLazyPending(name, "audio")) {
            console.warn(`AssetManager: audio '${name}' not found.`);
        }
        return this.audios[name];
    }

    async LoadAudioQueue() {
        if (this.audioQueue.length === 0) return;

        this.GetAudioService();
        const queued = [...this.audioQueue];
        this.audioQueue = [];

        await Promise.all(queued.map(item => this.LoadAsset(item.name, "audio")));
    }

    TrackPromise(promise) {
        // Queue methods start immediately; LoadAll remains responsible for reporting failures.
        promise.catch(() => {});
        this.promises.push(promise);
        return promise;
    }

    QueueImage(name, src, options = {}) {
        this.RegisterAsset("image", name, src, options);
        if (options.lazy) return null;
        if (this.images[name]) return this.images[name];

        const promise = this.LoadAsset(name, "image");
        this.TrackPromise(promise);
        return promise;
    }

    LoadImage(name, src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                if (!this.disposed) this.images[name] = img;
                resolve(img);
            };
            img.onerror = () => reject(new Error(`AssetManager: failed to load image ${src}`));
            img.src = src;
        });
    }

    /** True for a `.hdr` (Radiance RGBE) path: such `images` decode to linear float data, not an Image. */
    static IsRadiancePath(path) {
        return String(path).split(/[?#]/, 1)[0].toLowerCase().endsWith(".hdr");
    }

    /**
     * Loads a `.hdr` image as `{ width, height, data }` (linear RGBA floats, e.g. an IBL panorama)
     * through the "image/hdr" loader module3D() registers.
     */
    async LoadRadianceImage(name, path) {
        const decode = this.loaders.get("image/hdr");
        if (!decode) throw new Error(`AssetManager: ${path}: .hdr images require module3D() or a registered 'image/hdr' loader.`);
        const image = await decode({ type: "image", name, path }, this);
        if (!this.disposed) this.images[name] = image;
        return image;
    }

    QueueShader(name, url, options = {}) {
        this.RegisterAsset("shader", name, url, options);
        if (options.lazy) return null;
        if (this.shaders[name]) return this.shaders[name];

        const promise = this.LoadAsset(name, "shader");
        this.TrackPromise(promise);
        return promise;
    }

    async LoadShader(name, url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`AssetManager: failed to load shader ${url}`);
        const sourceCode = await response.text();
        if (!this.disposed) this.shaders[name] = sourceCode;
        return sourceCode;
    }

    QueueModel(name, url, options = {}) {
        this.RegisterAsset("model", name, url, options);
        if (options.lazy) return null;
        if (this.models[name]) return this.models[name];

        const promise = this.LoadAsset(name, "model");
        this.TrackPromise(promise);
        return promise;
    }

    async LoadModel(url) {
        const loader = this.loaders.get("model");
        if (!loader) throw new Error("Model assets require module3D() or a registered 'model' loader.");
        return loader({ type: "model", path: url }, this);
    }

    QueueJson(name, url, options = {}) {
        this.RegisterAsset("json", name, url, options);
        if (options.lazy) return null;
        if (this.HasLoadedAsset("json", name)) return this.jsons[name];

        const promise = this.LoadAsset(name, "json");
        this.TrackPromise(promise);
        return promise;
    }

    /** Decode a published scene using the same authored JSON contract as manifest assets.
     * @param {Response} response
     * @param {string} label */
    static async ReadSceneBinary(response, label) {
        const { SceneBinary } = await import("../Scene/SceneBinary.js");
        const file = await SceneBinary.Open(await response.arrayBuffer(), { label });
        try { return await file.ReadJSON(); }
        finally { file.Close(); }
    }

    async LoadJson(name, url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`AssetManager: failed to load JSON ${url}`);
        const json = /\.gfscene\.bin(?:[?#]|$)/i.test(String(url))
            ? await AssetManager.ReadSceneBinary(response, String(url)) : await response.json();
        if (!this.disposed) this.jsons[name] = json;
        return json;
    }

    /** Queues dense data (manifest group `data`): a `.bin`-like file's bytes, or a `.png`'s samples. */
    QueueData(name, path, options = {}) {
        this.RegisterAsset("data", name, path, options);
        if (options.lazy) return null;
        if (this.HasLoadedAsset("data", name)) return this.data[name];

        const promise = this.LoadAsset(name, "data");
        this.TrackPromise(promise);
        return promise;
    }

    /** Fetches dense data: the bytes as an `ArrayBuffer`, decoded to samples when the file is a PNG. */
    async LoadData(name, url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`AssetManager: failed to load data ${url}`);
        const bytes = await response.arrayBuffer();
        const value = PngDecoder.IsPng(bytes) ? await PngDecoder.Decode(bytes) : bytes;
        if (!this.disposed) this.data[name] = value;
        return value;
    }

    async LoadAsset(name, type = null) {
        if (this.disposed) throw new Error("Cannot load assets on a disposed manager.");
        const entry = this.FindAssetEntry(name, type);
        if (!entry) {
            throw new Error(`AssetManager: asset '${type ? `${type}:` : ""}${name}' is not registered.`);
        }

        const key = this.AssetKey(entry.type, name);
        const loaded = this.GetLoadedAsset(entry.type, name);
        if (this.HasLoadedAsset(entry.type, name)) return loaded;
        if (this.loading.has(key)) return this.loading.get(key);

        const session = this.loadSession;
        const step = session?.Begin("ready", { assetId: key });
        if (session) session.Mark("discover", { assetId: key });
        const promise = this.LoadRegisteredAsset(entry)
            .catch(error => this.ResolveMissing(entry, error))
            .then(value => { step?.end(); return value; }, error => { step?.fail(error); throw error; })
            .finally(() => this.loading.delete(key));

        this.loading.set(key, promise);
        return promise;
    }

    /**
     * A failed load: required assets reject as before; optional ones warn once and resolve to
     * their `fallback` asset (same type) or null.
     */
    async ResolveMissing(entry, error) {
        // A cancelled load is not a missing file: it stays unloaded and a later load retries it.
        if (!entry.optional || this.disposed || error?.code === "aborted") throw error;
        const key = this.AssetKey(entry.type, entry.name);
        const message = error?.message ?? String(error);
        console.warn(`AssetManager: optional ${entry.type} '${entry.name}' is missing (${message}); using ${entry.options?.fallback ? `'${entry.options.fallback}'` : "nothing"}.`);
        let value = null;
        const fallback = entry.options?.fallback;
        // A fallback that leads back here (a → b → a) ends with null instead of waiting on itself.
        const cycle = this.resolvingFallbacks.has(this.AssetKey(entry.type, fallback));
        if (typeof fallback === "string" && fallback !== entry.name && !cycle && this.FindAssetEntry(fallback, entry.type)) {
            this.resolvingFallbacks.add(key);
            try { value = await this.LoadAsset(fallback, entry.type); } catch { value = null; }
            finally { this.resolvingFallbacks.delete(key); }
        }
        if (this.disposed) return value;
        this.missing.set(key, message);
        this.values.set(key, value);
        const store = this.Store(entry.type);
        if (store) store[entry.name] = value;
        return value;
    }

    /** True when an optional asset failed to load (it resolved to its fallback or null). */
    IsMissing(name, type = null) {
        const entry = this.FindAssetEntry(name, type);
        return Boolean(entry && this.missing.has(this.AssetKey(entry.type, name)));
    }

    /** The typed store of an asset type (`images`, `jsons`…), or null for custom types. */
    Store(type) {
        const stores = { image: this.images, audio: this.audios, shader: this.shaders, model: this.models, json: this.jsons, atlas: this.atlases, data: this.data };
        return stores[type] ?? null;
    }

    async LoadAssets(names, type = null) {
        return Promise.all(names.map(name => this.LoadAsset(name, type)));
    }

    async LoadType(type, { includeLazy = true } = {}) {
        const names = [...this.registry.values()]
            .filter(entry => entry.type === type && (includeLazy || !entry.lazy))
            .map(entry => entry.name);

        return this.LoadAssets(names, type);
    }

    async LoadRegisteredAsset(entry) {
        const loader = this.loaders.get(entry.type);
        const session = this.loadSession;
        const generation = session?.generation;
        if (loader) {
            const value = await loader(entry, this);
            if (session && (!session.live || session.generation !== generation)) return value;
            if (!this.disposed) {
                this.values.set(this.AssetKey(entry.type, entry.name), value);
                const store = this.Store(entry.type);
                if (store) store[entry.name] = value;
            }
            return value;
        }
        if (session && entry.type !== "atlas" && !(entry.type === "image" && AssetManager.IsRadiancePath(entry.path)) && entry.type !== "model") {
            return this.LoadThroughSession(entry, session);
        }
        if (entry.type === "atlas") {
            return this.LoadAtlas(entry.name, entry.path, entry.options);
        }
        if (entry.type === "image") {
            if (AssetManager.IsRadiancePath(entry.path)) return this.LoadRadianceImage(entry.name, entry.path);
            return this.LoadImage(entry.name, entry.path);
        }

        if (entry.type === "audio") {
            const audio = this.GetAudioService();
            const response = await fetch(entry.path);
            if (!response.ok) throw new Error(`AssetManager: failed to load audio ${entry.path}`);
            const arrayBuffer = await response.arrayBuffer();
            const audioBuffer = await audio.context.decodeAudioData(arrayBuffer);
            if (!this.disposed) this.audios[entry.name] = audioBuffer;
            return audioBuffer;
        }

        if (entry.type === "shader") {
            return this.LoadShader(entry.name, entry.path);
        }

        if (entry.type === "model") {
            const model = await this.LoadModel(entry.path);
            if (!this.disposed) this.models[entry.name] = model;
            return model;
        }

        if (entry.type === "json") {
            return this.LoadJson(entry.name, entry.path);
        }

        if (entry.type === "data") {
            return this.LoadData(entry.name, entry.path);
        }

        throw new Error(`AssetManager: unsupported asset type '${entry.type}'.`);
    }

    /**
     * A built-in asset type loaded through a load session: the read (and decode) take its slots and
     * report its events; the value is stored only while the session is still live.
     */
    async LoadThroughSession(entry, session) {
        const generation = session.generation;
        const key = this.AssetKey(entry.type, entry.name);
        const priority = entry.options?.priority ?? session.priority;
        const read = as => session.Read(entry.path, { as, priority, assetId: entry.path, parentId: key });
        let value;
        if (entry.type === "json") value = await read("json");
        else if (entry.type === "shader") value = await read("text");
        else if (entry.type === "data") {
            const bytes = await read("arrayBuffer");
            value = PngDecoder.IsPng(bytes) ? await session.Decode(() => PngDecoder.Decode(bytes), { priority, assetId: entry.path, parentId: key }) : bytes;
        } else if (entry.type === "audio") {
            const audio = this.GetAudioService();
            const bytes = await read("arrayBuffer");
            // decodeAudioData detaches its input: decode a copy, the read cache keeps the original.
            value = await session.Decode(() => audio.context.decodeAudioData(bytes.slice(0)), { priority, assetId: entry.path, parentId: key });
        } else if (entry.type === "image") {
            const bytes = await read("arrayBuffer");
            value = await session.Decode(async () => {
                const src = URL.createObjectURL(new Blob([bytes], { type: ImageMimeType(entry.path) }));
                const untrack = session.Track(() => URL.revokeObjectURL(src));
                try {
                    const image = await this.LoadImageElement(src);
                    await image.decode?.().catch(() => {});
                    return image;
                } catch {
                    throw new Error(`AssetManager: failed to load image ${entry.path}`);
                } finally {
                    untrack();
                    URL.revokeObjectURL(src);
                }
            }, { priority, assetId: entry.path, parentId: key });
        } else {
            throw new Error(`AssetManager: unsupported asset type '${entry.type}'.`);
        }
        session.Commit(() => {
            if (this.disposed) return;
            const store = this.Store(entry.type);
            if (store) store[entry.name] = value;
        }, generation);
        return value;
    }

    GetLoadedAsset(type, name) {
        if (this.values.has(this.AssetKey(type, name))) return this.values.get(this.AssetKey(type, name));
        if (type === "image") return this.images[name];
        if (type === "audio") return this.audios[name];
        if (type === "shader") return this.shaders[name];
        if (type === "model") return this.models[name];
        if (type === "json") return this.jsons[name];
        if (type === "atlas") return this.atlases[name];
        if (type === "data") return this.data[name];
        return null;
    }

    HasLoadedAsset(type, name) {
        if (this.values.has(this.AssetKey(type, name))) return true;
        const store = this.Store(type);
        return store != null && Object.hasOwn(store, name);
    }

    TouchLazyAsset(name, type) {
        const entry = this.FindAssetEntry(name, type);
        const key = entry ? this.AssetKey(entry.type, name) : null;
        if (!entry?.lazy || this.HasLoadedAsset(entry.type, name) || this.loading.has(key)) return;
        this.LoadAsset(name, type).catch(error => console.warn(error.message));
    }

    IsLazyPending(name, type) {
        const entry = this.FindAssetEntry(name, type);
        return Boolean(entry?.lazy && entry.type === type && !this.HasLoadedAsset(type, name));
    }

    FindAssetEntry(name, type = null) {
        if (type) return this.registry.get(this.AssetKey(type, name)) ?? null;

        const matches = [...this.registry.values()].filter(entry => entry.name === name);
        if (matches.length <= 1) return matches[0] ?? null;

        throw new Error(
            `AssetManager: asset '${name}' exists in multiple types. Use LoadAsset(name, type) or a typed async getter.`
        );
    }

    AssetKey(type, name) {
        return `${type}:${name}`;
    }

    /**
     * Load counts for progress displays (the loading screen): the eager assets plus the lazy ones
     * already asked for; `loaded` counts loaded ones and optional ones that resolved missing.
     * @returns {{ loaded: number, total: number, loading: number }}
     */
    Progress() {
        let loaded = 0, total = 0;
        for (const entry of this.registry.values()) {
            const key = this.AssetKey(entry.type, entry.name);
            const done = this.HasLoadedAsset(entry.type, entry.name) || this.missing.has(key);
            if (entry.lazy && !done && !this.loading.has(key)) continue;
            total++;
            if (done) loaded++;
        }
        return { loaded, total, loading: this.loading.size };
    }

    async LoadAll({ includeLazy = false } = {}) {
        const pending = this.promises.splice(0);
        for (const entry of this.registry.values()) {
            if (!entry.lazy || includeLazy) pending.push(this.LoadAsset(entry.name, entry.type));
        }
        this.audioQueue = [];
        await Promise.all(pending);

        Logger.log("info", "AssetManager: all eager assets loaded.");
    }

    GetImage(name) {
        this.TouchLazyAsset(name, "image");
        if (this.missing.has(this.AssetKey("image", name))) return this.images[name];
        if (!this.images[name] && !this.IsLazyPending(name, "image")) {
            console.warn(`AssetManager: image '${name}' not found.`);
        }
        return this.images[name];
    }

    HasImage(name) {
        return Boolean(this.images[name]);
    }

    /**
     * An image for drawing this frame: the loaded image, or null while a lazy one loads (the
     * load starts on the first request) or when it is unknown or missing. Never warns, so a UI
     * renderer can call it every frame.
     * @param {string} name
     */
    RequestImage(name) {
        if (!name) return null;
        if (this.registry.has(this.AssetKey("image", name))) this.TouchLazyAsset(name, "image");
        return this.images[name] ?? null;
    }

    /**
     * Queues a texture atlas: `path` is its JSON (regions); the image is `options.image` (a path,
     * or a list tried in order, e.g. `["ui.webp", "ui.png"]`), else the JSON's `image` /
     * `meta.image`, relative to the JSON. `GetAtlas(name)` returns the `TextureAtlas`.
     */
    QueueAtlas(name, path, options = {}) {
        this.RegisterAsset("atlas", name, path, options);
        if (options.lazy) return null;
        if (this.HasLoadedAsset("atlas", name)) return this.atlases[name];

        const promise = this.LoadAsset(name, "atlas");
        this.TrackPromise(promise);
        return promise;
    }

    async LoadAtlas(name, url, options = {}) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`AssetManager: failed to load atlas ${url}`);
        const json = await response.json();
        const base = response.url || url;
        const paths = TextureAtlas.ImageCandidates(json, options.image);
        if (!paths.length) throw new Error(`AssetManager: atlas ${url} names no image.`);
        let image = null, lastError = null;
        for (const path of paths) {
            const src = Resolve(path, base);
            try { image = await this.LoadImageElement(src); break; } catch (error) { lastError = error; }
        }
        if (!image) throw lastError ?? new Error(`AssetManager: failed to load atlas image for ${url}`);
        const atlas = TextureAtlas.FromJSON(json, image, { name, fallback: options.fallbackRegion ?? null });
        for (const problem of atlas.problems) console.warn(`AssetManager: atlas '${name}' ${problem.path}: ${problem.message}`);
        if (!this.disposed) this.atlases[name] = atlas;
        return atlas;
    }

    /** Loads an image element without storing it under a name. @param {string} src */
    LoadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error(`AssetManager: failed to load image ${src}`));
            img.src = src;
        });
    }

    /** A loaded texture atlas (starts a lazy one), or null. @param {string} name */
    GetAtlas(name) {
        this.TouchLazyAsset(name, "atlas");
        return this.atlases[name] ?? null;
    }

    async GetAtlasAsync(name) {
        await this.LoadAsset(name, "atlas");
        return this.atlases[name] ?? null;
    }

    GetModel(name) {
        this.TouchLazyAsset(name, "model");
        if (!this.models?.[name] && !this.IsLazyPending(name, "model")) {
            console.warn(`AssetManager: model '${name}' not found.`);
        }
        return this.models?.[name] ?? null;
    }

    GetShader(name) {
        this.TouchLazyAsset(name, "shader");
        if (!this.shaders[name] && !this.IsLazyPending(name, "shader")) {
            console.warn(`AssetManager: shader '${name}' not found.`);
        }
        return this.shaders[name];
    }

    GetJson(name) {
        this.TouchLazyAsset(name, "json");
        if (this.missing.has(this.AssetKey("json", name))) return this.jsons[name];
        if (!this.jsons[name] && !this.IsLazyPending(name, "json")) {
            console.warn(`AssetManager: JSON '${name}' not found.`);
        }
        return this.jsons[name];
    }

    /** Loaded dense data (starts a lazy one), or null while it loads or when unknown. @param {string} name */
    GetData(name) {
        this.TouchLazyAsset(name, "data");
        return this.data[name] ?? null;
    }

    async GetDataAsync(name) {
        await this.LoadAsset(name, "data");
        return this.data[name] ?? null;
    }

    async GetImageAsync(name) {
        await this.LoadAsset(name, "image");
        return this.images[name];
    }

    async GetAudioAsync(name) {
        await this.LoadAsset(name, "audio");
        return this.audios[name];
    }

    async GetShaderAsync(name) {
        await this.LoadAsset(name, "shader");
        return this.shaders[name];
    }

    async GetModelAsync(name) {
        await this.LoadAsset(name, "model");
        return this.models[name];
    }

    async GetJsonAsync(name) {
        await this.LoadAsset(name, "json");
        return this.jsons[name];
    }
}

/** The MIME type of an image path (by extension; PNG when unknown). */
function ImageMimeType(path) {
    const extension = String(path).split(/[?#]/, 1)[0].split(".").pop().toLowerCase();
    return { jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif" }[extension] ?? "image/png";
}

/** `path` relative to `base` (a URL or path); `path` itself when it cannot be resolved. */
function Resolve(path, base) {
    try { return new URL(path, new URL(base, globalThis.location?.href ?? "http://localhost/")).href; }
    catch { return path; }
}
