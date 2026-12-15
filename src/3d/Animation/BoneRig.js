// @ts-check
import { Mat4 } from '../../core/Math/Mat4.js';
import { QuatMultiply, QuatNormalize, QuatSlerp } from '../../core/Animation/AnimationMath.js';

/**
 * A point in the pose's model space: `[x, y, z]`, a function returning one, or an object whose
 * position `ModelPosition` reads.
 * @typedef {ArrayLike<number>|(() => ArrayLike<number>|null)} IKTarget
 */
/**
 * Two-bone IK: rotates `root` and `mid` so the tip of `end` reaches `target` (law of cosines; the
 * chain bends in its current plane, turned towards `pole` when given). `weight` 0..1.
 * @typedef {{type: "twoBone", root: string, mid: string, end: string, target: IKTarget, pole?: IKTarget|null, weight?: number}} TwoBoneIK
 */
/**
 * Look-at: rotates `bone` so its local `axis` (default +Z) points at `target`. `weight` 0..1.
 * @typedef {{type: "lookAt", bone: string, target: IKTarget, axis?: number[], weight?: number}} LookAtIK
 */
/** @typedef {TwoBoneIK|LookAtIK} BoneConstraint */

/**
 * IK constraints and bone sockets over a `SkeletonPose` (a glTF model's `SkeletalAnimator`, or a
 * `Skeleton3D`). After animation writes the local pose: `Solve()` applies the constraints in
 * order (each starts from the animated pose of its bones, never from last frame's IK) and updates
 * the world matrices; `UpdateSockets()` moves the attached objects (`transform.matrix` = bone
 * world matrix × offset; the object's transform parent should be the model's root).
 */
export class BoneRig {
    /** @param {import('./SkeletonPose.js').SkeletonPose} pose */
    constructor(pose) {
        this.pose = pose;
        /** @type {(BoneConstraint & {indices: number[]})[]} */
        this.constraints = [];
        /** @type {{bone: number, object: any, offset: Float32Array|null}[]} */
        this.sockets = [];
        /** Per bone: the rotation IK wrote last (to tell it from a new animated value) and the animated one. */
        this.solved = new Map();
        this.v = new Float64Array(24);
        this.q = new Float64Array(24);
    }

    /** Index of a bone by name (-1: none). @param {string} name */
    Bone(name) {
        return this.pose.nodes.findIndex(node => node.name === name);
    }

    /** Adds an IK constraint (solved in the order added). @param {BoneConstraint} constraint */
    AddConstraint(constraint) {
        const names = constraint.type === 'twoBone' ? [constraint.root, constraint.mid, constraint.end] : [constraint.bone];
        const indices = names.map(name => {
            const index = this.Bone(name);
            if (index < 0) throw new Error(`BoneRig: no bone "${name}".`);
            return index;
        });
        if (constraint.type === 'twoBone' && (this.pose.parents[indices[1]] !== indices[0] || this.pose.parents[indices[2]] !== indices[1])) {
            throw new Error('BoneRig: a two-bone chain is root → mid → end (each the parent of the next).');
        }
        const entry = { ...constraint, indices };
        this.constraints.push(entry);
        return entry;
    }

    /** Removes every constraint. */
    ClearConstraints() {
        this.constraints.length = 0;
        this.solved.clear();
    }

    /**
     * Attaches an object (a Transform3D, a Mesh, a scene node `{ root }`) to a bone: it follows the
     * bone's model-space matrix times `offset` (a 4×4 matrix, or null).
     * @param {string} bone @param {any} object @param {ArrayLike<number>|null} [offset]
     */
    AttachToBone(bone, object, offset = null) {
        const index = this.Bone(bone);
        if (index < 0) throw new Error(`BoneRig: no bone "${bone}".`);
        this.sockets.push({ bone: index, object, offset: offset ? Float32Array.from(offset) : null });
        return this;
    }

    /** Detaches an object. @param {any} object */
    Detach(object) {
        this.sockets = this.sockets.filter(socket => socket.object !== object);
    }

    /** Solves the constraints on the current local pose and updates the world matrices. */
    Solve() {
        if (!this.constraints.length) return;
        const pose = this.pose;
        // Start from the animated pose: a rotation still equal to what IK wrote is restored.
        for (const constraint of this.constraints) {
            for (const index of constraint.indices) {
                const rotation = pose.local[index].rotation, entry = this.solved.get(index);
                if (entry && SameQuat(rotation, entry.ik)) for (let c = 0; c < 4; c++) rotation[c] = entry.fk[c];
            }
        }
        for (const constraint of this.constraints) {
            for (const index of constraint.indices) {
                let entry = this.solved.get(index);
                if (!entry) this.solved.set(index, entry = { fk: new Float64Array(4), ik: new Float64Array(4) });
                const rotation = pose.local[index].rotation;
                for (let c = 0; c < 4; c++) entry.fk[c] = rotation[c];
            }
        }
        pose.UpdateWorld();
        for (const constraint of this.constraints) {
            const weight = constraint.weight ?? 1;
            if (weight <= 0) continue;
            const target = ReadTarget(constraint.target);
            if (!target) continue;
            if (constraint.type === 'twoBone') this.#twoBone(constraint, target, weight);
            else this.#lookAt(constraint, target, weight);
            pose.UpdateWorld();
        }
        for (const constraint of this.constraints) {
            for (const index of constraint.indices) {
                const entry = this.solved.get(index), rotation = pose.local[index].rotation;
                for (let c = 0; c < 4; c++) entry.ik[c] = rotation[c];
            }
        }
    }

