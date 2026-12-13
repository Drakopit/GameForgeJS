// @ts-check
/*
 * Per-instance visibility for InstancedMesh (AAA-GAP I2 and I3, SC1-12), on the CPU:
 *
 * - I2, culling: each instance is a bounding sphere (the geometry's tight sphere under the
 *   instance matrix). Instances are grouped in chunks of INSTANCE_CHUNK along a Z-order curve of
 *   their centres (a permutation cached with the spheres; the mesh's own order is never touched).
 *   A pass tests the chunks first (a chunk wholly inside the frustum keeps all of its instances,
 *   one wholly outside drops them), then the instances of the chunks that straddle a plane. The
 *   planes go to the mesh's own space once per pass, so no instance matrix is multiplied.
 *   Survivors are packed in the mesh's own order (so a culled pass rasterizes exactly like an
 *   unculled one) into a scratch stream that the renderer uploads and draws
 *   (`InstancedMesh.cullInstances`).
 * - I3, LOD: an `InstanceLod` shared by the meshes that draw the same instances (the parts of a
 *   scatter variant at each level) picks one level per instance from its projected size on the
 *   main camera, with hysteresis; each mesh draws the instances of its `lodLevel`.
 *
 * The test is the one of the WebGPU pilot (engine PR #49, mesh studio `visibility.js`): an
 * instance is out when its centre lies more than its radius behind one of the six normalised
 * planes of the pass's clip matrix.
 */

/** Instances per culling chunk (neighbours along a Z-order curve of their centres). */
export const INSTANCE_CHUNK = 64;

/**
 * The six inward planes (a, b, c, d; normalised: a point's signed distance is a x + b y + c z + d)
 * of a clip matrix (projection x view, column-major, OpenGL clip space).
 * @param {ArrayLike<number>} clip
 * @param {Float64Array} [out]
 */
export function FrustumPlanes(clip, out = new Float64Array(24)) {
    let p = 0;
    for (let axis = 0; axis < 3; axis++) for (let sign = -1; sign <= 1; sign += 2) {
        const a = clip[3] + sign * clip[axis], b = clip[7] + sign * clip[4 + axis];
        const c = clip[11] + sign * clip[8 + axis], d = clip[15] + sign * clip[12 + axis];
        const length = Math.hypot(a, b, c) || 1;
        out[p++] = a / length; out[p++] = b / length; out[p++] = c / length; out[p++] = d / length;
    }
    return out;
}

const geometrySpheres = new WeakMap();

/**
 * The tight bounding sphere of a geometry's positions: centre of their box, radius to the
 * farthest vertex (`{ x, y, z, r }`, cached per geometry version).
 * @param {{ positions: ArrayLike<number>, version?: number }} geometry
 */
