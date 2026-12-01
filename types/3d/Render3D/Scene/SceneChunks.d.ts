/**
 * Streams a scene by square world-space chunks: only the chunks near a focus point (the player,
 * the camera target) are drawn. Meshes join by their `chunk` (`{ x, z, size }`, set by
 * `SceneManifest3D` batching with `chunkSize`) or by their world position.
 *
 * A chunk activates when its square comes within `radius` of the focus and deactivates only once
 * it is farther than `radius + hysteresis`, so walking along a chunk edge does not make it blink.
 * Inactive meshes get `streamed = false`, which `Scene3D` leaves out of the render (and shadow)
 * pass; a mesh's own `visible` flag is never touched.
 *
 * @example
 * const content = SceneManifest3D.Create(manifest, { batch: { layers: ["tiles"], chunkSize: 16 } });
 * const chunks = SceneChunks.FromContent(content, { radius: 24 });
 * // every frame:
 * chunks.Update(player.transform.position);
 */
export class SceneChunks {
    /**
     * Streams every chunked mesh of a `SceneManifest3D.Create/Populate` result: its batches and the
     * other meshes of the batched layers (both carry `chunk`).
     * @param {Object} content - `{ scene, batches }` from SceneManifest3D.
     * @param {Object} [options] - Constructor options; `chunkSize` defaults to the batches' chunk size.
     * @returns {SceneChunks}
     */
    static FromContent(content: any, options?: any): SceneChunks;
    /**
     * @param {Object} options
     * @param {number} options.chunkSize - Chunk edge in world units.
     * @param {number} [options.radius] - World distance from the focus within which chunks are active
     *   (default: one chunk).
     * @param {number} [options.hysteresis] - Extra distance before an active chunk deactivates
     *   (default: half a chunk).
     * @param {(chunk: Object, active: boolean) => void} [options.onChange] - Called when a chunk
     *   activates or deactivates (`chunk`: `{ x, z, size, meshes, active }`).
     */
    constructor({ chunkSize, radius, hysteresis, onChange }?: {
        chunkSize: number;
        radius?: number;
        hysteresis?: number;
        onChange?: (chunk: any, active: boolean) => void;
    });
    chunkSize: number;
    radius: number;
    hysteresis: number;
    onChange: (chunk: any, active: boolean) => void;
    /** @type {Map<string, {x: number, z: number, size: number, meshes: Object[], active: boolean}>} */
    chunks: Map<string, {
        x: number;
        z: number;
        size: number;
        meshes: any[];
        active: boolean;
    }>;
    stats: {
        chunks: number;
        active: number;
        meshes: number;
        streamedOut: number;
    };
    /**
     * Adds a mesh to its chunk: `mesh.chunk` when it has one of this size, else the chunk under its
     * world position. New meshes start active until the next `Update`.
     * @param {Object} mesh - Mesh-like object with a `transform`.
     * @returns {Object} The chunk.
     */
    Add(mesh: any): any;
    /**
     * Removes a mesh from streaming (it is drawn again whatever its chunk).
     * @param {Object} mesh
     */
    Remove(mesh: any): void;
    /**
     * World distance from a point to a chunk's square (0 inside it).
     * @param {{x: number, z: number}} chunk
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    Distance(chunk: {
        x: number;
        z: number;
    }, x: number, z: number): number;
    /**
     * Activates the chunks near `focus` and deactivates the far ones.
     * @param {{x: number, z: number}|number[]} focus - World position (`{x, z}` or `[x, y, z]`).
     * @returns {{activated: number, deactivated: number}}
     */
    Update(focus: {
        x: number;
        z: number;
    } | number[]): {
        activated: number;
        deactivated: number;
    };
    /** Draws every chunk again and forgets them. */
    Dispose(): void;
    #private;
}