    /** Moves the attached objects to their bones. */
    UpdateSockets() {
        for (let i = 0; i < this.sockets.length; i++) {
            const socket = this.sockets[i];
            const transform = socket.object?.root ?? socket.object?.transform ?? socket.object;
            if (!transform) continue;
            const world = this.pose.world[socket.bone];
            transform.matrix ??= Mat4.create();
            if (socket.offset) Mat4.multiply(transform.matrix, world, socket.offset);
            else Mat4.copy(transform.matrix, world);
        }
    }

    /** Model-space position of a bone (its origin). @param {string|number} bone @param {number[]} [out] */
    BonePosition(bone, out = [0, 0, 0]) {
        const index = typeof bone === 'number' ? bone : this.Bone(bone);
        const world = this.pose.world[index];
        out[0] = world[12]; out[1] = world[13]; out[2] = world[14];
        return out;
    }

    /** @param {TwoBoneIK & {indices: number[]}} constraint @param {ArrayLike<number>} target @param {number} weight */
    #twoBone(constraint, target, weight) {
        const pose = this.pose, [a, b, c] = constraint.indices, v = this.v, q = this.q;
        const wa = pose.world[a], wb = pose.world[b], wc = pose.world[c];
        // v: 0 A, 3 B, 6 C, 9 T, 12 scratch.
        Set3(v, 0, wa[12], wa[13], wa[14]); Set3(v, 3, wb[12], wb[13], wb[14]); Set3(v, 6, wc[12], wc[13], wc[14]); Set3(v, 9, target[0], target[1], target[2]);
        const lab = Distance(v, 3, 0), lcb = Distance(v, 6, 3);
        const lat = Clamp(Distance(v, 9, 0), 1e-5, lab + lcb - 1e-5);
        const acab0 = Angle(v, 6, 0, 3, 0), babc0 = Angle(v, 0, 3, 6, 3), acat0 = Angle(v, 6, 0, 9, 0);
        const acab1 = Math.acos(Clamp((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat), -1, 1));
        const babc1 = Math.acos(Clamp((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb), -1, 1));
        // axis0: normal of the chain's plane (C-A × B-A); axis1: C-A × T-A.
        Cross(v, 15, v, 6, 0, v, 3, 0);
        if (!Normalize3(v, 15)) {
            // Straight chain: bend about an axis perpendicular to it (towards the pole when given).
            const pole = constraint.pole ? ReadTarget(constraint.pole) : null;
            if (pole) { Set3(v, 12, pole[0], pole[1], pole[2]); Cross(v, 15, v, 6, 0, v, 12, 0); }
            if (!pole || !Normalize3(v, 15)) { Set3(v, 12, 0, 0, 1); Cross(v, 15, v, 6, 0, v, 12, -1); if (!Normalize3(v, 15)) Set3(v, 15, 1, 0, 0); }
        }
        Cross(v, 18, v, 6, 0, v, 9, 0);
        const turn = Normalize3(v, 18);
        // q: 0 r0, 4 r1, 8 r2, 12 parent world rotation, 16 scratch.
        AxisAngle(q, 0, v, 15, acab1 - acab0);
        AxisAngle(q, 4, v, 15, babc1 - babc0);
        if (turn) AxisAngle(q, 8, v, 18, acat0); else Set4(q, 8, 0, 0, 0, 1);
        QuatMultiply(q, 8, q, 8, q, 0); // r2 · r0
        if (constraint.pole) this.#poleTwist(constraint, q);
        this.#rotateWorld(a, q, 8, weight);
        this.#rotateWorld(b, q, 4, weight);
    }

    /**
     * Turns the solved chain about A→T so the mid joint points to the pole: q[8] = twist · q[8].
     * @param {TwoBoneIK & {indices: number[]}} constraint @param {Float64Array} q
     */
    #poleTwist(constraint, q) {
        const pole = ReadTarget(/** @type {IKTarget} */ (constraint.pole));
        if (!pole) return;
        const v = this.v;
        // B' - A = R (B - A); n = T - A; project both onto the plane ⟂ n.
        Set3(v, 12, v[3] - v[0], v[4] - v[1], v[5] - v[2]);
        RotateVector(v, 12, q, 8);
        Set3(v, 21, v[9] - v[0], v[10] - v[1], v[11] - v[2]);
        if (!Normalize3(v, 21)) return;
        const px = pole[0] - v[0], py = pole[1] - v[1], pz = pole[2] - v[2];
        const bn = v[12] * v[21] + v[13] * v[22] + v[14] * v[23], pn = px * v[21] + py * v[22] + pz * v[23];
        const bx = v[12] - bn * v[21], by = v[13] - bn * v[22], bz = v[14] - bn * v[23];
        const qx = px - pn * v[21], qy = py - pn * v[22], qz = pz - pn * v[23];
        if (Math.sqrt(bx * bx + by * by + bz * bz) < 1e-6 || Math.sqrt(qx * qx + qy * qy + qz * qz) < 1e-6) return;
        const cx = by * qz - bz * qy, cy = bz * qx - bx * qz, cz = bx * qy - by * qx;
        const angle = Math.atan2(cx * v[21] + cy * v[22] + cz * v[23], bx * qx + by * qy + bz * qz);
        AxisAngle(q, 16, v, 21, angle);
        QuatMultiply(q, 8, q, 16, q, 8);
    }

    /** @param {LookAtIK & {indices: number[]}} constraint @param {ArrayLike<number>} target @param {number} weight */
    #lookAt(constraint, target, weight) {
        const [bone] = constraint.indices, world = this.pose.world[bone], v = this.v, q = this.q;
        const axis = constraint.axis ?? [0, 0, 1];
        // Current axis in model space (rotation part of the world matrix), and the wanted one.
        Set3(v, 0, world[0] * axis[0] + world[4] * axis[1] + world[8] * axis[2], world[1] * axis[0] + world[5] * axis[1] + world[9] * axis[2], world[2] * axis[0] + world[6] * axis[1] + world[10] * axis[2]);
        Set3(v, 3, target[0] - world[12], target[1] - world[13], target[2] - world[14]);
        if (!Normalize3(v, 0) || !Normalize3(v, 3)) return;
        Cross(v, 6, v, 0, -1, v, 3, -1);
        const dot = Clamp(v[0] * v[3] + v[1] * v[4] + v[2] * v[5], -1, 1);
        if (!Normalize3(v, 6)) {
            if (dot > 0) return;
            Set3(v, 6, Math.abs(v[0]) < 0.9 ? 1 : 0, Math.abs(v[0]) < 0.9 ? 0 : 1, 0);
            Cross(v, 6, v, 0, -1, v, 6, -1);
            Normalize3(v, 6);
        }
        AxisAngle(q, 0, v, 6, Math.acos(dot));
        this.#rotateWorld(bone, q, 0, weight);
    }

    /**
     * Applies a model-space rotation R (q[o]) to a bone: L' = P⁻¹ · R · P · L (P: the parent's
     * world rotation), scaled by `weight` from identity.
     * @param {number} bone @param {Float64Array} q @param {number} o @param {number} weight
     */
    #rotateWorld(bone, q, o, weight) {
        const pose = this.pose, parent = pose.parents[bone];
        if (weight < 1) { Set4(q, 20, 0, 0, 0, 1); QuatSlerp(q, o, q, 20, q, o, weight); }
        if (parent >= 0) MatrixRotation(q, 12, pose.world[parent]); else Set4(q, 12, 0, 0, 0, 1);
        // R' = P⁻¹ R P
        QuatMultiply(q, 16, q, o, q, 12);
        Set4(q, 20, -q[12], -q[13], -q[14], q[15]);
        QuatMultiply(q, 16, q, 20, q, 16);
        const rotation = pose.local[bone].rotation;
        QuatMultiply(rotation, 0, q, 16, rotation, 0);
        QuatNormalize(rotation, 0);
    }
}

