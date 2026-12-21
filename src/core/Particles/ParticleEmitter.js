// @ts-check
import { Component } from "../Component.js";
import { SceneComponents } from "../Scene/SceneComponents.js";
import { TargetPosition } from "../Scene/Targets.js";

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
    static STRIDE = 12;

    /**
     * @param {Record<string, any>} [settings] - `ParticleEmitter` component values.
     * @param {{target?: any, renderer?: ((emitter: ParticleEmitter) => any)|any, name?: string, assets?: any, collider?: ParticleCollider|null}} [options]
     *   `target`: where the emitter is, read every frame (a node, Transform3D, 2D object, [x, y, z]
     *   or a function; see Targets.js); `renderer`: draws the particles (a renderer or a factory);
     *   `assets`: where `texture`, `frame` and `shader` names resolve (default: the level's);
     *   `collider`: what `collision: "scene"` particles hit (Level3D gives its physics world).
     */
    constructor(settings = {}, { target = null, renderer = null, name = "", assets = null, collider = null } = {}) {
        super();
        this.name = name;
        this.assets = assets;
        this.target = target;
        /** @type {ParticleCollider|null} What `collision: "scene"` particles hit (null: nothing). */
        this.collider = collider;
        /** Particle hits on the ground since the last `Restart` (`collision`). */
        this.collisions = 0;
        /** Particles not emitted because `maxParticles` were alive. */
        this.dropped = 0;
        /** Emission multiplier (rate and bursts) set by quality scaling; 1 = as authored. */
        this.scale = 1;
        /** While true the simulation holds still (the renderer keeps drawing the frozen particles). */
        this.paused = false;
        // State Configure sizes and fills (declared here for its types).
        /** @type {Record<string, any>} */
        this.settings = {};
        /** Particle records, `STRIDE` floats each. */
        this.data = new Float32Array(0);
        this.capacity = 0;
        this.count = 0;
        /** @type {() => number} */
        this.random = Math.random;
        /** @type {number[]} */
        this.direction = [0, 1, 0];
        this.frames = 1;
        /** Bursts as [time, count]. @type {number[][]} */
        this.bursts = [];
        this.time = 0;
        /** Seconds simulated since the last `Restart` (the turbulence field's time). */
        this.clock = 0;
        /** Phases of the turbulence waves (from the seed). @type {number[]} */
        this.phases = [0, 0, 0, 0, 0, 0];
        this.carry = 0;
        this.delay = 0;
        this.playing = false;
        this.Configure(settings);
        // Created after Configure, so the renderer sees the emitter's capacity.
        /** @type {any} */
        this.renderer = typeof renderer === "function" ? renderer(this) : renderer;
    }

    /** Applies new settings (editor changes); live particles keep flying. @param {Record<string, any>} settings */
    Configure(settings) {
        const stride = ParticleEmitter.STRIDE;
        const previous = this.count;
        this.settings = SceneComponents.Resolve("ParticleEmitter", settings);
        const capacity = Math.max(1, Math.floor(this.settings.maxParticles));
        if (capacity !== this.capacity) {
            const keep = Math.min(previous, capacity);
            const old = this.data;
            this.capacity = capacity;
            this.data = new Float32Array(capacity * stride);
            if (old) this.data.set(old.subarray(0, keep * stride));
            this.count = keep;
        }
        this.Reseed();
        this.direction = normalize(this.settings.direction);
        const sheet = this.settings.sheet;
        this.frames = Math.max(1, Math.floor(sheet[0]) * Math.floor(sheet[1]));
        this.bursts = (Array.isArray(this.settings.bursts) ? this.settings.bursts : [])
            .filter(entry => Array.isArray(entry) && Number.isFinite(entry[0]) && Number.isFinite(entry[1]) && entry[1] > 0)
            .map((/** @type {number[]} */ [time, count]) => [Math.max(0, time), count]);
        this.time ??= 0;
        this.carry ??= 0;
        this.delay ??= 0;
        this.playing ??= false;
    }

    /** Restarts the random sequence (a fixed `seed` gives the same particles again). */
    Reseed() {
        this.random = this.settings.seed > 0 ? seededRandom(this.settings.seed) : Math.random;
        // The turbulence phases come from their own stream, so emitters without turbulence keep their sequence.
        const phase = seededRandom((this.settings.seed >>> 0) ^ 0x9e3779b9);
        this.phases = [0, 0, 0, 0, 0, 0].map(() => phase() * 2 * Math.PI);
    }

    /** @param {any} [context] */
    OnStart(context) {
        this.assets ??= context?.assets ?? null;
        this.renderer?.OnStart?.(context);
        if (this.settings.playOnStart) this.Play();
    }

    /** Starts (or restarts) emitting; the burst fires now, or after `startDelay`. */
    Play() {
        this.playing = true;
        this.paused = false;
        this.time = 0;
        this.carry = 0;
        this.delay = this.settings.startDelay;
        if (this.delay <= 0) this.StartCycle();
    }

    /** Stops emitting; `clear` also removes the live particles. @param {{clear?: boolean}} [options] */
    Stop({ clear = false } = {}) {
        this.playing = false;
        if (clear) this.count = 0;
    }

    /** Clears the particles and plays again from the start with the same random sequence. */
    Restart() {
        this.Stop({ clear: true });
        this.clock = 0;
        this.dropped = 0;
        this.collisions = 0;
        this.Reseed();
        this.Play();
    }

    /**
     * Shows the emitter `time` seconds after a restart (editor scrubbing, same-seed captures):
     * restarts, then simulates in fixed steps, so the same seed and time give the same particles.
     * @param {number} time @param {{step?: number}} [options]
     */
    Seek(time, { step = 1 / 60 } = {}) {
        const paused = this.paused;
        this.Restart();
        let left = Math.max(0, Number(time) || 0);
        while (left > 1e-9) {
            const dt = Math.min(step, left);
            this.Step(dt);
            left -= dt;
        }
        this.paused = paused;
        this.renderer?.OnUpdate?.(0);
    }

    /**
     * Quality scaling: below `minQuality` the emitter stops and clears; otherwise `scale` multiplies
     * its rate and bursts. @param {number} level - 0..3. @param {number} [scale]
     */
    SetQuality(level, scale = 1) {
        this.suppressed = level < this.settings.minQuality;
        this.scale = Math.max(0, scale);
        if (this.suppressed) this.Stop({ clear: true });
    }

    /** The burst and the cycle's start bursts. */
    StartCycle() {
        if (this.settings.burst > 0) this.Emit(this.Scaled(this.settings.burst));
        for (const [time, count] of this.bursts) if (time <= 0) this.Emit(this.Scaled(count));
    }

    /** Fires the bursts timed in (from, to] of the cycle. @param {number} from @param {number} to */
    FireBursts(from, to) {
        for (const [time, count] of this.bursts) if (time > 0 && time > from && time <= to) this.Emit(this.Scaled(count));
    }

    /** @param {number} count */
    Scaled(count) {
        return this.scale === 1 ? count : Math.round(count * this.scale);
    }

    /** Where the emitter is (its target's world position, or the origin). */
    Origin() {
        return TargetPosition(this.target) ?? [0, 0, 0];
    }

    /** Emits `count` particles now (dropped past maxParticles). @param {number} count */
    Emit(count) {
        if (this.suppressed) return;
        const s = this.settings, origin = this.settings.space === "world" ? this.Origin() : [0, 0, 0];
        const stride = ParticleEmitter.STRIDE;
        for (let n = 0; n < count; n++) {
            if (this.count >= this.capacity) { this.dropped += count - n; return; }
            const i = this.count++ * stride, d = this.data, r = this.random;
            const offset = this.ShapeOffset();
            const speed = lerp(s.speed[0], s.speed[1], r());
            const v = coneDirection(this.direction, (s.spread * Math.PI) / 180, r);
            d[i] = origin[0] + offset[0]; d[i + 1] = origin[1] + offset[1]; d[i + 2] = (origin[2] ?? 0) + offset[2];
            d[i + 3] = v[0] * speed; d[i + 4] = v[1] * speed; d[i + 5] = v[2] * speed;
            d[i + 6] = 0;
            d[i + 7] = Math.max(0.01, lerp(s.lifetime[0], s.lifetime[1], r()));
            // Draws only for the features in use, so emitters without them keep their sequence.
            d[i + 8] = ranged(s.rotation, r) * DEG;
            d[i + 9] = ranged(s.spin, r) * DEG;
            d[i + 10] = ranged(s.sizeScale, r);
            d[i + 11] = s.frameMode === "random" && this.frames > 1 ? Math.floor(r() * this.frames) % this.frames : 0;
        }
    }

    ShapeOffset() {
        const s = this.settings, r = this.random;
        if (s.shape === "box") return [(r() - 0.5) * s.shapeSize[0], (r() - 0.5) * s.shapeSize[1], (r() - 0.5) * s.shapeSize[2]];
        if (s.shape === "sphere") {
            const v = coneDirection([0, 1, 0], Math.PI, r), radius = s.shapeSize[0] * Math.cbrt(r());
            return [v[0] * radius, v[1] * radius, v[2] * radius];
        }
        if (s.shape === "cone") {
            // A disc of radius shapeSize[0] across the direction (the cone's base).
            const axis = this.direction, radius = s.shapeSize[0] * Math.sqrt(r()), angle = r() * Math.PI * 2;
            const helper = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
            const u = normalize(cross(helper, axis)), w = cross(axis, u);
            const a = Math.cos(angle) * radius, b = Math.sin(angle) * radius;
            return [u[0] * a + w[0] * b, u[1] * a + w[1] * b, u[2] * a + w[2] * b];
        }
        return [0, 0, 0];
    }

    /** Advances emission and particles by `dt` seconds (no drawing). @param {number} dt */
    Step(dt) {
        if (!Number.isFinite(dt) || dt < 0) return;
        const s = this.settings;
        if (this.playing) {
            let run = dt;
            if (this.delay > 0) {
                this.delay -= dt;
                if (this.delay > 0) run = 0;
                else { run = -this.delay; this.delay = 0; this.StartCycle(); }
            }
            if (run > 0) {
                const from = this.time;
                this.time += run;
                if (!s.loop && this.time >= s.duration) {
                    this.FireBursts(from, s.duration);
                    this.playing = false;
                } else {
                    if (s.loop && this.time >= s.duration) {
                        this.FireBursts(from, s.duration);
                        this.time %= s.duration;
                        this.StartCycle();
                        this.FireBursts(0, this.time);
                    } else this.FireBursts(from, this.time);
                    this.carry += s.rate * this.scale * run;
                    const whole = Math.floor(this.carry);
                    this.carry -= whole;
                    if (whole > 0) this.Emit(whole);
                }
            }
        }
        const d = this.data, g = s.gravity, stride = ParticleEmitter.STRIDE;
        this.clock += dt;
        const forces = s.turbulence > 0 || s.drag > 0;
        if (s.collision === "plane" || (s.collision === "scene" && this.collider)) { this.StepColliding(dt); return; }
        for (let p = this.count - 1; p >= 0; p--) {
            const i = p * stride;
            d[i + 6] += dt;
            if (d[i + 6] >= d[i + 7]) {
                // Swap-remove: the last particle takes this slot.
                const last = --this.count * stride;
                if (last !== i) d.copyWithin(i, last, last + stride);
                continue;
            }
            d[i + 3] += g[0] * dt; d[i + 4] += g[1] * dt; d[i + 5] += (g[2] ?? 0) * dt;
            if (forces) this.ApplyForces(i, dt);
            d[i] += d[i + 3] * dt; d[i + 1] += d[i + 4] * dt; d[i + 2] += d[i + 5] * dt;
            d[i + 8] += d[i + 9] * dt;
        }
    }

    /**
     * #189: turbulence and drag on particle `i` (its record's offset) over `dt`. Turbulence adds an
     * acceleration from a smooth, divergence-free field (each axis a sum of two sine waves along the
     * other two axes, `turbulenceScale` world units per wave, drifting `turbulenceSpeed` per second,
     * phases from the emitter's seed), so particles wander and swirl without bunching up; drag then
     * removes `1 − e^(−drag dt)` of the velocity (fireflies, dust, embers, snow).
     * @param {number} i @param {number} dt
     */
    ApplyForces(i, dt) {
        const s = this.settings, d = this.data;
        if (s.turbulence > 0) {
            const k = (2 * Math.PI) / Math.max(1e-3, s.turbulenceScale), t = this.clock * s.turbulenceSpeed * 2 * Math.PI, p = this.phases;
            const x = d[i] * k, y = d[i + 1] * k, z = d[i + 2] * k, a = s.turbulence * 0.5 * dt;
            d[i + 3] += (Math.sin(y * 1.31 + t + p[0]) + Math.sin(z * 0.87 - t * 0.71 + p[1])) * a;
            d[i + 4] += (Math.sin(z * 1.13 + t * 1.07 + p[2]) + Math.sin(x * 0.93 + t * 0.61 + p[3])) * a;
            d[i + 5] += (Math.sin(x * 1.21 - t * 0.89 + p[4]) + Math.sin(y * 0.79 + t * 0.83 + p[5])) * a;
        }
        if (s.drag > 0) {
            const keep = Math.exp(-s.drag * dt);
            d[i + 3] *= keep; d[i + 4] *= keep; d[i + 5] *= keep;
        }
    }

    /**
     * Moves the particles by `dt` against the ground (`collision` "plane" or "scene"): as `Step`,
     * then a particle whose move crosses the surface stops on it (`COLLISION_SKIN` above a ground-like
     * surface, off a wall along its normal), its speed into the surface reflected times `bounce`, its speed along it times
     * `1 - collisionFriction`, and `collisionLife` of its remaining life gone. "plane" also lifts a
     * particle born under the plane onto it, so none is ever drawn below it. Local-space particles
     * collide in the emitter's space. @param {number} dt
     */
    StepColliding(dt) {
        const s = this.settings, d = this.data, g = s.gravity, stride = ParticleEmitter.STRIDE;
        const plane = s.collision === "plane", height = s.collisionPlane, collider = this.collider;
        const bounce = s.bounce, keep = 1 - s.collisionFriction, lifeLoss = s.collisionLife, skin = COLLISION_SKIN;
        const from = [0, 0, 0], motion = [0, 0, 0], forces = s.turbulence > 0 || s.drag > 0;
        for (let p = this.count - 1; p >= 0; p--) {
            const i = p * stride;
            d[i + 6] += dt;
            if (d[i + 6] >= d[i + 7]) {
                const last = --this.count * stride;
                if (last !== i) d.copyWithin(i, last, last + stride);
                continue;
            }
            d[i + 3] += g[0] * dt; d[i + 4] += g[1] * dt; d[i + 5] += (g[2] ?? 0) * dt;
            if (forces) this.ApplyForces(i, dt);
            d[i + 8] += d[i + 9] * dt;
            let nx = 0, ny = 1, nz = 0, hit = false;
            if (plane) {
                const y = d[i + 1] + d[i + 4] * dt;
                d[i] += d[i + 3] * dt; d[i + 2] += d[i + 5] * dt;
                if (y < height + skin) { d[i + 1] = height + skin; hit = d[i + 4] < 0 || y < height; }
                else d[i + 1] = y;
            } else {
                // The ray starts `skin` above the particle (a particle resting on a curved surface
                // may sit a little under it) and ends where the particle moves to.
                from[0] = d[i]; from[1] = d[i + 1] + skin; from[2] = d[i + 2];
                motion[0] = d[i + 3] * dt; motion[1] = d[i + 4] * dt - skin; motion[2] = d[i + 5] * dt;
                const length = Math.hypot(motion[0], motion[1], motion[2]);
                const contact = /** @type {ParticleCollider} */ (collider).Raycast(from, motion, length);
                if (contact) {
                    nx = contact.normal[0]; ny = contact.normal[1]; nz = contact.normal[2];
                    // Up off a ground-like surface (exactly `skin` above it where it was hit, however
                    // curved), along the normal off a wall or a ceiling.
                    const up = ny > 0;
                    d[i] = contact.point[0] + (up ? 0 : nx * skin); d[i + 1] = contact.point[1] + (up ? skin : ny * skin); d[i + 2] = contact.point[2] + (up ? 0 : nz * skin);
                    hit = true;
                } else { d[i] += motion[0]; d[i + 1] += motion[1] + skin; d[i + 2] += motion[2]; }
            }
            if (!hit) continue;
            const into = d[i + 3] * nx + d[i + 4] * ny + d[i + 5] * nz;
            if (into >= 0) continue;
            // Normal part reflected times bounce, tangential part times (1 - friction).
            const tx = d[i + 3] - into * nx, ty = d[i + 4] - into * ny, tz = d[i + 5] - into * nz;
            d[i + 3] = tx * keep - into * bounce * nx; d[i + 4] = ty * keep - into * bounce * ny; d[i + 5] = tz * keep - into * bounce * nz;
            if (lifeLoss > 0) d[i + 6] += lifeLoss * (d[i + 7] - d[i + 6]);
            this.collisions++;
        }
    }

    /** @param {number} dt */
    OnUpdate(dt = 1 / 60) {
        if (!Number.isFinite(dt) || dt < 0) return;
        if (!this.paused) this.Step(dt);
        this.renderer?.OnUpdate?.(dt);
    }

    OnDrawn() {
        this.renderer?.OnDrawn?.();
    }

    ToJSON() {
        return structuredClone(this.settings);
    }

    /**
     * Calls `visit` for every live particle with its drawn position (local-space particles follow
     * the origin), colour, size, rotation (radians), sheet frame, life fraction (0..1) and velocity
     * ([x, y, z] in units per second; the array is reused, copy it to keep it).
     * @param {(x: number, y: number, z: number, color: number[], size: number, angle: number, frame: number, t: number, velocity: number[]) => void} visit
     */
    ForEach(visit) {
        const s = this.settings, d = this.data, stride = ParticleEmitter.STRIDE;
        const shift = s.space === "local" ? this.Origin() : [0, 0, 0];
        const color = [0, 0, 0, 0], velocity = [0, 0, 0];
        const frames = this.frames, byLife = s.frameMode === "life";
        for (let p = 0; p < this.count; p++) {
            const i = p * stride, t = d[i + 6] / d[i + 7];
            SampleGradient(s.colorOverLife, t, color);
            const frame = byLife ? Math.min(frames - 1, Math.floor(t * frames)) : d[i + 11];
            velocity[0] = d[i + 3]; velocity[1] = d[i + 4]; velocity[2] = d[i + 5];
            visit(d[i] + shift[0], d[i + 1] + shift[1], d[i + 2] + (shift[2] ?? 0), color, SampleCurve(s.sizeOverLife, t) * d[i + 10], d[i + 8], frame, t, velocity);
        }
    }

    OnDestroy() {
        this.count = 0;
        this.renderer?.OnDestroy?.();
        this.renderer = null;
        this.target = null;
    }
}

