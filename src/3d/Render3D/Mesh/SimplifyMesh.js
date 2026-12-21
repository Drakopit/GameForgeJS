// @ts-check
/*
 * Mesh decimation for levels of detail, in plain JS (the runtime has no dependencies).
 *
 * Quadric error metric (Garland & Heckbert) with half-edge collapses: a vertex is merged into a
 * neighbour and takes its position, so the result only uses vertices of the input (its normals,
 * UVs, tangents and colours stay exact; `SimplifyMesh` returns new indices into the same vertex
 * arrays). Like meshoptimizer's `simplify`, it is attribute-aware through topology rather than
 * through attribute quadrics:
 *
 * - vertices are welded by position first, so an attribute seam (a UV or normal split: several
 *   vertices at one position) is one point of the surface. A seam vertex only collapses along its
 *   seam (each of its vertices must have a counterpart in the vertex it merges into, on the same
 *   side), and a seam corner (three charts) never moves;
 * - a vertex on an open border only slides along that border (`lockBorder` keeps borders as they
 *   are), and border and seam edges add constraint planes so their outline keeps its shape;
 * - vertices on non-manifold edges never move; a collapse that would fold a triangle over (its
 *   normal turning more than 60°), make it degenerate or break the surface's topology (the link
 *   condition) is skipped.
 *
 * Errors are distances relative to the mesh's extent (its largest bounding box side): `maxError`
 * 0.01 stops before any collapse would move the surface by more than 1% of the mesh's size.
 */

/** Constraint plane weight of border edges (relative to the faces' own quadrics). */
const BORDER_WEIGHT = 10;
/** Constraint plane weight of attribute seam edges. */
const SEAM_WEIGHT = 1;
/** Smallest cosine between a triangle's normal before and after a collapse (60°). */
const MIN_NORMAL_COSINE = 0.5;

const LOCKED = 1, BORDER = 2, SEAM = 4;

/**
 * @typedef {Object} SimplifyOptions
 * @property {number} [targetRatio=0.5] - Fraction of the input's triangles to keep (0..1).
 * @property {number} [targetCount] - Triangles to keep (overrides `targetRatio`).
 * @property {number} [maxError=Infinity] - Largest error allowed, relative to the mesh's extent
 *   (0.01: 1% of its size); simplification stops before a collapse would exceed it.
 * @property {boolean} [lockBorder=false] - Keep the vertices of open borders where they are.
 */

/**
 * @typedef {Object} SimplifyResult
 * @property {Uint32Array} indices - Triangles of the simplified mesh (into the input's vertices).
 * @property {number} triangleCount
 * @property {number} error - Largest collapse error reached, relative to the mesh's extent.
 */

/**
 * Simplifies an indexed triangle mesh to about `targetRatio` of its triangles.
 *
 * @example
 * const { indices, error } = SimplifyMesh(geometry.positions, geometry.indices, { targetRatio: 0.25, maxError: 0.02 });
 * @param {ArrayLike<number>} positions - XYZ per vertex.
 * @param {ArrayLike<number>|null} indices - Triangle indices (null: unindexed triangles, welded by
 *   position: without shared vertices there are no seams to keep, the result indexes the first
 *   vertex at each position).
 * @param {SimplifyOptions} [options]
 * @returns {SimplifyResult}
 */
export function SimplifyMesh(positions, indices, options = {}) {
    const { targetRatio = 0.5, targetCount, maxError = Infinity, lockBorder = false } = options;
    const triangles = (indices ? indices.length : positions.length / 3) / 3 | 0;
    const target = targetCount ?? Math.round(triangles * Math.min(1, Math.max(0, Number(targetRatio))));
    return SimplifyMeshLevels(positions, indices, [{ targetCount: target, maxError }], { lockBorder })[0];
}

