const QUEUES = Object.freeze({
    images: "QueueImage", audios: "QueueAudio", shaders: "QueueShader",
    models: "QueueModel", jsons: "QueueJson", atlases: "QueueAtlas", data: "QueueData",
});

/**
 * Queues images, audio, shaders, models, JSON, texture atlases and dense data declared by game
 * resource manifests. `data` entries are binary sidecars (`.bin`: an `ArrayBuffer`) or PNGs read
 * sample for sample (16-bit heights keep 65,536 levels): see `AssetManager.QueueData`. Any entry
 * may be `"optional": true` (a missing file warns instead of failing the load, see
 * `AssetManager`); `atlases` entries name the atlas JSON as `path` and may give its
 * `image` (a path or a list tried in order, relative to the JSON).
 */
export class ResourceManifestLoader {
    /** The groups actually queued by the engine, in loading order. */
    static get Groups() { return GROUPS; }

    /**
     * Check the declared minimum before constructing views. A GLB chunk may
     * contain alignment padding beyond the declared length.
     * @param {{uri?:string,byteLength?:number}} buffer
     * @param {number} index
     * @param {number} actualBytes
     */
    static CheckModelBuffer(buffer, index, actualBytes) {
        const expected = buffer?.byteLength;
        if (expected === undefined) return;
        const label = "glTF buffers[" + index + "]" + (buffer.uri && !/^data:/i.test(buffer.uri) ? " " + buffer.uri : "");
        if (!Number.isSafeInteger(expected) || expected < 0) throw new Error(label + ": invalid byteLength");
        if (actualBytes < expected) throw new Error(label + ": expected at least " + expected + " bytes, got " + actualBytes);
    }

    /**
     * Validate ranges before reading a texture or constructing a typed array.
     * The declared buffer size excludes GLB padding. Legacy in-memory models
     * without sizes use the supplied lengths when available.
     * @param {object} model
     * @param {number[]} [lengths]
     */
    static CheckModelViews(model, lengths) {
        for (const [index,view] of (model.bufferViews ?? []).entries()) {
            const {buffer,byteOffset=0,byteLength} = view;
            const label = "glTF bufferViews[" + index + "]";
            if (!Number.isSafeInteger(buffer) || buffer < 0 ||
                (lengths && buffer >= lengths.length) || (!lengths && buffer >= (model.buffers?.length ?? 0))) {
                throw new Error(label + ": invalid buffer " + buffer);
            }
            const limit = model.buffers?.[buffer]?.byteLength ?? lengths?.[buffer];
            if (!Number.isSafeInteger(byteOffset) || byteOffset < 0 ||
                (byteLength !== undefined && (!Number.isSafeInteger(byteLength) || byteLength < 0)) ||
                (limit !== undefined && byteOffset > limit - (byteLength ?? 0))) {
                throw new Error(label + ": invalid range in buffers[" + buffer + "] (offset " +
                    byteOffset + ", length " + byteLength + ", capacity " + limit + ")");
            }
        }
    }

    /**
     * File references in a glTF document, relative to the model. Embedded data and
     * buffer views need no file. Consumers choose their own filesystem or URL resolver.
     * @param {object} model
     * @returns {{section:string,index:number,uri:string}[]}
     */
    static ModelFiles(model) {
        const files = [];
        for (const section of ["buffers", "images"]) {
            const items = model[section] ?? [];
            if (!Array.isArray(items)) throw new TypeError(`glTF ${section} must be an array.`);
            items.forEach((item, index) => {
                const uri = item?.uri;
                if (typeof uri === "string" && uri && !/^data:/i.test(uri)) files.push({ section, index, uri });
            });
        }
        return files;
    }

    /**
     * Queues and resolves one or more resource manifests through an `AssetManager`.
     * @param {string|string[]} paths - Resource manifest JSON paths.
     * @param {AssetManager} assets - Destination asset store.
     * @returns {Promise<Object|Object[]>} Loaded manifest data.
     */
    static async Load(paths, assets) {
        const manifestPaths = Array.isArray(paths) ? paths : [paths];
        const manifests = [];

        for (const path of manifestPaths) {
            manifests.push(await this.Queue(path, assets));
        }

        await assets.LoadAll();
        return manifests.length === 1 ? manifests[0] : manifests;
    }

    static async Queue(path, assets) {
        let manifest, finalUrl;
        const session = assets.loadSession ?? null;
        if (session) {
            // Opt-in (AssetManager.UseLoadSession): the manifest is critical work of the session.
            try {
                ({ data: manifest, url: finalUrl } = await session.Read(path, { as: "json", priority: "critical", assetId: path, withUrl: true }));
            } catch (error) {
                if (error?.code === "aborted") throw error;
                throw new Error(`Manifest not found: ${path}`, { cause: error });
            }
        } else {
            const response = await fetch(path);
            if (!response.ok) {
                throw new Error(`Manifest not found: ${path}`);
            }
            manifest = await response.json();
            finalUrl = response.url;
        }
        this.Validate(manifest);
        // Resource paths belong to their manifest, never to the hosting HTML page.
        // response.url also preserves redirects and deployment under a URL prefix.
        const base = finalUrl || new URL(path, globalThis.location?.href ?? "http://localhost/").href;
        for (const group of GROUPS) {
            const queue = QUEUES[group];
            // Older or custom asset managers without atlas support simply skip the group.
            if (typeof assets[queue] !== "function") continue;
            for (const asset of manifest[group] ?? []) {
                assets[queue](asset.name, new URL(asset.path, base).href, asset);
            }
        }

        return manifest;
    }

    /** Validate the shared resource-manifest contract before starting any asset loads. */
    static Validate(manifest) {
        if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
            throw new TypeError("Resource manifest must be an object.");
        }
        if (manifest.schemaVersion !== undefined && manifest.schemaVersion !== 1) {
            throw new Error(`Unsupported resource schema version: ${manifest.schemaVersion}`);
        }
        for (const group of GROUPS) {
            if (manifest[group] === undefined) continue;
            if (!Array.isArray(manifest[group])) throw new TypeError(`Resource '${group}' must be an array.`);
            const names = new Set();
            for (const asset of manifest[group]) {
                if (!asset || typeof asset.name !== "string" || !asset.name.trim()
                    || typeof asset.path !== "string" || !asset.path.trim()) {
                    throw new TypeError(`Each '${group}' resource requires a name and path.`);
                }
                if (names.has(asset.name)) throw new Error(`Duplicate '${group}' resource '${asset.name}'.`);
                names.add(asset.name);
            }
        }
        return manifest;
    }
}

const GROUPS = Object.freeze(Object.keys(QUEUES));