const DEG = Math.PI / 180;
/** How far above a surface a colliding particle rests (world units), so the next step's ray starts outside it. */
const COLLISION_SKIN = 1e-3;

/**
 * What `collision: "scene"` particles hit: a world ray query, as `PhysicsWorld3D.Raycast` (the
 * nearest hit within `maxDistance` along `direction`, or null).
 * @typedef {{ Raycast(origin: number[], direction: number[], maxDistance?: number): ({ point: number[], normal: number[], distance: number }|null) }} ParticleCollider
 */

/** A value in [min, max] (no random draw when the range is a single value). @param {number[]} range @param {() => number} random */
function ranged(range, random) {
    const a = range?.[0] ?? 0, b = range?.[1] ?? a;
    return a === b ? a : lerp(a, b, random());
}

/**
 * Colour of a gradient ([[t, [r, g, b, a]], …], t ascending) at t (0..1).
 * @param {any[]} stops @param {number} t @param {number[]} [out]
 */
export function SampleGradient(stops, t, out = [0, 0, 0, 0]) {
    if (!Array.isArray(stops) || !stops.length) { out[0] = out[1] = out[2] = out[3] = 1; return out; }
    let a = stops[0], b = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) if (t >= stops[k][0] && t <= stops[k + 1][0]) { a = stops[k]; b = stops[k + 1]; break; }
    const span = b[0] - a[0], f = span > 0 ? Math.min(1, Math.max(0, (t - a[0]) / span)) : 0;
    for (let c = 0; c < 4; c++) out[c] = lerp(a[1][c] ?? 1, b[1][c] ?? 1, f);
    return out;
}

