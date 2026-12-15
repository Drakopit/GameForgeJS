import { PbdColliders } from "./PbdColliders.js";

/** Distance constraint kinds (`AddDistance`): how a constraint is counted and drawn. */
export const PBD_DISTANCE_KINDS = Object.freeze({ stretch: 0, shear: 1, bend: 2 });

/** Distance constraint flags. */
const BROKEN = 1, TEARABLE = 2;

/**
 * A contact: pushes the particle at `o` out along the normal by `depth`, then removes its
 * tangential motion relative to the surface (moving by m this substep) up to μ·depth (Coulomb:
 * all of it while it is smaller, static friction).
 * @param {Float64Array} x @param {Float64Array} p @param {number} o
 * @param {number} nx @param {number} ny @param {number} nz @param {number} depth
 * @param {number} mx @param {number} my @param {number} mz @param {number} mu
 */
function respond(x, p, o, nx, ny, nz, depth, mx, my, mz, mu) {
    x[o] += nx * depth; x[o + 1] += ny * depth; x[o + 2] += nz * depth;
    if (mu <= 0) return;
    const ux = x[o] - p[o] - mx, uy = x[o + 1] - p[o + 1] - my, uz = x[o + 2] - p[o + 2] - mz;
    const un = ux * nx + uy * ny + uz * nz;
    const tx = ux - un * nx, ty = uy - un * ny, tz = uz - un * nz;
    const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
    if (tl <= 1e-14) return;
    const f = tl < mu * depth ? 1 : (mu * depth) / tl;
    x[o] -= tx * f; x[o + 1] -= ty * f; x[o + 2] -= tz * f;
}

/** @param {any} array @param {number} size */
function grow(array, size) {
    const next = new array.constructor(size);
    next.set(array.length <= size ? array : array.subarray(0, size));
    return next;
}

/**
 * Extended position-based dynamics (XPBD, Macklin et al. 2016) with small substeps (Macklin et al.
 * 2019): the zero-dependency core of PHY-01's cloth, ropes and hair, in 3D or in 2D (z = 0).
 *
 * Particles (`AddParticle`) carry a position, a velocity and an inverse mass (0 = kinematic: only
 * attachments move it). Constraints, each with a compliance (inverse stiffness, m/N; 0 = rigid):
 * - distance (`AddDistance`): stretch, shear and bending (the distance across two edges);
 *   optionally tearable (`tearFactor`);
 * - volume (`AddVolume`): the volume enclosed by a closed set of triangles (pressure);
 * - attachment (`AddAttachment`): a particle held at a target point (a bone, a node, a skinned
 *   vertex) set each fixed step, either pinned (inverse mass 0) or soft, or kept within a
 *   distance of it (a motion constraint, "max distance");
 * - tether (`AddTether`): a long-range attachment, a particle kept within a length of an anchor
 *   particle (no stretching of long hanging cloth or ropes at low iteration counts);
 * - follow-the-leader chains (`AddChain`, Müller 2012, DFTL): strands whose segment lengths are
 *   restored from the root outwards each substep (exact inextensibility for hair).
 * Collisions: the shapes of `colliders` (`PbdColliders`: planes, spheres, capsules, boxes and
 * custom shapes such as triangle meshes), with friction and the shapes' own motion, and optionally
 * self-collision between particles (a spatial hash, `selfCollision`).
 * Forces: gravity, air drag towards the wind (`drag`), aerodynamic lift and drag on triangles
 * (`lift`), wind gusts (`gust`, a deterministic travelling wave seeded by `seed`), damping.
 *
 * Time: `Step(dt)` runs whole fixed steps of `fixedStep` (1/60 s by default, the engine's
 * OnFixedUpdate rate), each split in `substeps`, and keeps the remainder (`alpha` interpolates a
 * render between the last two steps, `Interpolate`). The same particles, constraints and sequence
 * of `Step` calls give a bit-identical state (no randomness, fixed order).
 *
 * The steady state allocates nothing: every array is typed and sized while the system is built.
 *
 * @example
 * const solver = new PbdSolver({ substeps: 8 });
 * const a = solver.AddParticle(0, 2, 0, 0), b = solver.AddParticle(0.5, 2, 0, 1);
 * solver.AddDistance(a, b);
 * solver.Step(1 / 60);
 */
export class PbdSolver {
    /**
     * @param {Object} [options]
     * @param {number[]} [options.gravity=[0,-9.81,0]] - Acceleration (m/s²).
     * @param {number} [options.fixedStep=1/60] - Seconds per fixed step.
     * @param {number} [options.substeps=8] - Substeps per fixed step.
     * @param {number} [options.iterations=1] - Constraint passes per substep.
     * @param {number} [options.maxSteps=8] - Most fixed steps per `Step` (a longer frame drops the rest).
     * @param {number} [options.damping=0.05] - Velocity lost per second (fraction).
     * @param {number} [options.drag=0] - Air drag towards the wind velocity (1/s), per particle.
     * @param {number} [options.lift=0] - Aerodynamic coefficient of triangles (kg/m³: ½ ρ C).
     * @param {number[]} [options.wind=[0,0,0]] - Wind velocity (m/s).
     * @param {number} [options.gust=0] - Gust strength: share of the wind that varies in waves.
     * @param {number} [options.gustFrequency=0.6] - Gust waves per second.
     * @param {number} [options.seed=1] - Seed of the gust phases.
     * @param {number} [options.friction=0.3] - Friction of particles against colliders (combined with each collider's: their geometric mean).
     * @param {number} [options.maxSpeed=60] - Speed clamp (m/s) after each substep.
     * @param {boolean} [options.selfCollision=false] - Particles collide with each other.
     * @param {number} [options.selfThickness=0.02] - Closest two particles may get (self-collision).
     * @param {number} [options.selfFriction=0.2] - Tangential velocity lost on self contact (0..1).
     * @param {number} [options.tearFactor=0] - Tearable stretch constraints break past this × rest length (0 = never).
     * @param {number} [options.ftlDamping=0.9] - Follow-the-leader velocity correction (DFTL s_damping).
     */
    constructor({
        gravity = [0, -9.81, 0], fixedStep = 1 / 60, substeps = 8, iterations = 1, maxSteps = 8, damping = 0.05,
        drag = 0, lift = 0, wind = [0, 0, 0], gust = 0, gustFrequency = 0.6, seed = 1, friction = 0.3, maxSpeed = 60,
        selfCollision = false, selfThickness = 0.02, selfFriction = 0.2, tearFactor = 0, ftlDamping = 0.9,
    } = {}) {
        this.gravity = Float64Array.from([gravity[0] ?? 0, gravity[1] ?? 0, gravity[2] ?? 0]);
        this.fixedStep = Number(fixedStep) > 0 ? Number(fixedStep) : 1 / 60;
        this.substeps = Math.max(1, Math.trunc(Number(substeps) || 1));
        this.iterations = Math.max(1, Math.trunc(Number(iterations) || 1));
        this.maxSteps = Math.max(1, Math.trunc(Number(maxSteps) || 1));
        this.damping = Math.max(0, Number(damping) || 0);
        this.drag = Math.max(0, Number(drag) || 0);
        this.lift = Math.max(0, Number(lift) || 0);
        this.wind = Float64Array.from([wind[0] ?? 0, wind[1] ?? 0, wind[2] ?? 0]);
        this.gust = Math.max(0, Number(gust) || 0);
        this.gustFrequency = Math.max(0, Number(gustFrequency) || 0);
        this.seed = Math.trunc(Number(seed) || 0);
        this.friction = Math.max(0, Number(friction) || 0);
        this.maxSpeed = Math.max(0, Number(maxSpeed) || 0);
        this.selfCollision = Boolean(selfCollision);
        this.selfThickness = Math.max(1e-4, Number(selfThickness) || 0);
        this.selfFriction = Math.min(1, Math.max(0, Number(selfFriction) || 0));
        this.tearFactor = Math.max(0, Number(tearFactor) || 0);
        this.ftlDamping = Math.min(1, Math.max(0, Number(ftlDamping) || 0));
        /** Collision shapes (filled by the game or `PbdColliders3D` each step). */
        this.colliders = new PbdColliders();
        /** @type {((h: number, solver: PbdSolver) => void)|null} Runs before each fixed step (set targets, colliders, wind). */
        this.beforeStep = null;
        /** @type {((h: number, solver: PbdSolver) => void)|null} Runs after each fixed step (read results, push bodies). */
        this.afterStep = null;
        /** Fixed steps simulated. */
        this.steps = 0;
        /** Simulated seconds. */
        this.time = 0;
        /** Time not yet simulated (less than a fixed step). */
        this.accumulator = 0;
        /** Stretch constraints broken so far (tearing). */
        this.torn = 0;
        /** Particles in contact with a collider during the last step. */
        this.contacts = 0;
        /** Self-collision pairs found in the last step. */
        this.selfPairs = 0;

        this.count = 0;
        this.#ParticleArrays(16);
        this.distanceCount = 0;
        this.#DistanceArrays(16);
        this.attachmentCount = 0;
        this.#AttachmentArrays(4);
        this.tetherCount = 0;
        this.tI = new Int32Array(4); this.tA = new Int32Array(4); this.tLength = new Float64Array(4);
        this.triangleCount = 0;
        this.triangles = new Int32Array(12);
        /** @type {Array<{ start: number, count: number, rest: number, pressure: number, compliance: number, lambda: number }>} */
        this.volumes = [];
        this.chainCount = 0;
        this.chainStart = new Int32Array(4); this.chainLength = new Int32Array(4);
        /** Indices of stretch constraints broken in the last step (`brokenCount` of them). */
        this.broken = new Int32Array(16);
        this.brokenCount = 0;
        // Scratch (sized by Prepare).
        this.#query = new Float64Array(7);
        this.#active = new Int32Array(8);
    }

