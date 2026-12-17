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
    static get Groups(): readonly string[];
    /**
     * Check the declared minimum before constructing views. A GLB chunk may
     * contain alignment padding beyond the declared length.
     * @param {{uri?:string,byteLength?:number}} buffer
     * @param {number} index
     * @param {number} actualBytes
     */
    static CheckModelBuffer(buffer: {
        uri?: string;
        byteLength?: number;
    }, index: number, actualBytes: number): void;
    /**
     * Validate ranges before reading a texture or constructing a typed array.
     * The declared buffer size excludes GLB padding. Legacy in-memory models
     * without sizes use the supplied lengths when available.
     * @param {object} model
     * @param {number[]} [lengths]
     */
    static CheckModelViews(model: object, lengths?: number[]): void;
    /**
     * File references in a glTF document, relative to the model. Embedded data and
     * buffer views need no file. Consumers choose their own filesystem or URL resolver.
     * @param {object} model
     * @returns {{section:string,index:number,uri:string}[]}
     */
    static ModelFiles(model: object): {
        section: string;
        index: number;
        uri: string;
    }[];
    /**
     * Queues and resolves one or more resource manifests through an `AssetManager`.
     * @param {string|string[]} paths - Resource manifest JSON paths.
     * @param {AssetManager} assets - Destination asset store.
     * @returns {Promise<Object|Object[]>} Loaded manifest data.
     */
    static Load(paths: string | string[], assets: AssetManager): Promise<any | any[]>;
    static Queue(path: any, assets: any): Promise<any>;
    /** Validate the shared resource-manifest contract before starting any asset loads. */
    static Validate(manifest: any): any;
}