export function GeometrySphere(geometry) {
    const cached = geometrySpheres.get(geometry);
    if (cached && cached.version === geometry.version) return cached;
    const values = geometry.positions;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let o = 0; o < values.length; o += 3) {
        const x = values[o], y = values[o + 1], z = values[o + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const sphere = { version: geometry.version, x: 0, y: 0, z: 0, r: 0 };
    if (values.length) {
        sphere.x = (minX + maxX) / 2; sphere.y = (minY + maxY) / 2; sphere.z = (minZ + maxZ) / 2;
        let r2 = 0;
        for (let o = 0; o < values.length; o += 3) {
            const dx = values[o] - sphere.x, dy = values[o + 1] - sphere.y, dz = values[o + 2] - sphere.z;
            r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
        }
        // One float ulp of slack: a vertex on the sphere is never rejected by rounding.
        sphere.r = Math.sqrt(r2) * (1 + 1e-6);
    }
    geometrySpheres.set(geometry, sphere);
    return sphere;
}

/** Largest column length of the upper 3x3 of a column-major matrix (the scale a radius takes). */
export function MaxScale(m, o = 0) {
    return Math.sqrt(Math.max(
        m[o] * m[o] + m[o + 1] * m[o + 1] + m[o + 2] * m[o + 2],
        m[o + 4] * m[o + 4] + m[o + 5] * m[o + 5] + m[o + 6] * m[o + 6],
        m[o + 8] * m[o + 8] + m[o + 9] * m[o + 9] + m[o + 10] * m[o + 10]));
}

/**
 * Per-instance spheres (x, y, z, r in the mesh's space) of `count` instance matrices around a
 * local sphere, their Z-order permutation (`order`) and the spheres of its chunks of
 * `INSTANCE_CHUNK`.
 * @param {ArrayLike<number>} matrices
 * @param {number} count
 * @param {{ x: number, y: number, z: number, r: number }} sphere
 * @param {Float32Array} [spheres]
 * @param {Float32Array} [chunks]
 */
export function InstanceSpheres(matrices, count, sphere, spheres = new Float32Array(count * 4), chunks = new Float32Array(Math.ceil(count / INSTANCE_CHUNK) * 4)) {
    const { x, y, z, r } = sphere;
    for (let index = 0; index < count; index++) {
        const o = index * 16, s = index * 4;
        spheres[s] = matrices[o] * x + matrices[o + 4] * y + matrices[o + 8] * z + matrices[o + 12];
        spheres[s + 1] = matrices[o + 1] * x + matrices[o + 5] * y + matrices[o + 9] * z + matrices[o + 13];
        spheres[s + 2] = matrices[o + 2] * x + matrices[o + 6] * y + matrices[o + 10] * z + matrices[o + 14];
        spheres[s + 3] = r * MaxScale(matrices, o);
    }
    const order = ZOrder(spheres, count);
    ChunkSpheres(spheres, order, count, chunks);
    return { spheres, order, chunks };
}

/**
 * Instance indices sorted along a Z-order (Morton) curve of their sphere centres' x and z (ties
 * by index): neighbours on the curve are neighbours on the ground.
 * @param {Float32Array} spheres
 * @param {number} count
 */
export function ZOrder(spheres, count) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let s = 0; s < count * 4; s += 4) {
        minX = Math.min(minX, spheres[s]); maxX = Math.max(maxX, spheres[s]);
        minZ = Math.min(minZ, spheres[s + 2]); maxZ = Math.max(maxZ, spheres[s + 2]);
    }
    const span = Math.max(maxX - minX, maxZ - minZ) || 1;
    const spread = v => { v &= 0xffff; v = (v | (v << 8)) & 0x00ff00ff; v = (v | (v << 4)) & 0x0f0f0f0f; v = (v | (v << 2)) & 0x33333333; return (v | (v << 1)) & 0x55555555; };
    const keys = new Uint32Array(count), order = new Uint32Array(count);
    for (let index = 0; index < count; index++) {
        const gx = Math.min(65535, Math.floor(((spheres[index * 4] - minX) / span) * 65536));
        const gz = Math.min(65535, Math.floor(((spheres[index * 4 + 2] - minZ) / span) * 65536));
        keys[index] = (spread(gx) | (spread(gz) << 1)) >>> 0;
        order[index] = index;
    }
    order.sort((a, b) => (keys[a] - keys[b]) || a - b);
    return order;
}

/**
 * Bounding spheres of each run of `INSTANCE_CHUNK` instances of `order` (box centre, farthest reach).
 * @param {Float32Array} spheres
 * @param {ArrayLike<number>} order
 * @param {number} count
 * @param {Float32Array} [chunks]
 * @returns {Float32Array}
 */
