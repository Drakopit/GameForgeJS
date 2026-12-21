/**
 * Colour of a gradient ([[t, [r, g, b, a]], …], t ascending) at t (0..1).
 * @param {any[]} stops @param {number} t @param {number[]} [out]
 */
export function SampleGradient(stops: any[], t: number, out?: number[]): number[];
/** Value of a curve ([[t, value], …], t ascending) at t (0..1). @param {any[]} points @param {number} t */
export function SampleCurve(points: any[], t: number): any;
/**
 * Bounded particle simulation shared by 2D and 3D: emission (rate, bursts, shape, cone),
 * motion (speed, gravity) and colour / size over each particle's life. It only simulates;
 * its `renderer` (`ParticleRenderer2D` on a canvas, `ParticleRenderer3D` as one batched mesh)
 * draws it and follows its lifecycle, so an emitter is one level entity. Units are the scene's
 * (world units in 3D, pixels in 2D). The scene's `ParticleEmitter` component is exactly `settings`.
 *
 * Also: a start delay, timed `bursts` ([[time, count], …] per cycle), a `cone` shape (a disc across
 * the direction), start rotation and spin, a per-particle size scale, a texture or atlas frame with
 * a flipbook `sheet`, a `.gfshader` (ParticleRenderer3D, with `shaderProperties` and a
 * `lifeProperty` driven by the first particle's life), ground-aligned quads (`align`), velocity-stretched quads (`renderMode: "stretched"`), soft
 * particles (`soft`) and HDR `emissive` colour (ParticleRenderer3D), `minQuality` / `SetQuality`, and
 * `Restart` / `Seek(time)` / `paused` for previews, and ground collision (`collision`: a plane, or the
 * level's physics colliders through `collider`; SC2-11), and `turbulence` / `drag` (#189: a smooth
 * swirling force field and air drag: fireflies, dust, embers). With their defaults an emitter draws exactly
 * what it drew before they existed (same random sequence for a fixed seed).
 *
 * @example
 * // Code first: Particles3D / Particles2D pick the renderer
 * const sparks = level.AddEntity(Particles3D(level.scene, { rate: 40, blend: "additive" }, { target: torch }));
 * sparks.Emit(20); // an extra burst
 */