/** @param {IKTarget|null|undefined} target @returns {ArrayLike<number>|null} */
function ReadTarget(target) {
    if (!target) return null;
    const value = typeof target === 'function' ? target() : target;
    return value && value.length >= 3 ? value : null;
}

/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b */
function SameQuat(a, b) {
    return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[2] - b[2]) < 1e-6 && Math.abs(a[3] - b[3]) < 1e-6;
}

/** @param {number} x @param {number} low @param {number} high */
function Clamp(x, low, high) { return x < low ? low : x > high ? high : x; }
/** @param {Float64Array} v @param {number} o @param {number} x @param {number} y @param {number} z */
function Set3(v, o, x, y, z) { v[o] = x; v[o + 1] = y; v[o + 2] = z; }
/** @param {{[i:number]:number}} q @param {number} o @param {number} x @param {number} y @param {number} z @param {number} w */
function Set4(q, o, x, y, z, w) { q[o] = x; q[o + 1] = y; q[o + 2] = z; q[o + 3] = w; }
/** |v[a] − v[b]|. @param {Float64Array} v @param {number} a @param {number} b */
function Distance(v, a, b) { return Math.sqrt((v[a] - v[b]) * (v[a] - v[b]) + (v[a + 1] - v[b + 1]) * (v[a + 1] - v[b + 1]) + (v[a + 2] - v[b + 2]) * (v[a + 2] - v[b + 2])); }
/** Angle between v[a]−v[ao] and v[b]−v[bo]. @param {Float64Array} v @param {number} a @param {number} ao @param {number} b @param {number} bo */
function Angle(v, a, ao, b, bo) {
    const x1 = v[a] - v[ao], y1 = v[a + 1] - v[ao + 1], z1 = v[a + 2] - v[ao + 2];
    const x2 = v[b] - v[bo], y2 = v[b + 1] - v[bo + 1], z2 = v[b + 2] - v[bo + 2];
    const length = Math.sqrt(x1 * x1 + y1 * y1 + z1 * z1) * Math.sqrt(x2 * x2 + y2 * y2 + z2 * z2);
    return length > 1e-12 ? Math.acos(Clamp((x1 * x2 + y1 * y2 + z1 * z2) / length, -1, 1)) : 0;
}
/**
 * out[o] = (a[ai] − a[ao]) × (b[bi] − b[bo]) (an origin of -1: the vector itself).
 * @param {Float64Array} out @param {number} o @param {Float64Array} a @param {number} ai @param {number} ao @param {Float64Array} b @param {number} bi @param {number} bo
 */