export function ChunkSpheres(spheres, order, count, chunks = new Float32Array(Math.ceil(count / INSTANCE_CHUNK) * 4)) {
    for (let first = 0, c = 0; first < count; first += INSTANCE_CHUNK, c += 4) {
        const last = Math.min(count, first + INSTANCE_CHUNK);
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let k = first; k < last; k++) {
            const s = order[k] * 4, r = spheres[s + 3];
            minX = Math.min(minX, spheres[s] - r); maxX = Math.max(maxX, spheres[s] + r);
            minY = Math.min(minY, spheres[s + 1] - r); maxY = Math.max(maxY, spheres[s + 1] + r);
            minZ = Math.min(minZ, spheres[s + 2] - r); maxZ = Math.max(maxZ, spheres[s + 2] + r);
        }
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
        let reach = 0;
        for (let k = first; k < last; k++) {
            const s = order[k] * 4;
            reach = Math.max(reach, Math.hypot(spheres[s] - cx, spheres[s + 1] - cy, spheres[s + 2] - cz) + spheres[s + 3]);
        }
        chunks[c] = cx; chunks[c + 1] = cy; chunks[c + 2] = cz; chunks[c + 3] = reach * (1 + 1e-6);
    }
    return chunks;
}

/**
 * World planes taken to a mesh's space (`model` column-major): a local point's value is its
 * world signed distance. Returns the scale a local radius takes (the model's largest).
 * @param {Float64Array} planes - World planes (`FrustumPlanes`).
 * @param {ArrayLike<number>} model
 * @param {Float64Array} out
 */
export function LocalPlanes(planes, model, out) {
    const m = model;
    for (let p = 0; p < 24; p += 4) {
        const a = planes[p], b = planes[p + 1], c = planes[p + 2], d = planes[p + 3];
        out[p] = a * m[0] + b * m[1] + c * m[2];
        out[p + 1] = a * m[4] + b * m[5] + c * m[6];
        out[p + 2] = a * m[8] + b * m[9] + c * m[10];
        out[p + 3] = a * m[12] + b * m[13] + c * m[14] + d;
    }
    return MaxScale(m);
}

/**
 * Levels of detail by projected size, shared by the meshes that draw the same instances (same
 * count and order: the parts of a scatter variant at every level). `screenSizes[k]` is the size
 * below which an instance moves from level k to level k + 1 (descending): the size is the
 * diameter of the instance's sphere over the viewport height, `2 r / (2 d tan(fov / 2))` at
 * distance d from the camera. An instance only leaves its level once the size is past the
 * threshold by `hysteresis` (a fraction: 0.1 moves coarser below 0.9 x and finer above 1.1 x), so
 * a camera that hovers on a threshold does not flip it frame to frame; the first selection of an
 * instance uses the plain thresholds.
 *
 * @example
 * const lod = new InstanceLod({ screenSizes: [0.3, 0.08], hysteresis: 0.1 });
 * high.lod = lod; high.lodLevel = 0; low.lod = lod; low.lodLevel = 1; // levels >= 2: not drawn
 */
export class InstanceLod {
    /**
     * @param {Object} [options]
     * @param {number[]} [options.screenSizes=[]] - Thresholds, descending (level count = length + 1).
     * @param {number} [options.hysteresis=0.1]
     * @param {Float32Array|null} [options.spheres] - Instance spheres (x, y, z, r in the meshes' space).
     */
    constructor({ screenSizes = [], hysteresis = 0.1, spheres = null } = {}) {
        this.screenSizes = Float64Array.from(screenSizes);
        for (let k = 1; k < this.screenSizes.length; k++) {
            if (!(this.screenSizes[k] < this.screenSizes[k - 1])) throw new RangeError("InstanceLod: screenSizes must be strictly descending.");
        }
        this.hysteresis = Math.max(0, Math.min(0.9, Number(hysteresis) || 0));
        /** @type {Float32Array} */
        this.spheres = new Float32Array(0);
        /** Level of each instance (255: not selected yet). */
        this.levels = new Uint8Array(0);
        /** Instances per level after the last `Select` (`levels` + 1 entries). */
        this.counts = new Uint32Array(this.screenSizes.length + 1);
        /** Instances whose level changed in the last `Select` (first selections not counted). */
        this.changes = 0;
        /** Bumped by every `Select`. */
        this.serial = 0;
        /** The renderer frame that last selected (a group is selected once per frame). */
        this.frame = -1;
        this.bounds = new Float64Array(this.screenSizes.length);
        if (spheres) this.SetSpheres(spheres);
    }