export class ParticleEmitter extends Component {
    /** Floats per particle: position xyz, velocity xyz, age, life, angle, spin, size scale, frame. */
    static STRIDE: number;
    /**
     * @param {Record<string, any>} [settings] - `ParticleEmitter` component values.
     * @param {{target?: any, renderer?: ((emitter: ParticleEmitter) => any)|any, name?: string, assets?: any, collider?: ParticleCollider|null}} [options]
     *   `target`: where the emitter is, read every frame (a node, Transform3D, 2D object, [x, y, z]
     *   or a function; see Targets.js); `renderer`: draws the particles (a renderer or a factory);
     *   `assets`: where `texture`, `frame` and `shader` names resolve (default: the level's);
     *   `collider`: what `collision: "scene"` particles hit (Level3D gives its physics world).
     */
    constructor(settings?: Record<string, any>, { target, renderer, name, assets, collider }?: {
        target?: any;
        renderer?: ((emitter: ParticleEmitter) => any) | any;
        name?: string;
        assets?: any;
        collider?: ParticleCollider | null;
    });
    name: string;
    assets: any;
    target: any;
    /** @type {ParticleCollider|null} What `collision: "scene"` particles hit (null: nothing). */
    collider: ParticleCollider | null;
    /** Particle hits on the ground since the last `Restart` (`collision`). */
    collisions: number;
    /** Particles not emitted because `maxParticles` were alive. */
    dropped: number;
    /** Emission multiplier (rate and bursts) set by quality scaling; 1 = as authored. */
    scale: number;
    /** While true the simulation holds still (the renderer keeps drawing the frozen particles). */
    paused: boolean;
    /** @type {Record<string, any>} */
    settings: Record<string, any>;
    /** Particle records, `STRIDE` floats each. */
    data: Float32Array<ArrayBuffer>;
    capacity: number;
    count: number;
    /** @type {() => number} */
    random: () => number;
    /** @type {number[]} */
    direction: number[];
    frames: number;
    /** Bursts as [time, count]. @type {number[][]} */
    bursts: number[][];
    time: number;
    /** Seconds simulated since the last `Restart` (the turbulence field's time). */
    clock: number;
    /** Phases of the turbulence waves (from the seed). @type {number[]} */
    phases: number[];
    carry: number;
    delay: number;
    playing: boolean;
    /** @type {any} */
    renderer: any;
    /** Applies new settings (editor changes); live particles keep flying. @param {Record<string, any>} settings */
    Configure(settings: Record<string, any>): void;
    /** Restarts the random sequence (a fixed `seed` gives the same particles again). */
    Reseed(): void;
    /** @param {any} [context] */
    OnStart(context?: any): void;
    /** Starts (or restarts) emitting; the burst fires now, or after `startDelay`. */
    Play(): void;
    /** Stops emitting; `clear` also removes the live particles. @param {{clear?: boolean}} [options] */
    Stop({ clear }?: {
        clear?: boolean;
    }): void;
    /** Clears the particles and plays again from the start with the same random sequence. */
    Restart(): void;
    /**
     * Shows the emitter `time` seconds after a restart (editor scrubbing, same-seed captures):
     * restarts, then simulates in fixed steps, so the same seed and time give the same particles.
     * @param {number} time @param {{step?: number}} [options]
     */
    Seek(time: number, { step }?: {
        step?: number;
    }): void;
    /**
     * Quality scaling: below `minQuality` the emitter stops and clears; otherwise `scale` multiplies
     * its rate and bursts. @param {number} level - 0..3. @param {number} [scale]
     */
    SetQuality(level: number, scale?: number): void;
    suppressed: boolean;
    /** The burst and the cycle's start bursts. */
    StartCycle(): void;
    /** Fires the bursts timed in (from, to] of the cycle. @param {number} from @param {number} to */
    FireBursts(from: number, to: number): void;
    /** @param {number} count */
    Scaled(count: number): number;
    /** Where the emitter is (its target's world position, or the origin). */
    Origin(): number[];
    /** Emits `count` particles now (dropped past maxParticles). @param {number} count */
    Emit(count: number): void;
    ShapeOffset(): number[];
    /** Advances emission and particles by `dt` seconds (no drawing). @param {number} dt */
    Step(dt: number): void;
    /**
     * #189: turbulence and drag on particle `i` (its record's offset) over `dt`. Turbulence adds an
     * acceleration from a smooth, divergence-free field (each axis a sum of two sine waves along the
     * other two axes, `turbulenceScale` world units per wave, drifting `turbulenceSpeed` per second,
     * phases from the emitter's seed), so particles wander and swirl without bunching up; drag then
     * removes `1 − e^(−drag dt)` of the velocity (fireflies, dust, embers, snow).
     * @param {number} i @param {number} dt
     */
    ApplyForces(i: number, dt: number): void;
    /**
     * Moves the particles by `dt` against the ground (`collision` "plane" or "scene"): as `Step`,
     * then a particle whose move crosses the surface stops on it (`COLLISION_SKIN` above a ground-like
     * surface, off a wall along its normal), its speed into the surface reflected times `bounce`, its speed along it times
     * `1 - collisionFriction`, and `collisionLife` of its remaining life gone. "plane" also lifts a
     * particle born under the plane onto it, so none is ever drawn below it. Local-space particles
     * collide in the emitter's space. @param {number} dt
     */
    StepColliding(dt: number): void;
    /** @param {number} dt */
    OnUpdate(dt?: number): void;
    ToJSON(): Record<string, any>;
    /**
     * Calls `visit` for every live particle with its drawn position (local-space particles follow
     * the origin), colour, size, rotation (radians), sheet frame, life fraction (0..1) and velocity
     * ([x, y, z] in units per second; the array is reused, copy it to keep it).
     * @param {(x: number, y: number, z: number, color: number[], size: number, angle: number, frame: number, t: number, velocity: number[]) => void} visit
     */
    ForEach(visit: (x: number, y: number, z: number, color: number[], size: number, angle: number, frame: number, t: number, velocity: number[]) => void): void;
}
/**
 * What `collision: "scene"` particles hit: a world ray query, as `PhysicsWorld3D.Raycast` (the
 * nearest hit within `maxDistance` along `direction`, or null).
 */
export type ParticleCollider = {
    Raycast(origin: number[], direction: number[], maxDistance?: number): ({
        point: number[];
        normal: number[];
        distance: number;
    } | null);
};
import { Component } from "../Component.js";
