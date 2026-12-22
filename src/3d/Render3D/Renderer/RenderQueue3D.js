import { Mat4 } from '../../../core/Math/Mat4.js';

/**
 * Conservative world AABB frustum rejection; transparent surfaces (and G16 water that reads the
 * scene, `material.readsScene`) sort back-to-front after the opaque ones.
 * Instanced meshes are tested with the bounds of their drawn instances (none drawn: skipped);
 * `mesh.cullPadding` grows the bounds (e.g. GPU-skinned meshes move beyond their bind pose).
 *
 * The queue keeps its scratch matrix, planes and sort entries between builds, so a renderer
 * that passes its own output array (`Build(objects, camera, out)`) allocates nothing per frame.
 * After each build `visibleBounds` holds the world AABB of the accepted meshes (`count` 0 when
 * none); the renderer fits the shadow map to it.
 */
export class RenderQueue3D {
    constructor() {
        this.bounds = new WeakMap();
        this.culled = 0;
        this.opaqueCount = 0;
        /** World AABB of the meshes the last Build accepted (count = how many). */
        this.visibleBounds = { count: 0, minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
        this.clip = Mat4.create();
        this.matrix = Mat4.create();
        this.planes = new Float64Array(24);
        /** DepthRange scratch: view-space planes, frustum corners, box corners, clipped polygons. */
        this.depthPlanes = new Float64Array(24);
        this.depthCorners = new Float64Array(24);
        this.depthBox = new Float64Array(24);
        this.depthPolygon = new Float64Array(48);
        this.depthSwap = new Float64Array(48);
        /** Reused { mesh, depth } sort entries. */
        this.entries = [];
        this.opaque = [];
        this.transparent = [];
    }

    /**
     * Culls and orders meshes for one view: opaque front-to-back, then transparent back-to-front.
     * @param {Object[]} objects - Mesh-like objects (geometry, transform, material).
     * @param {{projectionMatrix: Float32Array, viewMatrix: Float32Array}} camera - View to cull against.
     * @param {Object[]} [out] - Array to fill (cleared first); a new array when omitted.
     * @param {number} [stamp] - MF-03: the main view's time (ms). Every mesh tested gets
     *   `testedAt = stamp`, every accepted one `visibleAt = stamp` and `viewDepth` (its bounds'
     *   centre along the view): systems that may skip work for unseen meshes (a PBD body asleep
     *   off screen) read them. Other views (shadows, reflections) pass nothing.
     * @returns {Object[]} The meshes to draw, in draw order (`out` when given).
     */
    Build(objects, camera, out = [], stamp = undefined) {
        const clip = Mat4.multiply(this.clip, camera.projectionMatrix, camera.viewMatrix);
        const planes = this.planes;
        let p = 0;
        for (let axis = 0; axis < 3; axis++) for (let sign = -1; sign <= 1; sign += 2) {
            planes[p++] = clip[3] + sign * clip[axis];
            planes[p++] = clip[7] + sign * clip[4 + axis];
            planes[p++] = clip[11] + sign * clip[8 + axis];
            planes[p++] = clip[15] + sign * clip[12 + axis];
        }
        const view = camera.viewMatrix;
        const opaque = this.opaque, transparent = this.transparent, entries = this.entries;
        opaque.length = 0; transparent.length = 0;
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        let used = 0;
        this.culled = 0;
        const stamping = stamp !== undefined;
        for (const mesh of objects) {
            if (stamping) mesh.testedAt = stamp;
            if (mesh.isInstancedMesh && !mesh.count) continue;
            const geometryBounds = this.GetBounds(mesh.geometry);
            const bounds = mesh.isInstancedMesh ? mesh.GetLocalBounds(geometryBounds) : geometryBounds;
            const pad = 1 + (mesh.cullPadding ?? 0);
            const m = mesh.transform.GetMatrix(this.matrix);
            const cx = m[0] * bounds.x + m[4] * bounds.y + m[8] * bounds.z + m[12];
            const cy = m[1] * bounds.x + m[5] * bounds.y + m[9] * bounds.z + m[13];
            const cz = m[2] * bounds.x + m[6] * bounds.y + m[10] * bounds.z + m[14];
            const ex = (Math.abs(m[0]) * bounds.ex + Math.abs(m[4]) * bounds.ey + Math.abs(m[8]) * bounds.ez) * pad;
            const ey = (Math.abs(m[1]) * bounds.ex + Math.abs(m[5]) * bounds.ey + Math.abs(m[9]) * bounds.ez) * pad;
            const ez = (Math.abs(m[2]) * bounds.ex + Math.abs(m[6]) * bounds.ey + Math.abs(m[10]) * bounds.ez) * pad;
            if (mesh.frustumCulled !== false && this.#outside(cx, cy, cz, ex, ey, ez)) {
                this.culled++; continue;
            }
            minX = Math.min(minX, cx - ex); maxX = Math.max(maxX, cx + ex);
            minY = Math.min(minY, cy - ey); maxY = Math.max(maxY, cy + ey);
            minZ = Math.min(minZ, cz - ez); maxZ = Math.max(maxZ, cz + ez);
            const entry = entries[used] ??= { mesh: null, depth: 0 };
            used++;
            entry.mesh = mesh;
            entry.depth = -(view[2] * cx + view[6] * cy + view[10] * cz + view[14]);
            if (stamping) { mesh.visibleAt = stamp; mesh.viewDepth = entry.depth; }
            // Water that reads the scene behind it (G16) is drawn after the opaque meshes, like glass.
            (mesh.material?.transparent || mesh.material?.readsScene === true ? transparent : opaque).push(entry);
        }
        opaque.sort(FrontToBack);
        transparent.sort(BackToFront);
        out.length = 0;
        /** How many of the returned meshes are opaque (they come first). */
        this.opaqueCount = opaque.length;
        for (const entry of opaque) out.push(entry.mesh);
        for (const entry of transparent) out.push(entry.mesh);
        // Drop the references so meshes removed from the scene can be collected.
        for (let index = 0; index < used; index++) entries[index].mesh = null;
        opaque.length = 0; transparent.length = 0;
        const visible = this.visibleBounds, any = used > 0;
        visible.count = used;
        visible.minX = any ? minX : 0; visible.minY = any ? minY : 0; visible.minZ = any ? minZ : 0;
        visible.maxX = any ? maxX : 0; visible.maxY = any ? maxY : 0; visible.maxZ = any ? maxZ : 0;
        return out;
    }

    /**
     * The view-depth range that `meshes` can cover inside the camera's frustum between view depths
     * `near` and `far`: each mesh's world AABB (as Build bounds it) clipped to that frustum, exactly
     * (its faces clipped to the frustum's planes, plus the frustum corners inside it). Conservative:
     * the geometry lies inside its bounds. Meshes that receive no shadow (`receiveShadow: false`)
     * and post-domain materials are skipped. G4 fits its cascades to it (`shadowCascadeFit: "visible"`).
     * @param {Object[]} meshes - Visible meshes (e.g. what Build returned).
     * @param {{projectionMatrix: Float32Array, viewMatrix: Float32Array}} camera - The view.
     * @param {number} near - Smallest view depth considered (> 0 for a perspective camera).
     * @param {number} far - Largest view depth considered.
     * @param {{count: number, near: number, far: number}} [out] - Result to fill.
     * @returns {{count: number, near: number, far: number}} `count` meshes inside; `near` / `far`
     *   their nearest / farthest view depth (Infinity / -Infinity when none).
     */
    DepthRange(meshes, camera, near, far, out = { count: 0, near: Infinity, far: -Infinity }) {
        const projection = camera.projectionMatrix, view = camera.viewMatrix;
        // Side planes of the frustum in view space (a x + b y + c z + d >= 0), then near and far.
        const planes = this.depthPlanes;
        let p = 0;
        for (let axis = 0; axis < 2; axis++) for (let sign = -1; sign <= 1; sign += 2) {
            planes[p++] = projection[3] + sign * projection[axis];
            planes[p++] = projection[7] + sign * projection[4 + axis];
            planes[p++] = projection[11] + sign * projection[8 + axis];
            planes[p++] = projection[15] + sign * projection[12 + axis];
        }
        planes[16] = 0; planes[17] = 0; planes[18] = -1; planes[19] = -near;
        planes[20] = 0; planes[21] = 0; planes[22] = 1; planes[23] = far;
        // The frustum's corners in world space (for meshes whose bounds contain them).
        const perspective = projection[11] !== 0;
        const corners = this.depthCorners;
        for (let index = 0; index < 8; index++) {
            const depth = index & 4 ? far : near, sx = index & 1 ? 1 : -1, sy = index & 2 ? 1 : -1;
            // View-space x, y on the side planes at that depth (x = (sx w - m12 - m8 z) / m0, w = -z or 1).
            const z = -depth, w = perspective ? depth : 1;
            const x = (sx * w - projection[12] - projection[8] * z) / projection[0];
            const y = (sy * w - projection[13] - projection[9] * z) / projection[5];
            // World = transpose(rotation) (view - translation).
            const tx = x - view[12], ty = y - view[13], tz = z - view[14];
            corners[index * 3] = view[0] * tx + view[1] * ty + view[2] * tz;
            corners[index * 3 + 1] = view[4] * tx + view[5] * ty + view[6] * tz;
            corners[index * 3 + 2] = view[8] * tx + view[9] * ty + view[10] * tz;
        }
        const box = this.depthBox;
        let a = this.depthPolygon, b = this.depthSwap;
        let nearest = Infinity, farthest = -Infinity, count = 0;
        for (const mesh of meshes) {
            if (mesh.receiveShadow === false || mesh.material?.receiveShadow === false || mesh.material?.domain === "post") continue;
            if (mesh.isInstancedMesh && !mesh.count) continue;
            const geometryBounds = this.GetBounds(mesh.geometry);
            const bounds = mesh.isInstancedMesh ? mesh.GetLocalBounds(geometryBounds) : geometryBounds;
            const pad = 1 + (mesh.cullPadding ?? 0);
            const m = mesh.transform.GetMatrix(this.matrix);
            const cx = m[0] * bounds.x + m[4] * bounds.y + m[8] * bounds.z + m[12];
            const cy = m[1] * bounds.x + m[5] * bounds.y + m[9] * bounds.z + m[13];
            const cz = m[2] * bounds.x + m[6] * bounds.y + m[10] * bounds.z + m[14];
            const ex = (Math.abs(m[0]) * bounds.ex + Math.abs(m[4]) * bounds.ey + Math.abs(m[8]) * bounds.ez) * pad;
            const ey = (Math.abs(m[1]) * bounds.ex + Math.abs(m[5]) * bounds.ey + Math.abs(m[9]) * bounds.ez) * pad;
            const ez = (Math.abs(m[2]) * bounds.ex + Math.abs(m[6]) * bounds.ey + Math.abs(m[10]) * bounds.ez) * pad;
            let low = Infinity, high = -Infinity;
            for (let index = 0; index < 8; index++) {
                const x = index & 1 ? cx + ex : cx - ex, y = index & 2 ? cy + ey : cy - ey, z = index & 4 ? cz + ez : cz - ez;
                box[index * 3] = view[0] * x + view[4] * y + view[8] * z + view[12];
                box[index * 3 + 1] = view[1] * x + view[5] * y + view[9] * z + view[13];
                box[index * 3 + 2] = view[2] * x + view[6] * y + view[10] * z + view[14];
            }
            for (let face = 0; face < 24; face += 4) {
                let n = 4;
                for (let k = 0; k < 4; k++) {
                    const corner = BOX_FACES[face + k] * 3;
                    a[k * 3] = box[corner]; a[k * 3 + 1] = box[corner + 1]; a[k * 3 + 2] = box[corner + 2];
                }
                for (let plane = 0; plane < 24 && n; plane += 4) {
                    const pa = planes[plane], pb = planes[plane + 1], pc = planes[plane + 2], pd = planes[plane + 3];
                    let m2 = 0;
                    for (let k = 0; k < n; k++) {
                        const i = k * 3, j = ((k + 1) % n) * 3;
                        const di = pa * a[i] + pb * a[i + 1] + pc * a[i + 2] + pd;
                        const dj = pa * a[j] + pb * a[j + 1] + pc * a[j + 2] + pd;
                        if (di >= 0) { b[m2 * 3] = a[i]; b[m2 * 3 + 1] = a[i + 1]; b[m2 * 3 + 2] = a[i + 2]; m2++; }
                        if ((di >= 0) !== (dj >= 0)) {
                            const t = di / (di - dj);
                            b[m2 * 3] = a[i] + (a[j] - a[i]) * t; b[m2 * 3 + 1] = a[i + 1] + (a[j + 1] - a[i + 1]) * t; b[m2 * 3 + 2] = a[i + 2] + (a[j + 2] - a[i + 2]) * t; m2++;
                        }
                    }
                    const swap = a; a = b; b = swap; n = m2;
                }
                for (let k = 0; k < n; k++) { const depth = -a[k * 3 + 2]; if (depth < low) low = depth; if (depth > high) high = depth; }
            }
            for (let index = 0; index < 8; index++) {
                const x = corners[index * 3], y = corners[index * 3 + 1], z = corners[index * 3 + 2];
                if (Math.abs(x - cx) > ex || Math.abs(y - cy) > ey || Math.abs(z - cz) > ez) continue;
                const depth = index & 4 ? far : near;
                if (depth < low) low = depth; if (depth > high) high = depth;
            }
            if (!(low <= high)) continue;
            count++;
            if (low < nearest) nearest = low;
            if (high > farthest) farthest = high;
        }
        out.count = count;
        out.near = Math.max(nearest, near);
        out.far = Math.min(farthest, far);
        return out;
    }

    /**
     * The world bounding sphere of a mesh, as Build bounds it (the world AABB of its geometry or
     * drawn instances, grown by `cullPadding`; radius = half its diagonal). SC2-09 picks a mesh's
     * lights from it.
     * @param {Object} mesh - Mesh-like object (geometry, transform).
     * @param {Float64Array|number[]} [out] - [x, y, z, radius] to fill.
     * @returns {Float64Array|number[]} `out`.
     */
    WorldSphere(mesh, out = new Float64Array(4)) {
        const geometryBounds = this.GetBounds(mesh.geometry);
        const bounds = mesh.isInstancedMesh ? mesh.GetLocalBounds(geometryBounds) : geometryBounds;
        const pad = 1 + (mesh.cullPadding ?? 0);
        const m = mesh.transform.GetMatrix(this.matrix);
        out[0] = m[0] * bounds.x + m[4] * bounds.y + m[8] * bounds.z + m[12];
        out[1] = m[1] * bounds.x + m[5] * bounds.y + m[9] * bounds.z + m[13];
        out[2] = m[2] * bounds.x + m[6] * bounds.y + m[10] * bounds.z + m[14];
        const ex = Math.abs(m[0]) * bounds.ex + Math.abs(m[4]) * bounds.ey + Math.abs(m[8]) * bounds.ez;
        const ey = Math.abs(m[1]) * bounds.ex + Math.abs(m[5]) * bounds.ey + Math.abs(m[9]) * bounds.ez;
        const ez = Math.abs(m[2]) * bounds.ex + Math.abs(m[6]) * bounds.ey + Math.abs(m[10]) * bounds.ez;
        out[3] = Math.hypot(ex, ey, ez) * pad;
        return out;
    }

    /** True when the AABB (centre, half extents) lies entirely outside one of the six planes. */
    #outside(cx, cy, cz, ex, ey, ez) {
        const planes = this.planes;
        for (let p = 0; p < 24; p += 4) {
            const a = planes[p], b = planes[p + 1], c = planes[p + 2], d = planes[p + 3];
            if (a * cx + b * cy + c * cz + d + Math.abs(a) * ex + Math.abs(b) * ey + Math.abs(c) * ez < 0) return true;
        }
        return false;
    }

