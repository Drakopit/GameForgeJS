/**
 * Deterministic hash in [0, 1) of integers (seed, day, salt): the same inputs give the same value
 * on every machine. Layers use it for per-day variation.
 * @param {number} seed @param {number} day @param {number} [salt=0]
 * @returns {number}
 */
export function EnvironmentRandom(seed: number, day: number, salt?: number): number;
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
    constructor({ epoch, seed, serverTime, localTime, state, clock }?: {
        epoch?: number;
        seed?: number;
        serverTime?: number | null;
        localTime?: number;
        state?: any | null;
        clock?: () => number;
    });
    clock: () => number;
    epoch: number;
    seed: number;
    state: any;
    offset: number;
    /**
     * Applies a resync from the game (any field may be omitted). Never called per frame.
     * @param {{serverTime?: number, localTime?: number, epoch?: number, seed?: number, state?: Object|null}} sync
     * @returns {this}
     */
    Resync({ serverTime, localTime, epoch, seed, state }?: {
        serverTime?: number;
        localTime?: number;
        epoch?: number;
        seed?: number;
        state?: any | null;
    }): this;
    /** @returns {number} Authoritative time now, ms. */
    Now(): number;
    /** @returns {SharedTimeSample} */
    Sample(): SharedTimeSample;
}
/** @typedef {{phase: number, day: number, seed: number, time: number, shared: Object|null}} ClockSample */
export class EnvironmentClock {
    /**
     * @param {{mode?: string, phase?: number, dayLength?: number, speed?: number, epoch?: number, seed?: number}} [time] - The profile's time block.
     * @param {{provider?: SharedTimeSource|null}} [options] - Shared mode: the game's provider (default: the local clock with the profile's epoch and seed).
     */
    constructor(time?: {
        mode?: string;
        phase?: number;
        dayLength?: number;
        speed?: number;
        epoch?: number;
        seed?: number;
    }, { provider }?: {
        provider?: SharedTimeSource | null;
    });
    mode: string;
    startPhase: number;
    dayLength: number;
    speed: number;
    seed: number;
    elapsed: number;
    /** @type {SharedTimeSource|null} */
    provider: SharedTimeSource | null;
    /**
     * Advances local time (cycle mode; fixed and shared ignore it).
     * @param {number} dt - Seconds.
     */
    Advance(dt: number): void;
    /**
     * The clock now; `frozen` (quality 0) pins the phase to `time.phase`.
     * @param {boolean} [frozen=false]
     * @param {ClockSample} [out]
     * @returns {ClockSample}
     */
    Sample(frozen?: boolean, out?: ClockSample): ClockSample;
    /**
     * Shows a given phase now (editor scrubber, cutscenes): fixed and cycle restart from it;
     * shared time cannot be moved locally and is left alone.
     * @param {number} phase
     */
    Seek(phase: number): void;
}
/**
 * What a shared-time provider reports.
 */
export type SharedTimeSample = {
    /**
     * - Authoritative time, ms (e.g. server clock).
     */
    now: number;
    /**
     * - Time (ms) at which the day phase was `time.phase`.
     */
    epoch: number;
    /**
     * - World seed for deterministic variation (layers, later weather).
     */
    seed: number;
    /**
     * - Optional authoritative environment state (e.g. weather) passed to layers as is.
     */
    state?: any | null;
};
export type SharedTimeSource = {
    Sample: () => SharedTimeSample;
};
export type ClockSample = {
    phase: number;
    day: number;
    seed: number;
    time: number;
    shared: any | null;
};
