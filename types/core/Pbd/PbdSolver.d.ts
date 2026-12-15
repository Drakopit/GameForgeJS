/** Distance constraint kinds (`AddDistance`): how a constraint is counted and drawn. */
export const PBD_DISTANCE_KINDS: Readonly<{
    stretch: 0;
    shear: 1;
    bend: 2;
}>;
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
    constructor({ gravity, fixedStep, substeps, iterations, maxSteps, damping, drag, lift, wind, gust, gustFrequency, seed, friction, maxSpeed, selfCollision, selfThickness, selfFriction, tearFactor, ftlDamping, }?: {
        gravity?: number[];
        fixedStep?: number;
        substeps?: number;
        iterations?: number;
        maxSteps?: number;
        damping?: number;
        drag?: number;
        lift?: number;
        wind?: number[];
        gust?: number;
        gustFrequency?: number;
        seed?: number;
        friction?: number;
        maxSpeed?: number;
        selfCollision?: boolean;
        selfThickness?: number;
        selfFriction?: number;
        tearFactor?: number;
        ftlDamping?: number;
    });
    gravity: Float64Array<ArrayBuffer>;
    fixedStep: number;
    substeps: number;
    iterations: number;
    maxSteps: number;
    damping: number;
    drag: number;
    lift: number;
    wind: Float64Array<ArrayBuffer>;
    gust: number;
    gustFrequency: number;
    seed: number;
    friction: number;
    maxSpeed: number;
    selfCollision: boolean;
    selfThickness: number;
    selfFriction: number;
    tearFactor: number;
    ftlDamping: number;
    /** Collision shapes (filled by the game or `PbdColliders3D` each step). */
    colliders: PbdColliders;
    /** @type {((h: number, solver: PbdSolver) => void)|null} Runs before each fixed step (set targets, colliders, wind). */
    beforeStep: ((h: number, solver: PbdSolver) => void) | null;
    /** @type {((h: number, solver: PbdSolver) => void)|null} Runs after each fixed step (read results, push bodies). */
    afterStep: ((h: number, solver: PbdSolver) => void) | null;
    /** Fixed steps simulated. */
    steps: number;
    /** Simulated seconds. */
    time: number;
    /** Time not yet simulated (less than a fixed step). */
    accumulator: number;
    /** Stretch constraints broken so far (tearing). */
    torn: number;
    /** Particles in contact with a collider during the last step. */
    contacts: number;
    /** Self-collision pairs found in the last step. */
    selfPairs: number;
    count: number;
    distanceCount: number;
    attachmentCount: number;
    tetherCount: number;
    tI: Int32Array<ArrayBuffer>;
    tA: Int32Array<ArrayBuffer>;
    tLength: Float64Array<ArrayBuffer>;
    triangleCount: number;
    triangles: Int32Array<ArrayBuffer>;
    /** @type {Array<{ start: number, count: number, rest: number, pressure: number, compliance: number, lambda: number }>} */
    volumes: Array<{
        start: number;
        count: number;
        rest: number;
        pressure: number;
        compliance: number;
        lambda: number;
    }>;
    chainCount: number;
    chainStart: Int32Array<ArrayBuffer>;
    chainLength: Int32Array<ArrayBuffer>;
    /** Indices of stretch constraints broken in the last step (`brokenCount` of them). */
    broken: Int32Array<ArrayBuffer>;
    brokenCount: number;
    /** Positions (xyz per particle). */
    x: Float64Array<ArrayBuffer>;
    /** Positions at the start of the current substep. */
    p: Float64Array<ArrayBuffer>;
    /** Velocities. */
    v: Float64Array<ArrayBuffer>;
    /** Inverse masses (0 = kinematic). */
    w: Float64Array<any>;
    /** Collision radius of each particle. */
    radius: Float64Array<any>;
    /** Rest positions (self-collision skips pairs closer than `selfThickness` at rest). */
    rest: Float64Array<ArrayBuffer>;
    /** Positions at the start of the last fixed step (`Interpolate`). */
    start: Float64Array<ArrayBuffer>;
    /** 1 = collides with `colliders`. */
    collide: Uint8Array<any>;
    /** Per-particle acceleration of this fixed step (gravity, wind). */
    accel: Float64Array<ArrayBuffer>;
    /** Wind velocity at each particle this step. */
    windAt: Float64Array<ArrayBuffer>;
    /** Follow-the-leader: rest length to the previous particle of its chain (0 = not in a chain). */
    ftlRest: Float64Array<any>;
    /** Follow-the-leader: this substep's correction of each particle. */
    ftlCorrection: Float64Array<ArrayBuffer>;
    /** Previous particle in its chain, or -1. */
    ftlParent: Int32Array<any>;
    dI: Int32Array<any>;
    dJ: Int32Array<any>;
    dRest: Float64Array<any>;
    dCompliance: Float64Array<any>;
    dLambda: Float64Array<any>;
    dKind: Uint8Array<any>;
    dFlags: Uint8Array<any>;
    /** Slot (storage position) of each constraint: `Prepare` reorders the slots in independent batches. */
    dSlot: Int32Array<any>;
    /** Constraint of each slot. */
    dPublic: Int32Array<any>;
    /** Per slot: 1 / (wi + wj + compliance / h²) of this step's substeps (0: both kinematic). */
    dInverse: Float64Array<any>;
    aI: Int32Array<any>;
    /** Target at the end of the fixed step. */
    aTarget: Float64Array<ArrayBuffer>;
    /** Target at its start. */
    aPrev: Float64Array<ArrayBuffer>;
    aCompliance: Float64Array<any>;
    /** > 0: a motion constraint (kept within this distance of the target). */
    aMax: Float64Array<any>;
    aLambda: Float64Array<any>;
    /** 0 = disabled. */
    aEnabled: Uint8Array<any>;
    aSeen: Uint8Array<any>;
    /**
     * Adds a particle.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [invMass=1] - 1 / mass (kg⁻¹); 0 = kinematic.
     * @param {number} [radius=0.01] - Collision radius (m).
     * @returns {number} Its index.
     */
    AddParticle(x: number, y: number, z: number, invMass?: number, radius?: number): number;
    /**
     * Adds a distance constraint between two particles.
     * @param {number} i @param {number} j
     * @param {number} [compliance=0] - Inverse stiffness (m/N).
     * @param {number} [rest=-1] - Rest length (< 0: the current distance).
     * @param {number} [kind=0] - `PBD_DISTANCE_KINDS` (0 stretch, 1 shear, 2 bend).
     * @param {boolean} [tearable=false] - May break past `tearFactor` × rest.
     * @returns {number}
     */
    AddDistance(i: number, j: number, compliance?: number, rest?: number, kind?: number, tearable?: boolean): number;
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
    AddAttachment(i: number, x: number, y: number, z: number, compliance?: number, maxDistance?: number): number;
    /**
     * Moves an attachment's target (where it is at the end of the next fixed step; the substeps go
     * there from the last target). Call from `beforeStep`.
     * @param {number} a @param {number} x @param {number} y @param {number} z
     */
    SetAttachmentTarget(a: number, x: number, y: number, z: number): void;
    /**
     * Keeps a particle within `length` of an anchor particle (a long-range attachment: unilateral,
     * only the particle moves).
     * @param {number} i @param {number} anchor
     * @param {number} [length=-1] - (< 0: the current distance).
     * @returns {number}
     */
    AddTether(i: number, anchor: number, length?: number): number;
    /**
     * Adds a triangle (wind lift, normals, volumes).
     * @param {number} a @param {number} b @param {number} c
     * @returns {number}
     */
    AddTriangle(a: number, b: number, c: number): number;
    /**
     * Keeps the volume enclosed by a closed, outward-wound run of triangles at `pressure` × its
     * current volume.
     * @param {number} start - First triangle. @param {number} count - Triangles.
     * @param {number} [pressure=1] @param {number} [compliance=0]
     * @returns {number}
     */
    AddVolume(start: number, count: number, pressure?: number, compliance?: number): number;
    /**
     * Makes particles first..first+count-1 a follow-the-leader chain (a strand from its root):
     * each substep restores every segment's length from the root outwards.
     * @param {number} first @param {number} count
     * @returns {number}
     */
    AddChain(first: number, count: number): number;
    /** The volume enclosed by a volume constraint's triangles. @param {{ start: number, count: number }} volume */
    Volume(volume: {
        start: number;
        count: number;
    }): number;
    /** Sizes the scratch arrays for the current system (done by the first step; call after adding to it later). */
    Prepare(): void;
    /** Fraction of a fixed step simulated past the last one (render interpolation). */
    get alpha(): number;
    /**
     * Advances by `dt` seconds in whole fixed steps (at most `maxSteps`), keeping the rest.
     * @param {number} dt
     * @returns {number} Fixed steps simulated.
     */
    Step(dt: number): number;
    /** One fixed step of `fixedStep` seconds. */
    Simulate(): void;
    /**
     * Positions between the last two fixed steps (`alpha` by default): a render at any frame rate.
     * @param {Float32Array|Float64Array} out - 3 per particle.
     * @param {number} [alpha=this.alpha]
     * @returns {Float32Array|Float64Array}
     */
    Interpolate(out: Float32Array | Float64Array, alpha?: number): Float32Array | Float64Array;
    /**
     * Teleports the system: positions are set as they are (velocities zeroed) and the attachments
     * forget their previous targets (no sweep from the old place).
     */
    Teleport(): void;
    /** Whether a distance constraint is broken. @param {number} c */
    IsBroken(c: number): boolean;
    /** Breaks (or restores) a distance constraint. @param {number} c @param {boolean} [broken=true] */
    SetBroken(c: number, broken?: boolean): void;
    /** Kinetic energy (½ m v² over the dynamic particles, J). */
    KineticEnergy(): number;
    /**
     * Relative error of the distance constraints of a kind: { mean, max, rms } of |len / rest - 1|.
     * @param {number} [kind=0] - `PBD_DISTANCE_KINDS` (-1: all).
     */
    DistanceError(kind?: number): {
        mean: number;
        max: number;
        rms: number;
    };
    /** FNV-1a over the exact bits of every position and velocity (determinism checks). @returns {string} */
    Hash(): string;
    /**
     * Line segments of the constraints for a debug draw: pairs of points (6 numbers per segment)
     * and the segment's kind (0 stretch, 1 shear, 2 bend, 3 attachment, 4 tether), with its
     * strain (|len / rest - 1|; attachments: distance to the target). Allocation-free when `out`
     * is large enough.
     * @param {{ points?: Float32Array, kinds?: Uint8Array, strain?: Float32Array }} [out]
     * @returns {{ points: Float32Array, kinds: Uint8Array, strain: Float32Array, count: number }}
     */
    DebugSegments(out?: {
        points?: Float32Array;
        kinds?: Uint8Array;
        strain?: Float32Array;
    }): {
        points: Float32Array;
        kinds: Uint8Array;
        strain: Float32Array;
        count: number;
    };
    #private;
}
import { PbdColliders } from "./PbdColliders.js";