    /** Replaces the instance spheres; levels are selected afresh. @param {Float32Array} spheres */
    SetSpheres(spheres) {
        this.spheres = spheres;
        this.levels = new Uint8Array(spheres.length / 4).fill(255);
        return this;
    }

    /**
     * Picks the level of every instance for a camera.
     * @param {ArrayLike<number>} model - The meshes' world matrix.
     * @param {ArrayLike<number>} cameraPosition - World position.
     * @param {ArrayLike<number>} projection - The camera's projection (element 5: 1 / tan(fov / 2);
     *   element 11 = 0: orthographic, the size does not fall with distance).
     */
    Select(model, cameraPosition, projection) {
        const spheres = this.spheres, levels = this.levels, sizes = this.screenSizes, bounds = this.bounds, counts = this.counts;
        const n = sizes.length, h = this.hysteresis;
        const m = model, scale = MaxScale(m) * projection[5], perspective = projection[11] !== 0;
        const ex = cameraPosition[0], ey = cameraPosition[1], ez = cameraPosition[2];
        counts.fill(0);
        let changes = 0;
        // The thresholds a level sees: lowered below it (harder to leave for coarser), raised above it.
        let boundsFor = -1;
        for (let index = 0, s = 0; index < levels.length; index++, s += 4) {
            const lx = spheres[s], ly = spheres[s + 1], lz = spheres[s + 2];
            const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12] - ex;
            const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13] - ey;
            const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14] - ez;
            const size = spheres[s + 3] * scale / (perspective ? Math.max(1e-6, Math.sqrt(wx * wx + wy * wy + wz * wz)) : 1);
            const current = levels[index];
            let level = 0;
            if (current === 255 || h === 0) {
                while (level < n && size < sizes[level]) level++;
            } else {
                if (boundsFor !== current) {
                    for (let k = 0; k < n; k++) bounds[k] = sizes[k] * (k < current ? 1 + h : 1 - h);
                    boundsFor = current;
                }
                while (level < n && size < bounds[level]) level++;
            }
            if (current !== 255 && level !== current) changes++;
            levels[index] = level;
            counts[level]++;
        }
        this.changes = changes;
        this.serial++;
        return this;
    }
}

/**
 * Per-mesh culling state: the instance spheres (rebuilt when the mesh, its geometry or its
 * count change) and the scratch planes.
 */
export class InstanceCuller {
    constructor() {
        this.meshes = new WeakMap();
        this.localPlanes = new Float64Array(24);
        /** Survivor flags of the last `Compact`, by instance index. */
        this.flags = new Uint8Array(0);
        /** Instances tested one by one and chunks tested in the last `Compact` (for profiling). */
        this.tested = 0;
    }

    /** The cached spheres of a mesh. @param {any} mesh */
    Spheres(mesh) {
        const sphere = GeometrySphere(mesh.geometry);
        let state = this.meshes.get(mesh);
        if (!state || state.version !== mesh.version || state.sphere !== sphere || state.sphereVersion !== sphere.version || state.count !== mesh.count) {
            const count = mesh.count;
            const reuse = state && state.spheres.length >= count * 4;
            const built = InstanceSpheres(mesh.matrices, count, sphere,
                reuse ? state.spheres : new Float32Array(count * 4),
                reuse && state.chunks.length >= Math.ceil(count / INSTANCE_CHUNK) * 4 ? state.chunks : undefined);
            state = { version: mesh.version, sphere, sphereVersion: sphere.version, count, spheres: built.spheres, order: built.order, chunks: built.chunks };
            this.meshes.set(mesh, state);
        }
        return state;
    }