    #query;
    #active;
    /** This step's substep length and the substep's end as a fraction of the step (fields: no boxed arguments). */
    #scalars = new Float64Array(4);
    #prepared = -1;

    #ParticleArrays(capacity) {
        const n = capacity;
        if (!this.x) {
            /** Positions (xyz per particle). */
            this.x = new Float64Array(n * 3);
            /** Positions at the start of the current substep. */
            this.p = new Float64Array(n * 3);
            /** Velocities. */
            this.v = new Float64Array(n * 3);
            /** Inverse masses (0 = kinematic). */
            this.w = new Float64Array(n);
            /** Collision radius of each particle. */
            this.radius = new Float64Array(n);
            /** Rest positions (self-collision skips pairs closer than `selfThickness` at rest). */
            this.rest = new Float64Array(n * 3);
            /** Positions at the start of the last fixed step (`Interpolate`). */
            this.start = new Float64Array(n * 3);
            /** 1 = collides with `colliders`. */
            this.collide = new Uint8Array(n);
            /** Per-particle acceleration of this fixed step (gravity, wind). */
            this.accel = new Float64Array(n * 3);
            /** Wind velocity at each particle this step. */
            this.windAt = new Float64Array(n * 3);
            /** Follow-the-leader: rest length to the previous particle of its chain (0 = not in a chain). */
            this.ftlRest = new Float64Array(n);
            /** Follow-the-leader: this substep's correction of each particle. */
            this.ftlCorrection = new Float64Array(n * 3);
            /** Previous particle in its chain, or -1. */
            this.ftlParent = new Int32Array(n).fill(-1);
            return;
        }
        for (const key of ["x", "p", "v", "rest", "start", "accel", "windAt", "ftlCorrection"]) this[key] = grow(this[key], n * 3);
        for (const key of ["w", "radius", "collide", "ftlRest"]) this[key] = grow(this[key], n);
        const parent = new Int32Array(n).fill(-1);
        parent.set(this.ftlParent.subarray(0, Math.min(n, this.ftlParent.length)));
        this.ftlParent = parent;
    }

    #DistanceArrays(capacity) {
        const n = capacity;
        if (!this.dI) {
            this.dI = new Int32Array(n); this.dJ = new Int32Array(n);
            this.dRest = new Float64Array(n); this.dCompliance = new Float64Array(n); this.dLambda = new Float64Array(n);
            this.dKind = new Uint8Array(n); this.dFlags = new Uint8Array(n);
            /** Slot (storage position) of each constraint: `Prepare` reorders the slots in independent batches. */
            this.dSlot = new Int32Array(n);
            /** Constraint of each slot. */
            this.dPublic = new Int32Array(n);
            /** Per slot: 1 / (wi + wj + compliance / h²) of this step's substeps (0: both kinematic). */
            this.dInverse = new Float64Array(n);
            return;
        }
        for (const key of ["dI", "dJ", "dRest", "dCompliance", "dLambda", "dKind", "dFlags", "dSlot", "dPublic", "dInverse"]) this[key] = grow(this[key], n);
    }

    #AttachmentArrays(capacity) {
        const n = capacity;
        if (!this.aI) {
            this.aI = new Int32Array(n);
            /** Target at the end of the fixed step. */
            this.aTarget = new Float64Array(n * 3);
            /** Target at its start. */
            this.aPrev = new Float64Array(n * 3);
            this.aCompliance = new Float64Array(n);
            /** > 0: a motion constraint (kept within this distance of the target). */
            this.aMax = new Float64Array(n);
            this.aLambda = new Float64Array(n);
            /** 0 = disabled. */
            this.aEnabled = new Uint8Array(n);
            this.aSeen = new Uint8Array(n);
            return;
        }
        for (const key of ["aTarget", "aPrev"]) this[key] = grow(this[key], n * 3);
        for (const key of ["aI", "aCompliance", "aMax", "aLambda", "aEnabled", "aSeen"]) this[key] = grow(this[key], n);
    }

    /**
     * Adds a particle.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [invMass=1] - 1 / mass (kg⁻¹); 0 = kinematic.
     * @param {number} [radius=0.01] - Collision radius (m).
     * @returns {number} Its index.
     */
    AddParticle(x, y, z, invMass = 1, radius = 0.01) {
        if (this.count === this.w.length) this.#ParticleArrays(this.w.length * 2);
        const i = this.count++, o = i * 3;
        this.x[o] = x; this.x[o + 1] = y; this.x[o + 2] = z;
        this.p.set(this.x.subarray(o, o + 3), o);
        this.rest.set(this.x.subarray(o, o + 3), o);
        this.start.set(this.x.subarray(o, o + 3), o);
        this.v[o] = this.v[o + 1] = this.v[o + 2] = 0;
        this.w[i] = Math.max(0, Number(invMass) || 0);
        this.radius[i] = Math.max(0, Number(radius) || 0);
        this.collide[i] = 1;
        return i;
    }

    /**
     * Adds a distance constraint between two particles.
     * @param {number} i @param {number} j
     * @param {number} [compliance=0] - Inverse stiffness (m/N).
     * @param {number} [rest=-1] - Rest length (< 0: the current distance).
     * @param {number} [kind=0] - `PBD_DISTANCE_KINDS` (0 stretch, 1 shear, 2 bend).
     * @param {boolean} [tearable=false] - May break past `tearFactor` × rest.
     * @returns {number}
     */
    AddDistance(i, j, compliance = 0, rest = -1, kind = 0, tearable = false) {
        if (this.distanceCount === this.dI.length) this.#DistanceArrays(this.dI.length * 2);
        const c = this.distanceCount++, x = this.x;
        this.dSlot[c] = c; this.dPublic[c] = c;
        this.dI[c] = i; this.dJ[c] = j;
        this.dRest[c] = rest >= 0 ? rest : Math.hypot(x[i * 3] - x[j * 3], x[i * 3 + 1] - x[j * 3 + 1], x[i * 3 + 2] - x[j * 3 + 2]);
        this.dCompliance[c] = Math.max(0, Number(compliance) || 0);
        this.dKind[c] = kind;
        this.dFlags[c] = tearable ? TEARABLE : 0;
        return c;
    }

    /**
     * Holds a particle at a target point (set it with `SetAttachmentTarget` each fixed step). A
     * kinematic particle (inverse mass 0) is moved there; a dynamic one is pulled there with the
     * compliance, or (`maxDistance` > 0) kept within that distance of it.
     * @param {number} i
     * @param {number} x @param {number} y @param {number} z - Initial target.
     * @param {number} [compliance=0]
     * @param {number} [maxDistance=0]
     * @returns {number}
     */
    AddAttachment(i, x, y, z, compliance = 0, maxDistance = 0) {
        if (this.attachmentCount === this.aI.length) this.#AttachmentArrays(this.aI.length * 2);
        const a = this.attachmentCount++;
        this.aI[a] = i;
        this.aTarget[a * 3] = x; this.aTarget[a * 3 + 1] = y; this.aTarget[a * 3 + 2] = z;
        this.aPrev.set(this.aTarget.subarray(a * 3, a * 3 + 3), a * 3);
        this.aCompliance[a] = Math.max(0, Number(compliance) || 0);
        this.aMax[a] = Math.max(0, Number(maxDistance) || 0);
        this.aEnabled[a] = 1;
        this.aSeen[a] = 1;
        return a;
    }

    /**
     * Moves an attachment's target (where it is at the end of the next fixed step; the substeps go
     * there from the last target). Call from `beforeStep`.
     * @param {number} a @param {number} x @param {number} y @param {number} z
     */
    SetAttachmentTarget(a, x, y, z) {
        const o = a * 3, t = this.aTarget;
        t[o] = x; t[o + 1] = y; t[o + 2] = z;
        if (!this.aSeen[a]) { this.aPrev[o] = x; this.aPrev[o + 1] = y; this.aPrev[o + 2] = z; this.aSeen[a] = 1; }
    }

    /**
     * Keeps a particle within `length` of an anchor particle (a long-range attachment: unilateral,
     * only the particle moves).
     * @param {number} i @param {number} anchor
     * @param {number} [length=-1] - (< 0: the current distance).
     * @returns {number}
     */
    AddTether(i, anchor, length = -1) {
        if (this.tetherCount === this.tI.length) {
            const n = this.tI.length * 2;
            this.tI = grow(this.tI, n); this.tA = grow(this.tA, n); this.tLength = grow(this.tLength, n);
        }
        const t = this.tetherCount++, x = this.x;
        this.tI[t] = i; this.tA[t] = anchor;
        this.tLength[t] = length >= 0 ? length : Math.hypot(x[i * 3] - x[anchor * 3], x[i * 3 + 1] - x[anchor * 3 + 1], x[i * 3 + 2] - x[anchor * 3 + 2]);
        return t;
    }

    /**
     * Adds a triangle (wind lift, normals, volumes).
     * @param {number} a @param {number} b @param {number} c
     * @returns {number}
     */
    AddTriangle(a, b, c) {
        if ((this.triangleCount + 1) * 3 > this.triangles.length) this.triangles = grow(this.triangles, this.triangles.length * 2);
        const t = this.triangleCount++;
        this.triangles[t * 3] = a; this.triangles[t * 3 + 1] = b; this.triangles[t * 3 + 2] = c;
        return t;
    }

    /**
     * Keeps the volume enclosed by a closed, outward-wound run of triangles at `pressure` × its
     * current volume.
     * @param {number} start - First triangle. @param {number} count - Triangles.
     * @param {number} [pressure=1] @param {number} [compliance=0]
     * @returns {number}
     */
    AddVolume(start, count, pressure = 1, compliance = 0) {
        const volume = { start, count, rest: 0, lambda: 0, pressure: Math.max(0, Number(pressure) || 0), compliance: Math.max(0, Number(compliance) || 0) };
        volume.rest = this.Volume(volume);
        this.volumes.push(volume);
        return this.volumes.length - 1;
    }

    /**
     * Makes particles first..first+count-1 a follow-the-leader chain (a strand from its root):
     * each substep restores every segment's length from the root outwards.
     * @param {number} first @param {number} count
     * @returns {number}
     */
    AddChain(first, count) {
        if (this.chainCount === this.chainStart.length) {
            this.chainStart = grow(this.chainStart, this.chainStart.length * 2);
            this.chainLength = grow(this.chainLength, this.chainLength.length * 2);
        }
        const c = this.chainCount++;
        this.chainStart[c] = first; this.chainLength[c] = count;
        const x = this.x;
        for (let k = 1; k < count; k++) {
            const i = first + k, j = i - 1;
            this.ftlRest[i] = Math.hypot(x[i * 3] - x[j * 3], x[i * 3 + 1] - x[j * 3 + 1], x[i * 3 + 2] - x[j * 3 + 2]);
            this.ftlParent[i] = j;
        }
        return c;
    }

    /** The volume enclosed by a volume constraint's triangles. @param {{ start: number, count: number }} volume */
    Volume(volume) {
        const x = this.x, t = this.triangles;
        let sum = 0;
        for (let k = volume.start; k < volume.start + volume.count; k++) {
            const a = t[k * 3] * 3, b = t[k * 3 + 1] * 3, c = t[k * 3 + 2] * 3;
            sum += x[a] * (x[b + 1] * x[c + 2] - x[b + 2] * x[c + 1])
                + x[a + 1] * (x[b + 2] * x[c] - x[b] * x[c + 2])
                + x[a + 2] * (x[b] * x[c + 1] - x[b + 1] * x[c]);
        }
        return sum / 6;
    }

    /** Sizes the scratch arrays for the current system (done by the first step; call after adding to it later). */
    Prepare() {
        const n = Math.max(1, this.count);
        if (this.volumes.length) this.#gradient = new Float64Array(n * 3);
        if (this.selfCollision) {
            this.#hashSize = Math.max(16, 2 * n);
            this.#cellStart = new Int32Array(this.#hashSize + 1);
            this.#cellEntries = new Int32Array(n);
            this.#cells = new Int32Array(n * 3);
            this.#slots = new Int32Array(n);
            this.#pairs = new Int32Array(Math.max(64, n * 16) * 2);
        }
        if (this.broken.length < this.distanceCount) this.broken = new Int32Array(this.distanceCount);
        this.#Reorder();
        const m = this.distanceCount;
        this.#pair = new Int32Array(m * 2);
        for (let c = 0; c < m; c++) { this.#pair[c * 2] = this.dI[c] * 3; this.#pair[c * 2 + 1] = this.dJ[c] * 3; }
        this.#pack = new Float64Array(m * 3);
        this.#touched = new Uint8Array(Math.max(1, this.count));
        this.#prepared = this.count * 7 + this.distanceCount * 3 + this.volumes.length + (this.selfCollision ? 1 : 0);
    }

    /**
     * Orders the distance constraints in batches that share no particle (greedy colouring, in
     * creation order within a batch): consecutive projections do not wait on each other's writes,
     * which is about twice as fast as creation order on a CPU. Deterministic.
     */
    #Reorder() {
        const m = this.distanceCount;
        if (m < 2) return;
        const used = new Uint32Array(this.count * 2);
        const color = new Uint8Array(m);
        const counts = new Int32Array(65);
        for (let c = 0; c < m; c++) {
            const i = this.dI[c], j = this.dJ[c];
            const lo = used[i * 2] | used[j * 2], hi = used[i * 2 + 1] | used[j * 2 + 1];
            let k = 64;
            if (lo !== 0xFFFFFFFF) k = 31 - Math.clz32(~lo & (lo + 1));
            else if (hi !== 0xFFFFFFFF) k = 32 + 31 - Math.clz32(~hi & (hi + 1));
            color[c] = k;
            counts[k]++;
            if (k < 32) { used[i * 2] |= 1 << k; used[j * 2] |= 1 << k; }
            else if (k < 64) { used[i * 2 + 1] |= 1 << (k - 32); used[j * 2 + 1] |= 1 << (k - 32); }
        }
        const start = new Int32Array(66);
        for (let k = 0; k < 65; k++) start[k + 1] = start[k] + counts[k];
        const order = new Int32Array(m);
        for (let c = 0; c < m; c++) order[start[color[c]]++] = c;
        let identity = true;
        for (let c = 0; c < m; c++) if (order[c] !== c) { identity = false; break; }
        if (identity) return;
        for (const key of ["dI", "dJ", "dRest", "dCompliance", "dLambda", "dKind", "dFlags", "dPublic"]) {
            const array = this[key], copy = array.slice(0, m);
            for (let c = 0; c < m; c++) array[c] = copy[order[c]];
        }
        for (let c = 0; c < m; c++) this.dSlot[this.dPublic[c]] = c;
    }

    /** Per slot: the particles' offsets (i·3, j·3), interleaved (the fast pass). */
    #pair = new Int32Array(0);
    /** Per slot: rest length and the two particles' shares wi·d, wj·d of this step, interleaved. */
    #pack = new Float64Array(0);
    /** Particles that touched a collider in the last substep. */
    #touched = new Uint8Array(0);
    #gradient = new Float64Array(0);
    #hashSize = 0;
    #cellStart = new Int32Array(0);
    #cellEntries = new Int32Array(0);
    #cells = new Int32Array(0);
    #slots = new Int32Array(0);
    #pairs = new Int32Array(0);

    /** Fraction of a fixed step simulated past the last one (render interpolation). */
    get alpha() {
        return Math.min(1, this.accumulator / this.fixedStep);
    }

    /**
     * Advances by `dt` seconds in whole fixed steps (at most `maxSteps`), keeping the rest.
     * @param {number} dt
     * @returns {number} Fixed steps simulated.
     */
    Step(dt) {
        const h = this.fixedStep;
        this.accumulator += Number(dt) > 0 ? Number(dt) : 0;
        let steps = 0;
        while (this.accumulator >= h * (1 - 1e-9) && steps < this.maxSteps) {
            this.Simulate();
            this.accumulator = Math.max(0, this.accumulator - h);
            steps++;
        }
        if (steps === this.maxSteps && this.accumulator >= h) this.accumulator %= h;
        return steps;
    }

    /** One fixed step of `fixedStep` seconds. */
    Simulate() {
        const h = this.fixedStep;
        if (this.#prepared !== this.count * 7 + this.distanceCount * 3 + this.volumes.length + (this.selfCollision ? 1 : 0)) this.Prepare();
        this.colliders.BeginStep();
        for (let a = 0; a < this.attachmentCount; a++) {
            const o = a * 3;
            this.aPrev[o] = this.aTarget[o]; this.aPrev[o + 1] = this.aTarget[o + 1]; this.aPrev[o + 2] = this.aTarget[o + 2];
        }
        this.beforeStep?.(h, this);
        const n = this.count;
        this.start.set(this.x);
        this.brokenCount = 0;
        this.contacts = 0;
        this.#Forces();
        const active = this.#ActiveColliders(h);
        if (this.selfCollision) this.#FindPairs(h);
        const S = this.substeps, hs = h / S;
        this.#scalars[0] = hs;
        this.#Denominators();
        for (let s = 0; s < S; s++) {
            this.#scalars[1] = (s + 1) / S;
            this.#Predict();
            this.#Kinematic();
            if (this.iterations > 1) this.dLambda.fill(0, 0, this.distanceCount);
            this.aLambda.fill(0, 0, this.attachmentCount);
            for (let k = 0; k < this.volumes.length; k++) this.volumes[k].lambda = 0;
            for (let k = 0; k < this.iterations; k++) {
                this.#SolveDistances();
                this.#SolveVolumes();
                this.#SolveAttachments();
                this.#SolveTethers();
            }
            this.#FollowTheLeader();
            if (this.selfCollision) this.#SolveSelf();
            this.#Collide(active, s);
            this.#Velocities();
        }
        this.steps++;
        this.time += h;
        this.afterStep?.(h, this);
    }

    /** Gravity, wind drag and lift into `accel` (velocities at the start of the step). */
    #Forces() {
        const n = this.count, a = this.accel, wv = this.windAt, x = this.x, v = this.v, w = this.w, g = this.gravity;
        const W0 = this.wind[0], W1 = this.wind[1], W2 = this.wind[2], speed = Math.sqrt(W0 * W0 + W1 * W1 + W2 * W2);
        const gust = this.gust, drag = this.drag;
        const dx = speed > 0 ? W0 / speed : 0, dy = speed > 0 ? W1 / speed : 0, dz = speed > 0 ? W2 / speed : 0;
        // Gust waves travel downwind at the wind speed; two incommensurate waves plus a slow swell.
        const phase0 = (this.seed * 0.618034) % 1 * 6.2831853, phase1 = (this.seed * 0.414214) % 1 * 6.2831853;
        const omega = 6.2831853 * this.gustFrequency, time = this.time;
        const wavelength = Math.max(1, speed / Math.max(1e-3, this.gustFrequency));
        const k = 6.2831853 / wavelength;
        for (let i = 0; i < n; i++) {
            const o = i * 3;
            let factor = 1;
            if (gust > 0 && speed > 0) {
                const along = x[o] * dx + x[o + 1] * dy + x[o + 2] * dz;
                const across = x[o] * dz - x[o + 2] * dx;
                factor = 1 + gust * (0.55 * Math.sin(omega * time - k * along + phase0)
                    + 0.3 * Math.sin(1.7 * omega * time - 1.9 * k * along + 0.8 * k * across + phase1)
                    + 0.15 * Math.sin(0.23 * omega * time + phase0 + phase1));
            }
            wv[o] = W0 * factor; wv[o + 1] = W1 * factor; wv[o + 2] = W2 * factor;
            a[o] = g[0]; a[o + 1] = g[1]; a[o + 2] = g[2];
            if (drag > 0 && w[i] > 0) {
                a[o] += drag * (wv[o] - v[o]); a[o + 1] += drag * (wv[o + 1] - v[o + 1]); a[o + 2] += drag * (wv[o + 2] - v[o + 2]);
            }
        }
        const lift = this.lift, T = this.triangles;
        if (lift > 0) {
            for (let t = 0; t < this.triangleCount; t++) {
                const i = T[t * 3], j = T[t * 3 + 1], l = T[t * 3 + 2], oi = i * 3, oj = j * 3, ol = l * 3;
                const e1x = x[oj] - x[oi], e1y = x[oj + 1] - x[oi + 1], e1z = x[oj + 2] - x[oi + 2];
                const e2x = x[ol] - x[oi], e2y = x[ol + 1] - x[oi + 1], e2z = x[ol + 2] - x[oi + 2];
                const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
                const twice = Math.sqrt(nx * nx + ny * ny + nz * nz);
                if (twice < 1e-14) continue;
                const ux = nx / twice, uy = ny / twice, uz = nz / twice;
                const rx = (wv[oi] + wv[oj] + wv[ol] - v[oi] - v[oj] - v[ol]) / 3;
                const ry = (wv[oi + 1] + wv[oj + 1] + wv[ol + 1] - v[oi + 1] - v[oj + 1] - v[ol + 1]) / 3;
                const rz = (wv[oi + 2] + wv[oj + 2] + wv[ol + 2] - v[oi + 2] - v[oj + 2] - v[ol + 2]) / 3;
                const vn = rx * ux + ry * uy + rz * uz;
                // Pressure on the triangle: ½ ρ C |vn| vn A along the normal, a third per corner.
                const f = lift * Math.abs(vn) * vn * twice * 0.5 / 3;
                const fx = f * ux, fy = f * uy, fz = f * uz;
                a[oi] += fx * w[i]; a[oi + 1] += fy * w[i]; a[oi + 2] += fz * w[i];
                a[oj] += fx * w[j]; a[oj + 1] += fy * w[j]; a[oj + 2] += fz * w[j];
                a[ol] += fx * w[l]; a[ol + 1] += fy * w[l]; a[ol + 2] += fz * w[l];
            }
        }
    }

    /** The colliders whose step bounds meet the particles' (expanded by their reach this step). */
    #ActiveColliders(h) {
        const n = this.count, x = this.x, v = this.v;
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity, reach = 0;
        for (let i = 0; i < n; i++) {
            const o = i * 3;
            if (x[o] < minX) minX = x[o]; if (x[o] > maxX) maxX = x[o];
            if (x[o + 1] < minY) minY = x[o + 1]; if (x[o + 1] > maxY) maxY = x[o + 1];
            if (x[o + 2] < minZ) minZ = x[o + 2]; if (x[o + 2] > maxZ) maxZ = x[o + 2];
            const r = this.radius[i] + h * (Math.abs(v[o]) + Math.abs(v[o + 1]) + Math.abs(v[o + 2])) + h * h * 20;
            if (r > reach) reach = r;
        }
        const C = this.colliders, b = C.bounds;
        if (this.#active.length < C.count + 1) this.#active = new Int32Array(Math.max(8, C.count * 2));
        let count = 0;
        for (let k = 0; k < C.count; k++) {
            if (!C.seen[k]) continue;
            const q = k * 6;
            if (b[q] > maxX + reach || b[q + 1] > maxY + reach || b[q + 2] > maxZ + reach
                || b[q + 3] < minX - reach || b[q + 4] < minY - reach || b[q + 5] < minZ - reach) continue;
            this.#active[count++] = k;
        }
        this.#active[this.#active.length - 1] = count;
        this.#scalars[2] = reach;
        return this.#active;
    }


    #Predict() {
        const hs = this.#scalars[0];
        const n = this.count, x = this.x, p = this.p, v = this.v, w = this.w, a = this.accel;
        const keep = Math.max(0, 1 - this.damping * hs);
        for (let i = 0; i < n; i++) {
            const o = i * 3;
            p[o] = x[o]; p[o + 1] = x[o + 1]; p[o + 2] = x[o + 2];
            if (w[i] === 0) continue;
            v[o] = (v[o] + a[o] * hs) * keep; v[o + 1] = (v[o + 1] + a[o + 1] * hs) * keep; v[o + 2] = (v[o + 2] + a[o + 2] * hs) * keep;
            x[o] += v[o] * hs; x[o + 1] += v[o + 1] * hs; x[o + 2] += v[o + 2] * hs;
        }
    }

    /** Kinematic attached particles follow their targets (interpolated over the step). */
    #Kinematic() {
        const t = this.#scalars[1];
        const x = this.x, w = this.w, A = this.aTarget, P = this.aPrev, u = 1 - t;
        for (let a = 0; a < this.attachmentCount; a++) {
            const i = this.aI[a];
            if (!this.aEnabled[a] || w[i] !== 0) continue;
            const o = i * 3, q = a * 3;
            x[o] = u * P[q] + t * A[q]; x[o + 1] = u * P[q + 1] + t * A[q + 1]; x[o + 2] = u * P[q + 2] + t * A[q + 2];
        }
    }

    /** Each slot's 1 / (wi + wj + α / h²) for this step's substep length (0 when both are kinematic or it is broken). */
    #Denominators() {
        const hs = this.#scalars[0];
        const w = this.w, I = this.dI, J = this.dJ, K = this.dCompliance, F = this.dFlags, D = this.dInverse, R = this.dRest, pack = this.#pack, inv = 1 / (hs * hs);
        for (let c = 0, m = this.distanceCount; c < m; c++) {
            const wi = w[I[c]], wj = w[J[c]], sum = wi + wj;
            const d = sum === 0 || (F[c] & BROKEN) ? 0 : 1 / (sum + K[c] * inv);
            D[c] = d;
            pack[c * 3] = R[c]; pack[c * 3 + 1] = wi * d; pack[c * 3 + 2] = wj * d;
        }
    }

    #SolveDistances() {
        const hs = this.#scalars[0];
        if (this.iterations === 1 && this.tearFactor <= 0) { this.#SolveDistancesFast(); return; }
        const x = this.x, w = this.w, I = this.dI, J = this.dJ, R = this.dRest, K = this.dCompliance, L = this.dLambda, F = this.dFlags, D = this.dInverse;
        const inv = 1 / (hs * hs), tear = this.tearFactor, single = this.iterations === 1;
        for (let c = 0, m = this.distanceCount; c < m; c++) {
            const d = D[c];
            if (d === 0) continue;
            const i = I[c], j = J[c], oi = i * 3, oj = j * 3;
            const dx = x[oi] - x[oj], dy = x[oi + 1] - x[oj + 1], dz = x[oi + 2] - x[oj + 2];
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (len < 1e-12) continue;
            const rest = R[c];
            if (tear > 0 && len > rest * tear && (F[c] & TEARABLE)) {
                F[c] |= BROKEN;
                D[c] = 0;
                this.torn++;
                if (this.brokenCount < this.broken.length) this.broken[this.brokenCount++] = this.dPublic[c];
                continue;
            }
            // One pass per substep: λ starts at 0, so α λ vanishes (XPBD with small steps).
            let dl;
            if (single) dl = (rest - len) * d;
            else { dl = (rest - len - K[c] * inv * L[c]) * d; L[c] += dl; }
            const s = dl / len, a = w[i] * s, b = w[j] * s;
            x[oi] += a * dx; x[oi + 1] += a * dy; x[oi + 2] += a * dz;
            x[oj] -= b * dx; x[oj + 1] -= b * dy; x[oj + 2] -= b * dz;
        }
    }

    /**
     * The common case: one pass per substep (λ = 0), no tearing. Each projection reads one
     * interleaved pair of offsets and one interleaved (rest, wi·d, wj·d): about twice as fast as
     * separate arrays.
     */
    #SolveDistancesFast() {
        const x = this.x, pair = this.#pair, pack = this.#pack;
        for (let c = 0, m = this.distanceCount; c < m; c++) {
            const q = c * 3, a = pack[q + 1], b = pack[q + 2];
            if (a === 0 && b === 0) continue;
            const oi = pair[c * 2], oj = pair[c * 2 + 1];
            const dx = x[oi] - x[oj], dy = x[oi + 1] - x[oj + 1], dz = x[oi + 2] - x[oj + 2];
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (len < 1e-12) continue;
            const s = (pack[q] - len) / len, sa = a * s, sb = b * s;
            x[oi] += sa * dx; x[oi + 1] += sa * dy; x[oi + 2] += sa * dz;
            x[oj] -= sb * dx; x[oj + 1] -= sb * dy; x[oj + 2] -= sb * dz;
        }
    }

    #SolveVolumes() {
        const hs = this.#scalars[0];
        if (!this.volumes.length) return;
        const x = this.x, w = this.w, T = this.triangles, g = this.#gradient, inv = 1 / (hs * hs);
        for (let v = 0; v < this.volumes.length; v++) {
            const volume = this.volumes[v], end = volume.start + volume.count;
            const denominator = this.#VolumeGradient(volume);
            const alpha = volume.compliance * inv;
            const lambda = volume.lambda;
            const C = this.Volume(volume) - volume.pressure * volume.rest;
            if (denominator + alpha < 1e-18) continue;
            const dl = (-C - alpha * lambda) / (denominator + alpha);
            volume.lambda = lambda + dl;
            const stamp = this.#stamp, value = this.#stampValue;
            for (let k = volume.start; k < end; k++) for (let c = 0; c < 3; c++) {
                const i = T[k * 3 + c], o = i * 3;
                if (stamp[i] === value) continue;
                stamp[i] = value;
                x[o] += dl * w[i] * g[o]; x[o + 1] += dl * w[i] * g[o + 1]; x[o + 2] += dl * w[i] * g[o + 2];
            }
        }
    }

    #stamp = new Int32Array(0);
    #stampValue = 0;

    /** The volume gradient per vertex (into the scratch) and Σ w |∇|², each vertex counted once. */
    #VolumeGradient(volume) {
        const x = this.x, w = this.w, T = this.triangles, g = this.#gradient, end = volume.start + volume.count;
        if (this.#stamp.length < this.count) this.#stamp = new Int32Array(this.count);
        const stamp = this.#stamp;
        let value = ++this.#stampValue;
        for (let k = volume.start; k < end; k++) for (let c = 0; c < 3; c++) {
            const i = T[k * 3 + c], o = i * 3;
            if (stamp[i] !== value) { stamp[i] = value; g[o] = 0; g[o + 1] = 0; g[o + 2] = 0; }
        }
        for (let k = volume.start; k < end; k++) {
            const a = T[k * 3] * 3, b = T[k * 3 + 1] * 3, c = T[k * 3 + 2] * 3;
            g[a] += (x[b + 1] * x[c + 2] - x[b + 2] * x[c + 1]) / 6; g[a + 1] += (x[b + 2] * x[c] - x[b] * x[c + 2]) / 6; g[a + 2] += (x[b] * x[c + 1] - x[b + 1] * x[c]) / 6;
            g[b] += (x[c + 1] * x[a + 2] - x[c + 2] * x[a + 1]) / 6; g[b + 1] += (x[c + 2] * x[a] - x[c] * x[a + 2]) / 6; g[b + 2] += (x[c] * x[a + 1] - x[c + 1] * x[a]) / 6;
            g[c] += (x[a + 1] * x[b + 2] - x[a + 2] * x[b + 1]) / 6; g[c + 1] += (x[a + 2] * x[b] - x[a] * x[b + 2]) / 6; g[c + 2] += (x[a] * x[b + 1] - x[a + 1] * x[b]) / 6;
        }
        value = ++this.#stampValue;
        let sum = 0;
        for (let k = volume.start; k < end; k++) for (let c = 0; c < 3; c++) {
            const i = T[k * 3 + c], o = i * 3;
            if (stamp[i] === value) continue;
            stamp[i] = value;
            sum += w[i] * (g[o] * g[o] + g[o + 1] * g[o + 1] + g[o + 2] * g[o + 2]);
        }
        // The update pass stamps with a fresh value.
        ++this.#stampValue;
        return sum;
    }

    #SolveAttachments() {
        const hs = this.#scalars[0], t = this.#scalars[1];
        const x = this.x, w = this.w, A = this.aTarget, P = this.aPrev, u = 1 - t, inv = 1 / (hs * hs);
        for (let a = 0; a < this.attachmentCount; a++) {
            const i = this.aI[a], wi = w[i];
            if (!this.aEnabled[a] || wi === 0) continue;
            const o = i * 3, q = a * 3;
            const tx = u * P[q] + t * A[q], ty = u * P[q + 1] + t * A[q + 1], tz = u * P[q + 2] + t * A[q + 2];
            const dx = x[o] - tx, dy = x[o + 1] - ty, dz = x[o + 2] - tz;
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const C = len - this.aMax[a];
            if (C <= 0 || len < 1e-12) continue;
            const alpha = this.aCompliance[a] * inv;
            const dl = (-C - alpha * this.aLambda[a]) / (wi + alpha);
            this.aLambda[a] += dl;
            const s = dl * wi / len;
            x[o] += s * dx; x[o + 1] += s * dy; x[o + 2] += s * dz;
        }
    }

    #SolveTethers() {
        const x = this.x, w = this.w;
        for (let t = 0; t < this.tetherCount; t++) {
            const i = this.tI[t];
            if (w[i] === 0) continue;
            const o = i * 3, q = this.tA[t] * 3;
            const dx = x[o] - x[q], dy = x[o + 1] - x[q + 1], dz = x[o + 2] - x[q + 2];
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz), L = this.tLength[t];
            if (len <= L || len < 1e-12) continue;
            const s = (L - len) / len;
            x[o] += s * dx; x[o + 1] += s * dy; x[o + 2] += s * dz;
        }
    }

    #FollowTheLeader() {
        if (!this.chainCount) return;
        const x = this.x, w = this.w, d = this.ftlCorrection, rest = this.ftlRest;
        for (let c = 0; c < this.chainCount; c++) {
            const first = this.chainStart[c], end = first + this.chainLength[c];
            d[first * 3] = 0; d[first * 3 + 1] = 0; d[first * 3 + 2] = 0;
            for (let i = first + 1; i < end; i++) {
                const o = i * 3, q = o - 3;
                if (w[i] === 0) { d[o] = 0; d[o + 1] = 0; d[o + 2] = 0; continue; }
                const dx = x[o] - x[q], dy = x[o + 1] - x[q + 1], dz = x[o + 2] - x[q + 2];
                const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (len < 1e-12) { d[o] = 0; d[o + 1] = 0; d[o + 2] = 0; continue; }
                const s = rest[i] / len;
                const nx = x[q] + dx * s, ny = x[q + 1] + dy * s, nz = x[q + 2] + dz * s;
                d[o] = nx - x[o]; d[o + 1] = ny - x[o + 1]; d[o + 2] = nz - x[o + 2];
                x[o] = nx; x[o + 1] = ny; x[o + 2] = nz;
            }
        }
    }

    /** Pairs of particles close enough to touch this step (spatial hash of the step's start). */
    #FindPairs(h) {
        const n = this.count, x = this.x, v = this.v, spacing = this.selfThickness;
        let speed = 0;
        for (let i = 0; i < n * 3; i++) { const a = Math.abs(v[i]); if (a > speed) speed = a; }
        const maxDistance = Math.min(spacing + 2 * speed * h, spacing * 4);
        const size = this.#hashSize, start = this.#cellStart, entries = this.#cellEntries;
        const inv = 1 / spacing, cells = this.#cells, slots = this.#slots;
        start.fill(0);
        for (let i = 0; i < n; i++) {
            const o = i * 3;
            const cx = Math.floor(x[o] * inv) | 0, cy = Math.floor(x[o + 1] * inv) | 0, cz = Math.floor(x[o + 2] * inv) | 0;
            cells[o] = cx; cells[o + 1] = cy; cells[o + 2] = cz;
            const slot = Math.abs(Math.imul(cx, 92837111) ^ Math.imul(cy, 689287499) ^ Math.imul(cz, 283923481)) % size;
            slots[i] = slot;
            start[slot]++;
        }
        let total = 0;
        for (let k = 0; k < size; k++) { total += start[k]; start[k] = total; }
        start[size] = total;
        for (let i = 0; i < n; i++) entries[--start[slots[i]]] = i;
        const pairs = this.#pairs, rest = this.rest, limit = pairs.length / 2, d2 = maxDistance * maxDistance, t2 = spacing * spacing;
        const reach = Math.ceil(maxDistance / spacing) | 0;
        let count = 0;
        for (let i = 0; i < n && count < limit; i++) {
            const o = i * 3, cx = cells[o], cy = cells[o + 1], cz = cells[o + 2];
            for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (let c = -reach; c <= reach; c++) {
                const k = Math.abs(Math.imul(cx + a, 92837111) ^ Math.imul(cy + b, 689287499) ^ Math.imul(cz + c, 283923481)) % size;
                for (let e = start[k]; e < start[k + 1]; e++) {
                    const j = entries[e];
                    if (j <= i) continue;
                    const q = j * 3;
                    const dx = x[o] - x[q], dy = x[o + 1] - x[q + 1], dz = x[o + 2] - x[q + 2];
                    if (dx * dx + dy * dy + dz * dz > d2) continue;
                    const rx = rest[o] - rest[q], ry = rest[o + 1] - rest[q + 1], rz = rest[o + 2] - rest[q + 2];
                    if (rx * rx + ry * ry + rz * rz < t2) continue;
                    if (count < limit) { pairs[count * 2] = i; pairs[count * 2 + 1] = j; count++; }
                }
            }
        }
        this.selfPairs = count;
    }

    #SolveSelf() {
        const x = this.x, p = this.p, w = this.w, pairs = this.#pairs, thick = this.selfThickness, mu = this.selfFriction;
        for (let k = 0; k < this.selfPairs; k++) {
            const i = pairs[k * 2], j = pairs[k * 2 + 1], wi = w[i], wj = w[j], sum = wi + wj;
            if (sum === 0) continue;
            const o = i * 3, q = j * 3;
            const dx = x[o] - x[q], dy = x[o + 1] - x[q + 1], dz = x[o + 2] - x[q + 2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= thick * thick || d2 === 0) continue;
            const d = Math.sqrt(d2), s = (thick - d) / d / sum;
            x[o] += dx * s * wi; x[o + 1] += dy * s * wi; x[o + 2] += dz * s * wi;
            x[q] -= dx * s * wj; x[q + 1] -= dy * s * wj; x[q + 2] -= dz * s * wj;
            if (mu > 0) {
                // Friction: both move towards their average displacement this substep.
                const vix = x[o] - p[o], viy = x[o + 1] - p[o + 1], viz = x[o + 2] - p[o + 2];
                const vjx = x[q] - p[q], vjy = x[q + 1] - p[q + 1], vjz = x[q + 2] - p[q + 2];
                const ax = (vix + vjx) / 2, ay = (viy + vjy) / 2, az = (viz + vjz) / 2;
                if (wi > 0) { x[o] += (ax - vix) * mu; x[o + 1] += (ay - viy) * mu; x[o + 2] += (az - viz) * mu; }
                if (wj > 0) { x[q] += (ax - vjx) * mu; x[q + 1] += (ay - vjy) * mu; x[q + 2] += (az - vjz) * mu; }
            }
        }
    }

    /**
     * Pushes the particles out of the active colliders, collider by collider (spheres and capsules
     * inline, with their pose interpolated once per substep; the other kinds through `QueryAt`),
     * with Coulomb friction against the surface's own motion.
     */
    #Collide(active, substep) {
        const C = this.colliders, at = C.at, reach = this.#scalars[2], t = this.#scalars[1], u = 1 - t;
        at[0] = t;
        const count = active[active.length - 1];
        if (!count) return;
        const x = this.x, p = this.p, w = this.w, out = this.#query, n = this.count, S = this.substeps, radius = this.radius, collide = this.collide;
        const touched = this.#touched, P = C.params, Q = C.prev, stride = PbdColliders.STRIDE, mu0 = this.friction;
        touched.fill(0, 0, n);
        for (let a = 0; a < count; a++) {
            const k = active[a], kind = C.kinds[k], b = k * stride, mu = Math.sqrt(mu0 * C.friction[k]);
            const B = C.bounds, q6 = k * 6;
            if (kind === PbdColliders.SPHERE) {
                const cx = u * Q[b] + t * P[b], cy = u * Q[b + 1] + t * P[b + 1], cz = u * Q[b + 2] + t * P[b + 2], r0 = P[b + 3];
                const mx = (P[b] - Q[b]) / S, my = (P[b + 1] - Q[b + 1]) / S, mz = (P[b + 2] - Q[b + 2]) / S;
                for (let i = 0; i < n; i++) {
                    if (w[i] === 0 || !collide[i]) continue;
                    const o = i * 3, rr = r0 + radius[i];
                    const dx = x[o] - cx, dy = x[o + 1] - cy, dz = x[o + 2] - cz, d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 >= rr * rr) continue;
                    const l = Math.sqrt(d2);
                    let nx = 0, ny = 1, nz = 0;
                    if (l > 1e-12) { nx = dx / l; ny = dy / l; nz = dz / l; }
                    respond(x, p, o, nx, ny, nz, rr - l, mx, my, mz, mu);
                    touched[i] = 1;
                }
            } else if (kind === PbdColliders.CAPSULE) {
                const ax = u * Q[b] + t * P[b], ay = u * Q[b + 1] + t * P[b + 1], az = u * Q[b + 2] + t * P[b + 2];
                const ex = u * Q[b + 3] + t * P[b + 3] - ax, ey = u * Q[b + 4] + t * P[b + 4] - ay, ez = u * Q[b + 5] + t * P[b + 5] - az;
                const ee = ex * ex + ey * ey + ez * ez, inverse = ee > 1e-18 ? 1 / ee : 0, r0 = P[b + 6];
                const max = (P[b] - Q[b]) / S, may = (P[b + 1] - Q[b + 1]) / S, maz = (P[b + 2] - Q[b + 2]) / S;
                const mbx = (P[b + 3] - Q[b + 3]) / S, mby = (P[b + 4] - Q[b + 4]) / S, mbz = (P[b + 5] - Q[b + 5]) / S;
                const minX = B[q6] - reach, minY = B[q6 + 1] - reach, minZ = B[q6 + 2] - reach, maxX = B[q6 + 3] + reach, maxY = B[q6 + 4] + reach, maxZ = B[q6 + 5] + reach;
                for (let i = 0; i < n; i++) {
                    if (w[i] === 0 || !collide[i]) continue;
                    const o = i * 3, px = x[o], py = x[o + 1], pz = x[o + 2];
                    if (px < minX || px > maxX || py < minY || py > maxY || pz < minZ || pz > maxZ) continue;
                    let s = ((px - ax) * ex + (py - ay) * ey + (pz - az) * ez) * inverse;
                    s = s < 0 ? 0 : s > 1 ? 1 : s;
                    const dx = px - ax - ex * s, dy = py - ay - ey * s, dz = pz - az - ez * s, d2 = dx * dx + dy * dy + dz * dz;
                    const rr = r0 + radius[i];
                    if (d2 >= rr * rr) continue;
                    const l = Math.sqrt(d2);
                    let nx = 0, ny = 1, nz = 0;
                    if (l > 1e-12) { nx = dx / l; ny = dy / l; nz = dz / l; }
                    const v = 1 - s;
                    respond(x, p, o, nx, ny, nz, rr - l, v * max + s * mbx, v * may + s * mby, v * maz + s * mbz, mu);
                    touched[i] = 1;
                }
            } else {
                for (let i = 0; i < n; i++) {
                    if (w[i] === 0 || !collide[i]) continue;
                    const o = i * 3, r = radius[i];
                    at[1] = r + reach;
                    if (!C.QueryAt(k, x, o, out)) continue;
                    const depth = r - out[0];
                    if (depth <= 0) continue;
                    respond(x, p, o, out[1], out[2], out[3], depth, out[4] / S, out[5] / S, out[6] / S, mu);
                    touched[i] = 1;
                }
            }
        }
        if (substep === S - 1) for (let i = 0; i < n; i++) this.contacts += touched[i];
    }

    #Velocities() {
        const hs = this.#scalars[0];
        const n = this.count, x = this.x, p = this.p, v = this.v, w = this.w, inv = 1 / hs, max = this.maxSpeed;
        for (let i = 0; i < n; i++) {
            const o = i * 3;
            v[o] = (x[o] - p[o]) * inv; v[o + 1] = (x[o + 1] - p[o + 1]) * inv; v[o + 2] = (x[o + 2] - p[o + 2]) * inv;
            if (max > 0 && w[i] !== 0) {
                const s2 = v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2];
                if (s2 > max * max) { const f = max / Math.sqrt(s2); v[o] *= f; v[o + 1] *= f; v[o + 2] *= f; }
            }
        }
        if (this.chainCount && this.ftlDamping > 0) {
            // DFTL: each particle's velocity loses the correction its child received.
            const d = this.ftlCorrection, s = this.ftlDamping * inv;
            for (let c = 0; c < this.chainCount; c++) {
                const first = this.chainStart[c], end = first + this.chainLength[c];
                for (let i = first + 1; i < end - 1; i++) {
                    if (w[i] === 0) continue;
                    const o = i * 3, q = o + 3;
                    v[o] -= s * d[q]; v[o + 1] -= s * d[q + 1]; v[o + 2] -= s * d[q + 2];
                }
            }
        }
    }

    /**
     * Positions between the last two fixed steps (`alpha` by default): a render at any frame rate.
     * @param {Float32Array|Float64Array} out - 3 per particle.
     * @param {number} [alpha=this.alpha]
     * @returns {Float32Array|Float64Array}
     */
    Interpolate(out, alpha = this.alpha) {
        const n = this.count * 3, x = this.x, s = this.start, b = 1 - alpha;
        for (let k = 0; k < n; k++) out[k] = b * s[k] + alpha * x[k];
        return out;
    }

    /**
     * Teleports the system: positions are set as they are (velocities zeroed) and the attachments
     * forget their previous targets (no sweep from the old place).
     */
    Teleport() {
        const n = this.count * 3;
        this.v.fill(0, 0, n);
        this.p.set(this.x.subarray(0, n));
        this.start.set(this.x.subarray(0, n));
        for (let a = 0; a < this.attachmentCount; a++) this.aSeen[a] = 0;
        for (let k = 0; k < this.colliders.count; k++) this.colliders.seen[k] = 0;
    }

    /** Whether a distance constraint is broken. @param {number} c */
    IsBroken(c) {
        return (this.dFlags[this.dSlot[c]] & BROKEN) !== 0;
    }

    /** Breaks (or restores) a distance constraint. @param {number} c @param {boolean} [broken=true] */
    SetBroken(c, broken = true) {
        const k = this.dSlot[c];
        this.dFlags[k] = broken ? this.dFlags[k] | BROKEN : this.dFlags[k] & ~BROKEN;
    }

    /** Kinetic energy (½ m v² over the dynamic particles, J). */
    KineticEnergy() {
        const v = this.v, w = this.w;
        let e = 0;
        for (let i = 0; i < this.count; i++) {
            if (w[i] === 0) continue;
            const o = i * 3;
            e += 0.5 * (v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2]) / w[i];
        }
        return e;
    }

    /**
     * Relative error of the distance constraints of a kind: { mean, max, rms } of |len / rest - 1|.
     * @param {number} [kind=0] - `PBD_DISTANCE_KINDS` (-1: all).
     */
    DistanceError(kind = 0) {
        const x = this.x;
        let sum = 0, sum2 = 0, max = 0, n = 0;
        for (let c = 0; c < this.distanceCount; c++) {
            if ((kind >= 0 && this.dKind[c] !== kind) || (this.dFlags[c] & BROKEN) || this.dRest[c] <= 0) continue;
            const i = this.dI[c] * 3, j = this.dJ[c] * 3;
            const len = Math.hypot(x[i] - x[j], x[i + 1] - x[j + 1], x[i + 2] - x[j + 2]);
            const e = Math.abs(len / this.dRest[c] - 1);
            sum += e; sum2 += e * e; n++;
            if (e > max) max = e;
        }
        return { mean: n ? sum / n : 0, max, rms: n ? Math.sqrt(sum2 / n) : 0 };
    }

    /** FNV-1a over the exact bits of every position and velocity (determinism checks). @returns {string} */
    Hash() {
        const view = new DataView(new ArrayBuffer(8));
        let hash = 0x811c9dc5;
        const mix = array => {
            for (let k = 0; k < this.count * 3; k++) {
                view.setFloat64(0, array[k]);
                for (let b = 0; b < 8; b++) hash = Math.imul(hash ^ view.getUint8(b), 0x01000193);
            }
        };
        mix(this.x); mix(this.v);
        return (hash >>> 0).toString(16).padStart(8, "0");
    }

    /**
     * Line segments of the constraints for a debug draw: pairs of points (6 numbers per segment)
     * and the segment's kind (0 stretch, 1 shear, 2 bend, 3 attachment, 4 tether), with its
     * strain (|len / rest - 1|; attachments: distance to the target). Allocation-free when `out`
     * is large enough.
     * @param {{ points?: Float32Array, kinds?: Uint8Array, strain?: Float32Array }} [out]
     * @returns {{ points: Float32Array, kinds: Uint8Array, strain: Float32Array, count: number }}
     */
    DebugSegments(out = {}) {
        const total = this.distanceCount + this.attachmentCount + this.tetherCount;
        const points = out.points && out.points.length >= total * 6 ? out.points : new Float32Array(total * 6);
        const kinds = out.kinds && out.kinds.length >= total ? out.kinds : new Uint8Array(total);
        const strain = out.strain && out.strain.length >= total ? out.strain : new Float32Array(total);
        const x = this.x;
        let count = 0;
        const push = (ax, ay, az, bx, by, bz, kind, value) => {
            const o = count * 6;
            points[o] = ax; points[o + 1] = ay; points[o + 2] = az; points[o + 3] = bx; points[o + 4] = by; points[o + 5] = bz;
            kinds[count] = kind; strain[count] = value; count++;
        };
        for (let c = 0; c < this.distanceCount; c++) {
            if (this.dFlags[c] & BROKEN) continue;
            const i = this.dI[c] * 3, j = this.dJ[c] * 3;
            const len = Math.hypot(x[i] - x[j], x[i + 1] - x[j + 1], x[i + 2] - x[j + 2]);
            push(x[i], x[i + 1], x[i + 2], x[j], x[j + 1], x[j + 2], this.dKind[c], this.dRest[c] > 0 ? Math.abs(len / this.dRest[c] - 1) : 0);
        }
        for (let a = 0; a < this.attachmentCount; a++) {
            if (!this.aEnabled[a]) continue;
            const i = this.aI[a] * 3, q = a * 3, t = this.aTarget;
            push(x[i], x[i + 1], x[i + 2], t[q], t[q + 1], t[q + 2], 3, Math.hypot(x[i] - t[q], x[i + 1] - t[q + 1], x[i + 2] - t[q + 2]));
        }
        for (let k = 0; k < this.tetherCount; k++) {
            const i = this.tI[k] * 3, j = this.tA[k] * 3;
            const len = Math.hypot(x[i] - x[j], x[i + 1] - x[j + 1], x[i + 2] - x[j + 2]);
            push(x[i], x[i + 1], x[i + 2], x[j], x[j + 1], x[j + 2], 4, this.tLength[k] > 0 ? Math.max(0, len / this.tLength[k] - 1) : 0);
        }
        return { points, kinds, strain, count };
    }
}