    GetBounds(geometry) {
        if (geometry.bounds && geometry.bounds.version === geometry.version) return geometry.bounds;
        const cached = this.bounds.get(geometry);
        if (cached?.version === geometry.version) return cached;
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        const values = geometry.positions;
        for (let offset = 0; offset < values.length; offset += 3) {
            minX = Math.min(minX, values[offset]); maxX = Math.max(maxX, values[offset]);
            minY = Math.min(minY, values[offset + 1]); maxY = Math.max(maxY, values[offset + 1]);
            minZ = Math.min(minZ, values[offset + 2]); maxZ = Math.max(maxZ, values[offset + 2]);
        }
        const bounds = { version: geometry.version, x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2,
            ex: (maxX - minX) / 2, ey: (maxY - minY) / 2, ez: (maxZ - minZ) / 2 };
        this.bounds.set(geometry, bounds); return bounds;
    }
}

/** The six faces of an AABB as corner quads (corner bits: 1 = +x, 2 = +y, 4 = +z). */
const BOX_FACES = Object.freeze([0, 2, 6, 4, 1, 3, 7, 5, 0, 1, 5, 4, 2, 3, 7, 6, 0, 1, 3, 2, 4, 5, 7, 6]);
const FrontToBack = (a, b) => a.depth - b.depth;
const BackToFront = (a, b) => b.depth - a.depth;