    /**
     * Packs the instances of `mesh` that one pass draws into `out` (matrices, then tints from
     * `out.colors`), in the mesh's own order: those inside `planes` (null: all) and, with
     * `mesh.lod`, of `mesh.lodLevel`.
     * @param {any} mesh - An InstancedMesh.
     * @param {ArrayLike<number>} model - Its world matrix.
     * @param {Float64Array|null} planes - World planes (`FrustumPlanes`), null for no frustum test.
     * @param {{ matrices: Float32Array, colors: Float32Array }} out - Grown as needed.
     * @returns {number} Instances packed.
     */
    Compact(mesh, model, planes, out) {
        const count = mesh.count;
        if (out.matrices.length < count * 16) {
            out.matrices = new Float32Array(Math.max(count, 64) * 16);
            out.colors = new Float32Array(Math.max(count, 64) * 4);
        }
        const lod = mesh.lod, wanted = mesh.lodLevel ?? 0;
        const levels = lod ? lod.levels : null;
        if (!planes) return this.#Pack(mesh, null, levels, wanted, out);
        const { spheres, order, chunks } = this.Spheres(mesh);
        if (this.flags.length < count) this.flags = new Uint8Array(Math.max(count, 64));
        const flags = this.flags;
        flags.fill(0, 0, count);
        const lp = this.localPlanes, scale = LocalPlanes(planes, model, lp);
        let tested = 0;
        for (let first = 0, c = 0; first < count; first += INSTANCE_CHUNK, c += 4) {
            const last = Math.min(count, first + INSTANCE_CHUNK);
            const cx = chunks[c], cy = chunks[c + 1], cz = chunks[c + 2], cr = chunks[c + 3] * scale;
            let inside = true, outside = false;
            for (let p = 0; p < 24; p += 4) {
                const distance = lp[p] * cx + lp[p + 1] * cy + lp[p + 2] * cz + lp[p + 3];
                if (distance < -cr) { outside = true; break; }
                if (distance < cr) inside = false;
            }
            tested++;
            if (outside) continue;
            if (inside) { for (let k = first; k < last; k++) flags[order[k]] = 1; continue; }
            for (let k = first; k < last; k++) {
                const index = order[k];
                const s = index * 4, x = spheres[s], y = spheres[s + 1], z = spheres[s + 2], r = spheres[s + 3] * scale;
                tested++;
                if (lp[0] * x + lp[1] * y + lp[2] * z + lp[3] < -r || lp[4] * x + lp[5] * y + lp[6] * z + lp[7] < -r
                    || lp[8] * x + lp[9] * y + lp[10] * z + lp[11] < -r || lp[12] * x + lp[13] * y + lp[14] * z + lp[15] < -r
                    || lp[16] * x + lp[17] * y + lp[18] * z + lp[19] < -r || lp[20] * x + lp[21] * y + lp[22] * z + lp[23] < -r) continue;
                flags[index] = 1;
            }
        }
        this.tested = tested;
        return this.#Pack(mesh, flags, levels, wanted, out);
    }

    /** Copies the flagged instances (all without `flags`) of the wanted level, in index order, in runs. */
    #Pack(mesh, flags, levels, wanted, out) {
        const matrices = mesh.matrices, colors = mesh.colors, count = mesh.count;
        let run = -1, packed = 0;
        for (let index = 0; index <= count; index++) {
            const keep = index < count && (!flags || flags[index] === 1) && (!levels || (levels[index] ?? 0) === wanted);
            if (keep && run < 0) run = index;
            if (!keep && run >= 0) {
                out.matrices.set(matrices.subarray(run * 16, index * 16), packed * 16);
                out.colors.set(colors.subarray(run * 4, index * 4), packed * 4);
                packed += index - run;
                run = -1;
            }
        }
        return packed;
    }
}
