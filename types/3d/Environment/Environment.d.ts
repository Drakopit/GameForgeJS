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
 *
 * Sky layers (sun, moon, stars, clouds, distant `parallax` bands) are drawn in the sky pass, so
 * they need a `sky` block and are off at quality 0; their GLSL gets cheaper at 1 (fewer noise
 * octaves, no glow or twinkle or cloud self-shadowing). The profile's `grading` applies from its
 * `minQuality` (default 1); vignette and LUT from quality 2.
 *
 * Image-based lighting (`lighting.ibl`, quality 1+): an EnvironmentLight (`ibl`) added to the
 * scene while attached, lighting `brdf: "ggx"` materials. Its source is the profile's sky
 * (`image: "sky"`, the default) or an equirect `.hdr` panorama named in resources.json `images`
 * (`assets.image(name)` gives its `{ width, height, data }`; until it has loaded there is no light).
 * `intensity` (a curve) and `rotation` (degrees) apply every frame without a new bake; a sky source
 * is baked again by SetProfile and SetPhase, not by Update (re-bake with `ibl.Invalidate()`). A
 * profile without `lighting.ibl` adds nothing.
 *
 * Weather (`weather.wetness`, a 0..1 curve): `state.wetness`. The renderer draws every material
 * with `wetResponse` > 0 at least `wetResponse` x that wet (`SurfaceWetness`): a `brdf: "ggx"`
 * StandardMaterial darkens, gets glossier and fills its `puddleMask` with puddles; a
 * SurfaceMaterial takes its own wet look. Materials are not modified (their own `wetness` stays as
 * authored); a profile without `weather` changes nothing. For wetting that follows rain over time,
 * see WetSurfaceResponse.
 *
 * Volumetric fog (`atmosphere.volumetric`, G15, from quality 2 unless its `minQuality` says
 * otherwise): `state.volumetric`, given to `scene.volumetric` and drawn by a WebGL3DRenderer whose
 * own `volumetric` is null (see Render3D/Post/Volumetric.js). `density`, `heightDensity`,
 * `lightScattering` and `color` are curves over the day (a misty morning, a clear noon); without a
 * `color` the fog's colour is used. A profile without it leaves `scene.volumetric` alone.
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
    /** The grade this environment gives `scene.grading` (profile `grading`; see ColorGrading.js). */
    grading: ColorGrading;
    /** @type {EnvironmentState} */
    state: EnvironmentState;
    /** @type {EnvironmentLight|null} The image-based light of `lighting.ibl` (null without one, or while its image loads). */
    ibl: EnvironmentLight | null;
    /** @type {any} The source `ibl` was made from ("sky" or the HDR data). */
    iblSource: any;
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
    /**
     * G15: the volumetric settings this environment gives `scene.volumetric` (see `state.volumetric`).
     * @type {import("../Render3D/Post/Volumetric.js").VolumetricSettings}
     */
    volumetric: import("../Render3D/Post/Volumetric.js").VolumetricSettings;
    /** Live layers in profile order: sky bodies, atmosphere layers, distant layers. */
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
        gradeExposure: import("./EnvironmentCurve.js").CompiledCurve;
        gradeTint: import("./EnvironmentCurve.js").CompiledCurve;
        gradeContrast: import("./EnvironmentCurve.js").CompiledCurve;
        gradeSaturation: import("./EnvironmentCurve.js").CompiledCurve;
        iblIntensity: import("./EnvironmentCurve.js").CompiledCurve;
        wetness: import("./EnvironmentCurve.js").CompiledCurve;
        volumetricDensity: import("./EnvironmentCurve.js").CompiledCurve;
        volumetricHeightDensity: import("./EnvironmentCurve.js").CompiledCurve;
        volumetricScattering: import("./EnvironmentCurve.js").CompiledCurve;
        volumetricColor: import("./EnvironmentCurve.js").CompiledCurve;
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
    /**
     * The direction *to* a body that follows the sun's path at a day phase (the sun at the phase;
     * the moon at phase + 0.5), unit length. `elevationScale` lowers the drawn elevation (e.g. to
     * keep a body inside an orthographic camera's virtual sky) without moving sunrise or sunset.
     * @param {number} phase
     * @param {number[]} [out]
     * @param {number} [elevationScale=1]
     * @returns {number[]} out
     */
    BodyDirection(phase: number, out?: number[], elevationScale?: number): number[];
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
    /**
     * - The grade in use (null: the profile has none, it is disabled, or below its minQuality).
     */
    grading: ColorGrading | null;
    /**
     * - `lighting.ibl.intensity` at the phase (1 without it).
     */
    iblIntensity: number;
    /**
     * - `weather.wetness` at the phase, 0..1 (0 without it).
     */
    wetness: number;
    /**
     * - `atmosphere.volumetric` at the
     * phase (null without it, disabled, or below its minQuality, 2 by default): what `scene.volumetric` gets.
     */
    volumetric: import("../Render3D/Post/Volumetric.js").VolumetricSettings | null;
};
import { Component } from "../../core/Component.js";
import { Sky } from "../Render3D/Sky/Sky.js";
import { ColorGrading } from "../Render3D/Grading/ColorGrading.js";
import { EnvironmentLight } from "../Render3D/Light/EnvironmentLight.js";
import { EnvironmentProfile } from "./EnvironmentProfile.js";
import { EnvironmentClock } from "./EnvironmentClock.js";
