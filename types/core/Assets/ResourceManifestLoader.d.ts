/**
 * Queues images, audio, shaders, models, JSON and texture atlases declared by game resource
 * manifests. Any entry may be `"optional": true` (a missing file warns instead of failing the
 * load, see `AssetManager`); `atlases` entries name the atlas JSON as `path` and may give its
 * `image` (a path or a list tried in order, relative to the JSON).
 */
export class ResourceManifestLoader {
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
