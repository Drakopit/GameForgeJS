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
     * @returns {Object[]} The meshes to draw, in draw order (`out` when given).
     */
    Build(objects, camera, out = []) {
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
        for (const mesh of objects) {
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

const FrontToBack = (a, b) => a.depth - b.depth;
const BackToFront = (a, b) => b.depth - a.depth;