function Cross(out, o, a, ai, ao, b, bi, bo) {
    const x1 = a[ai] - (ao < 0 ? 0 : a[ao]), y1 = a[ai + 1] - (ao < 0 ? 0 : a[ao + 1]), z1 = a[ai + 2] - (ao < 0 ? 0 : a[ao + 2]);
    const x2 = b[bi] - (bo < 0 ? 0 : b[bo]), y2 = b[bi + 1] - (bo < 0 ? 0 : b[bo + 1]), z2 = b[bi + 2] - (bo < 0 ? 0 : b[bo + 2]);
    Set3(out, o, y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2);
}
/** Normalizes v[o..o+2]; false when it is (nearly) zero. @param {Float64Array} v @param {number} o */
function Normalize3(v, o) {
    const length = Math.sqrt(v[o] * v[o] + (v[o + 1]) * (v[o + 1]) + (v[o + 2]) * (v[o + 2]));
    if (length < 1e-9) return false;
    v[o] /= length; v[o + 1] /= length; v[o + 2] /= length;
    return true;
}
/** @param {Float64Array} q @param {number} o @param {Float64Array} v @param {number} axis @param {number} angle */
function AxisAngle(q, o, v, axis, angle) {
    const s = Math.sin(angle / 2);
    Set4(q, o, v[axis] * s, v[axis + 1] * s, v[axis + 2] * s, Math.cos(angle / 2));
}
/** Rotates v[o..o+2] by the quaternion q[qo]. @param {Float64Array} v @param {number} o @param {Float64Array} q @param {number} qo */
function RotateVector(v, o, q, qo) {
    const x = v[o], y = v[o + 1], z = v[o + 2], qx = q[qo], qy = q[qo + 1], qz = q[qo + 2], qw = q[qo + 3];
    const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
    Set3(v, o, ix * qw + iw * -qx + iy * -qz - iz * -qy, iy * qw + iw * -qy + iz * -qx - ix * -qz, iz * qw + iw * -qz + ix * -qy - iy * -qx);
}
/** Rotation quaternion of a matrix's upper 3×3 (columns normalized: scale removed). @param {Float64Array} q @param {number} o @param {ArrayLike<number>} m */
function MatrixRotation(q, o, m) {
    const sx = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]) || 1, sy = Math.sqrt(m[4] * m[4] + m[5] * m[5] + m[6] * m[6]) || 1, sz = Math.sqrt(m[8] * m[8] + m[9] * m[9] + m[10] * m[10]) || 1;
    const m00 = m[0] / sx, m01 = m[4] / sy, m02 = m[8] / sz, m10 = m[1] / sx, m11 = m[5] / sy, m12 = m[9] / sz, m20 = m[2] / sx, m21 = m[6] / sy, m22 = m[10] / sz;
    const trace = m00 + m11 + m22;
    if (trace > 0) {
        const s = 0.5 / Math.sqrt(trace + 1);
        Set4(q, o, (m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s);
    } else if (m00 > m11 && m00 > m22) {
        const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
        Set4(q, o, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
    } else if (m11 > m22) {
        const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
        Set4(q, o, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
    } else {
        const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
        Set4(q, o, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
    }
    QuatNormalize(q, o);
}