/**
 * Several levels of one mesh in a single pass: the collapses run once, from the full mesh, and
 * each level is a snapshot taken when the triangle count reaches its target (levels sorted by
 * descending target; each still stops at its own `maxError`, the coarser levels then stay there).
 *
 * @param {ArrayLike<number>} positions - XYZ per vertex.
 * @param {ArrayLike<number>|null} indices - Triangle indices (null: unindexed triangles).
 * @param {Array<{ targetRatio?: number, targetCount?: number, maxError?: number }>} levels
 * @param {{ lockBorder?: boolean }} [options]
 * @returns {SimplifyResult[]} One result per level, in the order given.
 */
export function SimplifyMeshLevels(positions, indices, levels, { lockBorder = false } = {}) {
    const vertexCount = positions.length / 3 | 0;
    const cornerCount = indices ? indices.length - indices.length % 3 : vertexCount - vertexCount % 3;
    const inputTriangles = cornerCount / 3;
    const wanted = levels.map((level, order) => {
        const ratio = Math.min(1, Math.max(0, Number(level.targetRatio ?? 1)));
        const count = level.targetCount ?? Math.round(inputTriangles * ratio);
        const maxError = level.maxError ?? Infinity;
        if (!(count >= 0) || !(maxError >= 0)) throw new RangeError("SimplifyMesh: targets and maxError must be non-negative numbers.");
        return { order, count: Math.floor(count), maxError };
    });

    // Weld by position, on a grid of 2^-21 of the mesh's extent (so +0 / -0 and rounding noise of
    // one point weld): `pid[v]` is the point vertex v sits on, `first[p]` the first vertex on point p.
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let v = 0; v < vertexCount; v++) {
        const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const extent = vertexCount && Math.max(maxX - minX, maxY - minY, maxZ - minZ) > 0 ? Math.max(maxX - minX, maxY - minY, maxZ - minZ) : 1;
    const pid = new Int32Array(vertexCount);
    const px = [], firstVertex = [];
    {
        const cell = extent / 2097152;
        const q = new Int32Array(vertexCount * 3);
        let size = 1;
        while (size < vertexCount * 2) size <<= 1;
        const table = new Int32Array(size).fill(-1);
        for (let v = 0; v < vertexCount; v++) {
            const x = q[v * 3] = Math.round((positions[v * 3] - minX) / cell);
            const y = q[v * 3 + 1] = Math.round((positions[v * 3 + 1] - minY) / cell);
            const z = q[v * 3 + 2] = Math.round((positions[v * 3 + 2] - minZ) / cell);
            let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
            for (;;) {
                const other = table[slot];
                if (other < 0) { table[slot] = v; pid[v] = firstVertex.length; firstVertex.push(v); px.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]); break; }
                if (q[other * 3] === x && q[other * 3 + 1] === y && q[other * 3 + 2] === z) { pid[v] = pid[other]; break; }
                slot = (slot + 1) & (size - 1);
            }
        }
    }
    const points = firstVertex.length;
    const P = Float64Array.from(px);

    // Corners: `cv` the input vertex (its attributes), `cp` its point. Degenerate triangles are dropped.
    const cv = new Int32Array(cornerCount), cp = new Int32Array(cornerCount);
    const alive = new Uint8Array(inputTriangles);
    let live = 0;
    for (let t = 0; t < inputTriangles; t++) {
        // Unindexed input has no vertex sharing to tell seams by: it is welded entirely (no seams).
        const a = indices ? indices[t * 3] : firstVertex[pid[t * 3]], b = indices ? indices[t * 3 + 1] : firstVertex[pid[t * 3 + 1]], c = indices ? indices[t * 3 + 2] : firstVertex[pid[t * 3 + 2]];
        cv[t * 3] = a; cv[t * 3 + 1] = b; cv[t * 3 + 2] = c;
        const pa = pid[a], pb = pid[b], pc = pid[c];
        cp[t * 3] = pa; cp[t * 3 + 1] = pb; cp[t * 3 + 2] = pc;
        if (pa !== pb && pb !== pc && pa !== pc) { alive[t] = 1; live++; }
    }

    // Triangles around each point: a packed table first, then lists (a collapse moves a point's list).
    const first = new Int32Array(points + 1);
    for (let t = 0; t < inputTriangles; t++) if (alive[t]) for (let k = 0; k < 3; k++) first[cp[t * 3 + k] + 1]++;
    for (let p = 0; p < points; p++) first[p + 1] += first[p];
    const packed = new Int32Array(first[points]);
    {
        const fill = first.slice(0, points);
        for (let t = 0; t < inputTriangles; t++) if (alive[t]) for (let k = 0; k < 3; k++) packed[fill[cp[t * 3 + k]]++] = t;
    }
    /** @type {number[][]} */
    const around = new Array(points);
    for (let p = 0; p < points; p++) around[p] = Array.from(packed.subarray(first[p], first[p + 1]));

    // Quadrics: 10 coefficients of the symmetric 4x4 plus the summed weight.
    const Q = new Float64Array(points * 11);
    const addPlane = (p, a, b, c, d, w) => {
        const o = p * 11;
        Q[o] += w * a * a; Q[o + 1] += w * a * b; Q[o + 2] += w * a * c; Q[o + 3] += w * a * d;
        Q[o + 4] += w * b * b; Q[o + 5] += w * b * c; Q[o + 6] += w * b * d;
        Q[o + 7] += w * c * c; Q[o + 8] += w * c * d; Q[o + 9] += w * d * d; Q[o + 10] += w;
    };
    const normal = new Float64Array(3);
    /** Unnormalised normal (twice the area) of triangle (p0, p1, p2) into `normal`; returns its length. */
    const faceNormal = (p0, p1, p2) => {
        const ax = P[p1 * 3] - P[p0 * 3], ay = P[p1 * 3 + 1] - P[p0 * 3 + 1], az = P[p1 * 3 + 2] - P[p0 * 3 + 2];
        const bx = P[p2 * 3] - P[p0 * 3], by = P[p2 * 3 + 1] - P[p0 * 3 + 1], bz = P[p2 * 3 + 2] - P[p0 * 3 + 2];
        normal[0] = ay * bz - az * by; normal[1] = az * bx - ax * bz; normal[2] = ax * by - ay * bx;
        return Math.hypot(normal[0], normal[1], normal[2]);
    };
    for (let t = 0; t < inputTriangles; t++) {
        if (!alive[t]) continue;
        const p0 = cp[t * 3], p1 = cp[t * 3 + 1], p2 = cp[t * 3 + 2];
        const length = faceNormal(p0, p1, p2);
        if (length === 0) continue;
        const a = normal[0] / length, b = normal[1] / length, c = normal[2] / length;
        const d = -(a * P[p0 * 3] + b * P[p0 * 3 + 1] + c * P[p0 * 3 + 2]);
        const area = length / 2;
        addPlane(p0, a, b, c, d, area); addPlane(p1, a, b, c, d, area); addPlane(p2, a, b, c, d, area);
    }

    // Edges: border (one triangle), seam (its two sides use different vertices), non-manifold (> 2).
    // Each edge is seen from its triangles: a border from its only one, others from the side a < b.
    const flags = new Uint8Array(points);
    const edgeList = [];
    for (let t = 0; t < inputTriangles; t++) {
        if (!alive[t]) continue;
        for (let k = 0; k < 3; k++) {
            const a = cp[t * 3 + k], b = cp[t * 3 + (k + 1) % 3];
            let count = 1, twin = -1;
            for (let i = first[a], end = first[a + 1]; i < end; i++) {
                const u = packed[i];
                if (u !== t && (cp[u * 3] === b || cp[u * 3 + 1] === b || cp[u * 3 + 2] === b)) { count++; twin = u; }
            }
            if (count > 2) { flags[a] |= LOCKED; flags[b] |= LOCKED; continue; }
            if (count === 2 && a > b) continue;
            edgeList.push(a, b);
            let constraint = 0;
            if (count === 1) { flags[a] |= BORDER; flags[b] |= BORDER; constraint = BORDER_WEIGHT; }
            else {
                const o = twin * 3;
                const va = cv[o + (cp[o] === a ? 0 : cp[o + 1] === a ? 1 : 2)], vb = cv[o + (cp[o] === b ? 0 : cp[o + 1] === b ? 1 : 2)];
                if (va !== cv[t * 3 + k] || vb !== cv[t * 3 + (k + 1) % 3]) { flags[a] |= SEAM; flags[b] |= SEAM; constraint = SEAM_WEIGHT; }
            }
            if (!constraint) continue;
            // The plane through the edge, perpendicular to its triangle.
            const length = faceNormal(cp[t * 3], cp[t * 3 + 1], cp[t * 3 + 2]);
            const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2];
            const edgeLength = Math.hypot(ex, ey, ez);
            if (length === 0 || edgeLength === 0) continue;
            const nx = normal[0] / length, ny = normal[1] / length, nz = normal[2] / length;
            let qa = ey * nz - ez * ny, qb = ez * nx - ex * nz, qc = ex * ny - ey * nx;
            const ql = Math.hypot(qa, qb, qc);
            if (ql === 0) continue;
            qa /= ql; qb /= ql; qc /= ql;
            const qd = -(qa * P[a * 3] + qb * P[a * 3 + 1] + qc * P[a * 3 + 2]);
            const w = constraint * edgeLength * edgeLength;
            addPlane(a, qa, qb, qc, qd, w); addPlane(b, qa, qb, qc, qd, w);
        }
    }
    if (lockBorder) for (let p = 0; p < points; p++) if (flags[p] & BORDER) flags[p] |= LOCKED;

    /** Error of moving point `from` onto point `to` (merged quadrics at `to`), relative to the extent. */
    const cost = (from, to) => {
        const a = from * 11, b = to * 11;
        const x = P[to * 3], y = P[to * 3 + 1], z = P[to * 3 + 2];
        const q0 = Q[a] + Q[b], q1 = Q[a + 1] + Q[b + 1], q2 = Q[a + 2] + Q[b + 2], q3 = Q[a + 3] + Q[b + 3];
        const q4 = Q[a + 4] + Q[b + 4], q5 = Q[a + 5] + Q[b + 5], q6 = Q[a + 6] + Q[b + 6];
        const q7 = Q[a + 7] + Q[b + 7], q8 = Q[a + 8] + Q[b + 8], q9 = Q[a + 9] + Q[b + 9];
        const w = Q[a + 10] + Q[b + 10];
        const e = q0 * x * x + 2 * q1 * x * y + 2 * q2 * x * z + 2 * q3 * x
            + q4 * y * y + 2 * q5 * y * z + 2 * q6 * y + q7 * z * z + 2 * q8 * z + q9;
        return Math.sqrt(Math.max(0, e) / (w > 0 ? w : 1)) / extent;
    };

    // Scratch for the collapse checks: the input-vertex map of `from` -> `to` and neighbour marks.
    const mapFrom = [], mapTo = [];
    const mark = new Int32Array(points);
    let markSerial = 0;

    /** Whether `from` may merge into `to` (topology, borders, seams, flips); fills mapFrom / mapTo. */
    const canCollapse = (from, to) => {
        const f = flags[from];
        if (f & LOCKED) return false;
        const list = around[from];
        mapFrom.length = 0; mapTo.length = 0;
        let shared = 0;
        // Triangles on the edge: the vertex pairs give the map; their third points the expected link.
        markSerial++;
        for (const t of list) {
            const o = t * 3;
            let kf = -1, kt = -1;
            for (let k = 0; k < 3; k++) { if (cp[o + k] === from) kf = k; else if (cp[o + k] === to) kt = k; }
            if (kt < 0) continue;
            shared++;
            const vf = cv[o + kf], vt = cv[o + kt];
            const at = mapFrom.indexOf(vf);
            if (at < 0) { mapFrom.push(vf); mapTo.push(vt); } else if (mapTo[at] !== vt) return false;
            mark[cp[o + 3 - kf - kt]] = markSerial;
        }
        if (!shared || shared > 2) return false;
        const borderEdge = shared === 1;
        if ((f & BORDER) && !borderEdge) return false;
        if (borderEdge && !(f & BORDER)) return false;
        if ((f & SEAM) && mapFrom.length < 2 && !(f & BORDER)) return false;
        // Link condition: the points next to both are exactly the edge's triangles' third points.
        const linkSerial = markSerial;
        markSerial++;
        const ownSerial = markSerial;
        let common = 0;
        for (const t of list) for (let k = 0; k < 3; k++) {
            const p = cp[t * 3 + k];
            if (p === from || p === to) continue;
            if (mark[p] === linkSerial) { mark[p] = ownSerial; continue; }
            if (mark[p] !== ownSerial) mark[p] = -ownSerial;
        }
        for (const t of around[to]) for (let k = 0; k < 3; k++) {
            const p = cp[t * 3 + k];
            if (p === from || p === to) continue;
            if (mark[p] === -ownSerial) return false;
            if (mark[p] === ownSerial) { mark[p] = 0; common++; }
        }
        if (common !== shared) return false;
        // The triangles that stay: every input vertex of `from` needs a counterpart, no flips.
        const tx = P[to * 3], ty = P[to * 3 + 1], tz = P[to * 3 + 2];
        for (const t of list) {
            const o = t * 3;
            let kf = -1, hasTo = false;
            for (let k = 0; k < 3; k++) { if (cp[o + k] === from) kf = k; else if (cp[o + k] === to) hasTo = true; }
            if (hasTo) continue;
            if (mapFrom.indexOf(cv[o + kf]) < 0) return false;
            const p1 = cp[o + (kf + 1) % 3], p2 = cp[o + (kf + 2) % 3];
            const before = faceNormal(from, p1, p2);
            const bx = normal[0], by = normal[1], bz = normal[2];
            const ax = P[p1 * 3] - tx, ay = P[p1 * 3 + 1] - ty, az = P[p1 * 3 + 2] - tz;
            const cx = P[p2 * 3] - tx, cy = P[p2 * 3 + 1] - ty, cz = P[p2 * 3 + 2] - tz;
            const nx = ay * cz - az * cy, ny = az * cx - ax * cz, nz = ax * cy - ay * cx;
            const after = Math.hypot(nx, ny, nz);
            if (after <= before * 1e-6) return false;
            if (bx * nx + by * ny + bz * nz < MIN_NORMAL_COSINE * before * after) return false;
        }
        return true;
    };

    // Candidate collapses in a binary min-heap (lazy: stale entries are skipped when popped).
    // A 4-ary min-heap of (cost, entry); an entry's from / to / stamp live in a pool with a free list.
    let heapSize = 0, capacity = 1024, poolSize = 0, freeCount = 0;
    let heapCost = new Float64Array(capacity), heapEntry = new Int32Array(capacity);
    let entryFrom = new Int32Array(capacity), entryTo = new Int32Array(capacity), entryStamp = new Int32Array(capacity), free = new Int32Array(capacity);
    const stamp = new Int32Array(points);
    const grow = (array, size) => { const next = new /** @type {any} */ (array.constructor)(size); next.set(array); return next; };
    const push = (c, from, to) => {
        if (heapSize === capacity) {
            capacity *= 2;
            heapCost = grow(heapCost, capacity); heapEntry = grow(heapEntry, capacity);
            entryFrom = grow(entryFrom, capacity); entryTo = grow(entryTo, capacity); entryStamp = grow(entryStamp, capacity); free = grow(free, capacity);
        }
        const entry = freeCount ? free[--freeCount] : poolSize++;
        entryFrom[entry] = from; entryTo[entry] = to; entryStamp[entry] = stamp[from] + stamp[to];
        let i = heapSize++;
        while (i > 0) {
            const parent = (i - 1) >> 2;
            if (heapCost[parent] <= c) break;
            heapCost[i] = heapCost[parent]; heapEntry[i] = heapEntry[parent];
            i = parent;
        }
        heapCost[i] = c; heapEntry[i] = entry;
    };
    /** Removes the top entry (its id goes back to the pool). */
    const pop = () => {
        free[freeCount++] = heapEntry[0];
        const last = --heapSize;
        const c = heapCost[last], e = heapEntry[last];
        let i = 0;
        for (;;) {
            const firstChild = 4 * i + 1;
            if (firstChild >= heapSize) break;
            let child = firstChild, best = heapCost[firstChild];
            const end = Math.min(firstChild + 4, heapSize);
            for (let k = firstChild + 1; k < end; k++) if (heapCost[k] < best) { best = heapCost[k]; child = k; }
            if (best >= c) break;
            heapCost[i] = best; heapEntry[i] = heapEntry[child];
            i = child;
        }
        heapCost[i] = c; heapEntry[i] = e;
    };
    /** Queues the cheaper allowed direction of edge (a, b) (validity is checked again when popped). */
    const queueEdge = (a, b) => {
        const la = flags[a] & LOCKED, lb = flags[b] & LOCKED;
        if (la && lb) return;
        const ab = la ? Infinity : cost(a, b), ba = lb ? Infinity : cost(b, a);
        if (ab <= ba) push(ab, a, b); else push(ba, b, a);
        // The other direction too when it is the only one a border or seam rule may allow.
        if (ab !== Infinity && ba !== Infinity && (flags[a] | flags[b]) & (BORDER | SEAM)) { if (ab <= ba) push(ba, b, a); else push(ab, a, b); }
    };
    for (let i = 0; i < edgeList.length; i += 2) queueEdge(edgeList[i], edgeList[i + 1]);

    const results = new Array(levels.length);
    const pending = [...wanted].sort((x, y) => y.count - x.count);
    let error = 0;
    const snapshot = level => {
        const out = new Uint32Array(live * 3);
        let n = 0;
        for (let t = 0; t < inputTriangles; t++) if (alive[t]) { out[n++] = cv[t * 3]; out[n++] = cv[t * 3 + 1]; out[n++] = cv[t * 3 + 2]; }
        results[level.order] = { indices: out, triangleCount: live, error };
    };
    const pointAlive = new Uint8Array(points).fill(1);
    const seen = new Int32Array(points);
    let seenSerial = 0;
    while (pending.length) {
        const level = pending[0];
        if (live <= level.count) { snapshot(pending.shift()); continue; }
        if (!heapSize) break;
        const c = heapCost[0], entry = heapEntry[0], from = entryFrom[entry], to = entryTo[entry], s = entryStamp[entry];
        if (c > level.maxError) { snapshot(pending.shift()); continue; }
        pop();
        if (!pointAlive[from] || !pointAlive[to]) continue;
        // Lazy update: a collapse only adds to quadrics, so an edge's cost never falls while its
        // points stay; a stale entry comes out early and goes back in with its current cost.
        if (s !== stamp[from] + stamp[to]) { queueEdge(from, to); continue; }
        if (!canCollapse(from, to)) continue;
        // Collapse: drop the edge's triangles, move the others onto `to` with their mapped vertices.
        const keep = around[to];
        seenSerial++;
        for (const t of keep) for (let k = 0; k < 3; k++) seen[cp[t * 3 + k]] = seenSerial;
        for (const t of around[from]) {
            const o = t * 3;
            let kf = 0, kt = -1;
            for (let k = 0; k < 3; k++) { if (cp[o + k] === from) kf = k; else if (cp[o + k] === to) kt = k; }
            if (kt >= 0) {
                alive[t] = 0; live--;
                const third = around[cp[o + 3 - kf - kt]];
                third.splice(third.indexOf(t), 1);
                keep.splice(keep.indexOf(t), 1);
                continue;
            }
            cp[o + kf] = to;
            cv[o + kf] = mapTo[mapFrom.indexOf(cv[o + kf])];
            keep.push(t);
        }
        around[from] = [];
        pointAlive[from] = 0;
        for (let k = 0; k < 11; k++) Q[to * 11 + k] += Q[from * 11 + k];
        if (c > error) error = c;
        // The edges `to` had go stale (stamp), those it got from `from` are queued now.
        stamp[to]++;
        markSerial++;
        for (const t of keep) for (let k = 0; k < 3; k++) {
            const p = cp[t * 3 + k];
            if (p !== to && seen[p] !== seenSerial && mark[p] !== markSerial) { mark[p] = markSerial; queueEdge(to, p); }
        }
    }
    for (const level of pending) snapshot(level);
    return results;
}