/** Value of a curve ([[t, value], …], t ascending) at t (0..1). @param {any[]} points @param {number} t */
export function SampleCurve(points, t) {
    if (!Array.isArray(points) || !points.length) return 1;
    if (t <= points[0][0]) return points[0][1];
    for (let k = 0; k < points.length - 1; k++) {
        const [t0, v0] = points[k], [t1, v1] = points[k + 1];
        if (t <= t1) return lerp(v0, v1, t1 > t0 ? (t - t0) / (t1 - t0) : 0);
    }
    return points[points.length - 1][1];
}

/** @param {number} a @param {number} b @param {number} t */
function lerp(a, b, t) { return a + (b - a) * t; }

/** @param {number[]} v */
function normalize(v) {
    const length = Math.hypot(v[0], v[1], v[2] ?? 0);
    return length > 0 ? [v[0] / length, v[1] / length, (v[2] ?? 0) / length] : [0, 1, 0];
}

/**
 * A random unit vector within `angle` radians of `axis` (uniform over the cap).
 * @param {number[]} axis @param {number} angle @param {() => number} random
 */
function coneDirection(axis, angle, random) {
    const cosAngle = Math.cos(angle);
    const z = cosAngle + (1 - cosAngle) * random();
    const phi = random() * Math.PI * 2;
    const ring = Math.sqrt(Math.max(0, 1 - z * z));
    const local = [ring * Math.cos(phi), ring * Math.sin(phi), z];
    // Basis around the axis.
    const helper = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = normalize(cross(helper, axis)), w = cross(axis, u);
    return [
        u[0] * local[0] + w[0] * local[1] + axis[0] * local[2],
        u[1] * local[0] + w[1] * local[1] + axis[1] * local[2],
        u[2] * local[0] + w[2] * local[1] + axis[2] * local[2],
    ];
}

/** @param {number[]} a @param {number[]} b */
function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Deterministic random numbers (mulberry32) for a fixed `seed`. @param {number} seed */
function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
