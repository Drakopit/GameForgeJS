/**
 * The environment of a scene: sky, fog, lights and shared environment uniforms over a day,
 * driven by a validated profile (`gameforge.environment/1`).
 *
 * Attach it to a Scene3D (`Attach`); every `Update(dt)` (or, added to a GameObject, every
 * `OnUpdate`) advances its clock, evaluates the profile's curves and writes `scene.sky`,
 * `scene.fog`, `scene.backgroundColor` and the scene's first directional / ambient / hemisphere
 * lights, for the blocks the profile has (others stay as the scene set them). `Detach` restores
 * them. It never adds meshes, colliders or anything pickable: the playable world is untouched.
 *
 * Quality levels (the game maps its own presets to one; the engine knows no presets):
 * - 0: cheapest. No sky pass (the background is the horizon colour), time fixed at
 *   `time.phase`, no height fog, only static layers with `minQuality` 0.
 * - 1: gradient sky (image and custom skies fall back to their gradient colours), animated time,
 *   height fog, layers up to `minQuality` 1.
 * - 2: the profile's sky; layers up to 2.  - 3: everything.
 */
export class Environment extends Component {
    /**
     * An Environment from a profile, its JSON, or a scene's `settings.environment` reference
     * (`"name"`, `{ profile: "name", overrides }` or an inline profile) resolved through `assets.json`.
     * @param {any} source
     * @param {Object} [options] - As the constructor, plus `assets.json(name)` for named profiles.
     * @returns {Environment}
     */
    static From(source: any, options?: any): Environment;
    /**
     * The profile document a scene's `settings.environment` names.
     * @param {any} source - Profile, inline JSON, `"name"` or `{ profile: "name" | {...}, overrides }`.
     * @param {{json?: (name: string) => any}|null} [assets]
     * @returns {EnvironmentProfile|Object}
     */
    static Resolve(source: any, assets?: {
        json?: (name: string) => any;
    } | null): EnvironmentProfile | any;
    /**
     * @param {Object} options
     * @param {EnvironmentProfile|Object} options.profile - Profile (validated here if plain JSON).
     * @param {number} [options.quality=3] - Quality level 0..3.
     * @param {import("./EnvironmentClock.js").SharedTimeSource|null} [options.provider] - Shared-time provider (time.mode "shared").
     * @param {{image?: (name: string) => any}|null} [options.assets] - Resolves image names (sky images) to images.
     */
    constructor({ profile, quality, provider, assets }: {
        profile: EnvironmentProfile | any;
        quality?: number;
        provider?: import("./EnvironmentClock.js").SharedTimeSource | null;
        assets?: {
            image?: (name: string) => any;
        } | null;
    });
    isEnvironment: boolean;
    assets: {
        image?: (name: string) => any;
    };
    provider: import("./EnvironmentClock.js").SharedTimeSource;
    quality: number;
    scene: any;
    /** @type {any} What Attach found on the scene (restored by Detach). */
    saved: any;
    background: number[];
    sky: Sky;
    /** @type {EnvironmentState} */
    state: EnvironmentState;
    fog: {
        mode: string;
        color: number[];
        near: number;
        far: number;
        density: number;
        height: {
            density: number;
            base: number;
            falloff: number;
        };
    };
    /** Live layers by group (built-in E1 types are declared no-ops). */
    layers: any[];
    clockSample: {
        phase: number;
        day: number;
        seed: number;
        time: number;
        shared: any;
    };
    scratch: number[];
    /**
     * Replaces the profile (validated), keeping the attachment (editor preview, zone change).
     * @param {EnvironmentProfile|Object} profile
     * @returns {this}
     */
    SetProfile(profile: EnvironmentProfile | any): this;
    profile: EnvironmentProfile;
    clock: EnvironmentClock;
    curves: {
        zenith: import("./EnvironmentCurve.js").CompiledCurve;
        horizon: import("./EnvironmentCurve.js").CompiledCurve;
        ground: import("./EnvironmentCurve.js").CompiledCurve;
        exposure: import("./EnvironmentCurve.js").CompiledCurve;
        sunGlow: import("./EnvironmentCurve.js").CompiledCurve;
        haze: import("./EnvironmentCurve.js").CompiledCurve;
        sunElevation: import("./EnvironmentCurve.js").CompiledCurve;
        sunColor: import("./EnvironmentCurve.js").CompiledCurve;
        sunIntensity: import("./EnvironmentCurve.js").CompiledCurve;
        fogColor: import("./EnvironmentCurve.js").CompiledCurve;
        fogDensity: import("./EnvironmentCurve.js").CompiledCurve;
        heightDensity: import("./EnvironmentCurve.js").CompiledCurve;
        ambientColor: import("./EnvironmentCurve.js").CompiledCurve;
        ambientIntensity: import("./EnvironmentCurve.js").CompiledCurve;
        hemisphereSky: import("./EnvironmentCurve.js").CompiledCurve;
        hemisphereGround: import("./EnvironmentCurve.js").CompiledCurve;
        hemisphereIntensity: import("./EnvironmentCurve.js").CompiledCurve;
        background: import("./EnvironmentCurve.js").CompiledCurve;
        windStrength: import("./EnvironmentCurve.js").CompiledCurve;
    };
    /**
     * Sets the quality level 0..3 (see the class notes) and re-applies.
     * @param {number} level
     * @returns {this}
     */
    SetQuality(level: number): this;
    /**
     * Shows a day phase now (editor time scrubber, cutscenes); shared time is not moved.
     * @param {number} phase
     * @returns {this}
     */
    SetPhase(phase: number): this;
    /**
     * Drives a scene: remembers what it changes (restored by Detach) and applies now.
     * @param {Object} scene - Scene3D.
     * @returns {this}
     */
    Attach(scene: any): this;
    /**
     * Advances the clock (not at quality 0), evaluates and applies. Call once per frame, or add
     * the Environment to a GameObject (OnUpdate); Level3D updates a scene's unowned Environment.
     * @param {number} dt - Seconds.
     */
    Update(dt: number): void;
    /**
     * Evaluates every curve at the clock's phase (or `phase`) into `state`. Pure: no scene access.
     * @param {number} [phase]
     * @returns {EnvironmentState}
     */
    Evaluate(phase?: number): EnvironmentState;
    /** Writes the evaluated state to the attached scene (only the blocks the profile has). */
    Apply(): void;
    #private;
}
/**
 * Shared environment state, evaluated from the profile at the current day phase. The renderer
 * uploads part of it as the `gf_env` uniforms (`uEnvTime`, `uEnvDayPhase`, `uEnvSunDirection`,
 * `uEnvSunColor`, `uEnvWind`); layers and game code may read the rest. Updated in place.
 */
