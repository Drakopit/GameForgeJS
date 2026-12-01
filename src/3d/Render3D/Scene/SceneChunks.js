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
     * @param {Object} options
     * @param {number} options.chunkSize - Chunk edge in world units.
     * @param {number} [options.radius] - World distance from the focus within which chunks are active
     *   (default: one chunk).
     * @param {number} [options.hysteresis] - Extra distance before an active chunk deactivates
     *   (default: half a chunk).
     * @param {(chunk: Object, active: boolean) => void} [options.onChange] - Called when a chunk
     *   activates or deactivates (`chunk`: `{ x, z, size, meshes, active }`).
     */
    constructor({ chunkSize, radius = chunkSize, hysteresis = chunkSize / 2, onChange = null } = {}) {
        if (!(chunkSize > 0)) throw new RangeError("SceneChunks needs a positive chunkSize.");
        if (!(radius >= 0) || !(hysteresis >= 0)) throw new RangeError("SceneChunks radius and hysteresis must not be negative.");
        this.chunkSize = chunkSize;
        this.radius = radius;
        this.hysteresis = hysteresis;
        this.onChange = onChange;
        /** @type {Map<string, {x: number, z: number, size: number, meshes: Object[], active: boolean}>} */
        this.chunks = new Map();
        this.stats = { chunks: 0, active: 0, meshes: 0, streamedOut: 0 };
    }

    /**
     * Streams every chunked mesh of a `SceneManifest3D.Create/Populate` result: its batches and the
     * other meshes of the batched layers (both carry `chunk`).
     * @param {Object} content - `{ scene, batches }` from SceneManifest3D.
     * @param {Object} [options] - Constructor options; `chunkSize` defaults to the batches' chunk size.
     * @returns {SceneChunks}
     */
    static FromContent(content, options = {}) {
        const meshes = (content.scene?.objects ?? content.batches ?? []).filter(mesh => mesh?.chunk);
        const chunkSize = options.chunkSize ?? meshes[0]?.chunk.size;
        if (!(chunkSize > 0)) throw new Error("SceneChunks.FromContent needs chunked batches (SceneManifest3D batch.chunkSize) or a chunkSize.");
        const chunks = new SceneChunks({ ...options, chunkSize });
        for (const mesh of meshes) chunks.Add(mesh);
        return chunks;
    }

    /**
     * Adds a mesh to its chunk: `mesh.chunk` when it has one of this size, else the chunk under its
     * world position. New meshes start active until the next `Update`.
     * @param {Object} mesh - Mesh-like object with a `transform`.
     * @returns {Object} The chunk.
     */
    Add(mesh) {
        const own = mesh.chunk?.size === this.chunkSize ? mesh.chunk : null;
        const matrix = own ? null : mesh.transform?.GetMatrix?.();
        const x = own ? own.x : Math.floor((matrix?.[12] ?? 0) / this.chunkSize);
        const z = own ? own.z : Math.floor((matrix?.[14] ?? 0) / this.chunkSize);
        const key = `${x},${z}`;
        let chunk = this.chunks.get(key);
        if (!chunk) this.chunks.set(key, chunk = { x, z, size: this.chunkSize, meshes: [], active: true });
        chunk.meshes.push(mesh);
        mesh.streamed = chunk.active;
        this.#count();
        return chunk;
    }

    /**
     * Removes a mesh from streaming (it is drawn again whatever its chunk).
     * @param {Object} mesh
     */
    Remove(mesh) {
        for (const [key, chunk] of this.chunks) {
            const index = chunk.meshes.indexOf(mesh);
            if (index < 0) continue;
            chunk.meshes.splice(index, 1);
            if (!chunk.meshes.length) this.chunks.delete(key);
            break;
        }
        delete mesh.streamed;
        this.#count();
    }

    /**
     * World distance from a point to a chunk's square (0 inside it).
     * @param {{x: number, z: number}} chunk
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    Distance(chunk, x, z) {
        const minX = chunk.x * this.chunkSize, minZ = chunk.z * this.chunkSize;
        const dx = Math.max(minX - x, 0, x - (minX + this.chunkSize));
        const dz = Math.max(minZ - z, 0, z - (minZ + this.chunkSize));
        return Math.hypot(dx, dz);
    }

    /**
     * Activates the chunks near `focus` and deactivates the far ones.
     * @param {{x: number, z: number}|number[]} focus - World position (`{x, z}` or `[x, y, z]`).
     * @returns {{activated: number, deactivated: number}}
     */
    Update(focus) {
        const x = Array.isArray(focus) ? focus[0] : focus.x;
        const z = Array.isArray(focus) ? focus[2] : focus.z;
        let activated = 0, deactivated = 0;
        for (const chunk of this.chunks.values()) {
            const distance = this.Distance(chunk, x, z);
            const active = chunk.active ? distance <= this.radius + this.hysteresis : distance <= this.radius;
            if (active === chunk.active) continue;
            chunk.active = active;
            for (const mesh of chunk.meshes) mesh.streamed = active;
            if (active) activated++; else deactivated++;
            this.onChange?.(chunk, active);
        }
        if (activated || deactivated) this.#count();
        return { activated, deactivated };
    }

    /** Draws every chunk again and forgets them. */
    Dispose() {
        for (const chunk of this.chunks.values()) for (const mesh of chunk.meshes) delete mesh.streamed;
        this.chunks.clear();
        this.#count();
    }

    #count() {
        let active = 0, meshes = 0, streamedOut = 0;
        for (const chunk of this.chunks.values()) {
            meshes += chunk.meshes.length;
            if (chunk.active) active++; else streamedOut += chunk.meshes.length;
        }
        this.stats = { chunks: this.chunks.size, active, meshes, streamedOut };
    }
}
