// @ts-check
/**
 * Environment time: the day phase (0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset) that every
 * time-of-day curve is evaluated at.
 *
 * - `fixed`: always `time.phase`.
 * - `cycle`: local and decorative. Starts at `time.phase`, advances with the game's frame time
 *   (`speed` days per `dayLength` seconds); pausing the game pauses it.
 * - `shared`: world state that every client agrees on. The phase is a pure function of an
 *   authoritative time reference: `phase = time.phase + (now - epoch) / dayLength`, with `epoch`,
 *   `seed` and `now` from an injected provider (`SharedTimeProvider` or any object with
 *   `Sample()`). The engine never talks to the network: the game obtains the epoch, seed and
 *   server time however it likes (initial sync, occasional resync) and hands them to the
 *   provider; between syncs the provider runs on the local clock plus the measured offset. Same
 *   epoch + seed + time → same environment state on every machine.
 *
 * Nothing in the environment affects gameplay; games must not base rules on it.
 */

/**
 * What a shared-time provider reports.
 * @typedef {Object} SharedTimeSample
 * @property {number} now - Authoritative time, ms (e.g. server clock).
 * @property {number} epoch - Time (ms) at which the day phase was `time.phase`.
 * @property {number} seed - World seed for deterministic variation (layers, later weather).
 * @property {Object|null} [state] - Optional authoritative environment state (e.g. weather) passed to layers as is.
 */

/** @typedef {{Sample: () => SharedTimeSample}} SharedTimeSource */

/**
 * A shared-time provider fed by the game: authoritative time = local clock + offset.
 */
export class SharedTimeProvider {
    /**
     * @param {Object} [options]
     * @param {number} [options.epoch=0] - Authoritative epoch, ms.
     * @param {number} [options.seed=0] - World seed.
     * @param {number|null} [options.serverTime] - Authoritative time at sync (ms); omitted: the local clock is trusted.
     * @param {number} [options.localTime] - Local clock reading taken with serverTime (default: now).
     * @param {Object|null} [options.state=null] - Authoritative environment state.
     * @param {() => number} [options.clock=Date.now] - Local clock, ms.
     */
    constructor({ epoch = 0, seed = 0, serverTime = null, localTime, state = null, clock = () => Date.now() } = {}) {
        this.clock = clock;
        this.epoch = epoch;
        this.seed = seed;
        this.state = state;
        this.offset = 0;
        if (serverTime !== null && serverTime !== undefined) this.offset = serverTime - (localTime ?? clock());
    }

    /**
     * Applies a resync from the game (any field may be omitted). Never called per frame.
     * @param {{serverTime?: number, localTime?: number, epoch?: number, seed?: number, state?: Object|null}} sync
     * @returns {this}
     */
    Resync({ serverTime, localTime, epoch, seed, state } = {}) {
        if (Number.isFinite(serverTime)) this.offset = /** @type {number} */ (serverTime) - (localTime ?? this.clock());
        if (Number.isFinite(epoch)) this.epoch = /** @type {number} */ (epoch);
        if (Number.isInteger(seed)) this.seed = /** @type {number} */ (seed);
        if (state !== undefined) this.state = state;
        return this;
    }

    /** @returns {number} Authoritative time now, ms. */
    Now() {
        return this.clock() + this.offset;
    }

    /** @returns {SharedTimeSample} */
    Sample() {
        return { now: this.Now(), epoch: this.epoch, seed: this.seed, state: this.state };
    }
}

/**
 * Deterministic hash in [0, 1) of integers (seed, day, salt): the same inputs give the same value
 * on every machine. Layers use it for per-day variation.
 * @param {number} seed @param {number} day @param {number} [salt=0]
 * @returns {number}
 */
export function EnvironmentRandom(seed, day, salt = 0) {
    let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(day | 0, 0x85ebca77) ^ Math.imul(salt | 0, 0xc2b2ae3d)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** @typedef {{phase: number, day: number, seed: number, time: number, shared: Object|null}} ClockSample */

export class EnvironmentClock {
    /**
     * @param {{mode?: string, phase?: number, dayLength?: number, speed?: number, epoch?: number, seed?: number}} [time] - The profile's time block.
     * @param {{provider?: SharedTimeSource|null}} [options] - Shared mode: the game's provider (default: the local clock with the profile's epoch and seed).
     */
    constructor(time = {}, { provider = null } = {}) {
        this.mode = time.mode ?? "fixed";
        this.startPhase = time.phase ?? 0.5;
        this.dayLength = time.dayLength ?? 1200;
        this.speed = time.speed ?? 1;
        this.seed = time.seed ?? 0;
        this.elapsed = 0;
        /** @type {SharedTimeSource|null} */
        this.provider = this.mode === "shared" ? provider ?? new SharedTimeProvider({ epoch: time.epoch ?? 0, seed: this.seed }) : null;
    }

    /**
     * Advances local time (cycle mode; fixed and shared ignore it).
     * @param {number} dt - Seconds.
     */
    Advance(dt) {
        if (Number.isFinite(dt) && dt > 0) this.elapsed += dt;
    }

    /**
     * The clock now; `frozen` (quality 0) pins the phase to `time.phase`.
     * @param {boolean} [frozen=false]
     * @param {ClockSample} [out]
     * @returns {ClockSample}
     */
    Sample(frozen = false, out = { phase: 0, day: 0, seed: 0, time: 0, shared: null }) {
        out.seed = this.seed; out.shared = null; out.time = this.elapsed;
        let days = 0;
        if (this.mode === "cycle") days = (this.elapsed * this.speed) / this.dayLength;
        else if (this.mode === "shared" && this.provider) {
            const sample = this.provider.Sample();
            const ms = sample.now - sample.epoch;
            days = ms / (this.dayLength * 1000);
            out.seed = sample.seed ?? this.seed;
            out.shared = sample.state ?? null;
            out.time = ms / 1000;
        }
        if (frozen) days = 0;
        const t = this.startPhase + days;
        out.day = Math.floor(t);
        out.phase = t - out.day;
        return out;
    }

    /**
     * Shows a given phase now (editor scrubber, cutscenes): fixed and cycle restart from it;
     * shared time cannot be moved locally and is left alone.
     * @param {number} phase
     */
    Seek(phase) {
        if (this.mode === "shared") return;
        this.startPhase = phase - Math.floor(phase);
        this.elapsed = 0;
    }
}