export type EnvironmentState = {
    /**
     * - Day phase 0..1.
     */
    phase: number;
    /**
     * - Whole days since the clock's start (or the shared epoch).
     */
    day: number;
    /**
     * - World seed (shared mode: the provider's).
     */
    seed: number;
    /**
     * - Seconds on the environment clock.
     */
    time: number;
    /**
     * - Authoritative state from a shared-time provider.
     */
    shared: any | null;
    /**
     * - Quality level 0..3 in use.
     */
    quality: number;
    /**
     * - Direction sunlight travels (true sun position, may point up at night).
     */
    sunDirection: number[];
    /**
     * - The driven light's direction (elevation clamped to `lighting.sun.minElevation`).
     */
    sunLightDirection: number[];
    /**
     * - Degrees above the horizon.
     */
    sunElevation: number;
    sunColor: number[];
    sunIntensity: number;
    /**
     * - colour × intensity.
     */
    sunLight: number[];
    skyZenith: number[];
    skyHorizon: number[];
    skyGround: number[];
    skyExposure: number;
    skySunGlow: number;
    skyHaze: number;
    ambientColor: number[];
    ambientIntensity: number;
    hemisphereSky: number[];
    hemisphereGround: number[];
    hemisphereIntensity: number;
    background: number[];
    /**
     * - xyz: direction × strength, w: gust.
     */
    wind: number[];
    fog: {
        mode: string;
        color: number[];
        near: number;
        far: number;
        density: number;
        height: {
            density: number;
            base: number;
            falloff: number;
        };
    } | null;
};
import { Component } from "../../core/Component.js";
import { Sky } from "../Render3D/Sky/Sky.js";
import { EnvironmentProfile } from "./EnvironmentProfile.js";
import { EnvironmentClock } from "./EnvironmentClock.js";
