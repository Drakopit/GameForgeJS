// @ts-check
import { Component } from "../../core/Component.js";
import { Sky } from "../Render3D/Sky/Sky.js";
import { ColorGrading } from "../Render3D/Grading/ColorGrading.js";
import { EnvironmentLight } from "../Render3D/Light/EnvironmentLight.js";
import { VOLUMETRIC_DEFAULTS } from "../Render3D/Post/Volumetric.js";
import { CompileCurve, EvaluateCurve } from "./EnvironmentCurve.js";
import { EnvironmentClock } from "./EnvironmentClock.js";
import { EnvironmentLayerType } from "./EnvironmentLayers.js";
import { EnvironmentProfile } from "./EnvironmentProfile.js";

/**
 * Shared environment state, evaluated from the profile at the current day phase. The renderer
 * uploads part of it as the `gf_env` uniforms (`uEnvTime`, `uEnvDayPhase`, `uEnvSunDirection`,
 * `uEnvSunColor`, `uEnvWind`); layers and game code may read the rest. Updated in place.
 * @typedef {Object} EnvironmentState
 * @property {number} phase - Day phase 0..1.
 * @property {number} day - Whole days since the clock's start (or the shared epoch).
 * @property {number} seed - World seed (shared mode: the provider's).
 * @property {number} time - Seconds on the environment clock.
 * @property {Object|null} shared - Authoritative state from a shared-time provider.
 * @property {number} quality - Quality level 0..3 in use.
 * @property {number[]} sunDirection - Direction sunlight travels (true sun position, may point up at night).
 * @property {number[]} sunLightDirection - The driven light's direction (elevation clamped to `lighting.sun.minElevation`).
 * @property {number} sunElevation - Degrees above the horizon.
 * @property {number[]} sunColor @property {number} sunIntensity @property {number[]} sunLight - colour × intensity.
 * @property {number[]} skyZenith @property {number[]} skyHorizon @property {number[]} skyGround
 * @property {number} skyExposure @property {number} skySunGlow @property {number} skyHaze
 * @property {number[]} ambientColor @property {number} ambientIntensity
 * @property {number[]} hemisphereSky @property {number[]} hemisphereGround @property {number} hemisphereIntensity
 * @property {number[]} background @property {number[]} wind - xyz: direction × strength, w: gust.
 * @property {{mode: string, color: number[], near: number, far: number, density: number, height: {density: number, base: number, falloff: number}}|null} fog
 * @property {ColorGrading|null} grading - The grade in use (null: the profile has none, it is disabled, or below its minQuality).
 * @property {number} iblIntensity - `lighting.ibl.intensity` at the phase (1 without it).
 * @property {number} wetness - `weather.wetness` at the phase, 0..1 (0 without it).
 * @property {import("../Render3D/Post/Volumetric.js").VolumetricSettings|null} volumetric - `atmosphere.volumetric` at the
 *   phase (null without it, disabled, or below its minQuality, 2 by default): what `scene.volumetric` gets.
 */

const DEG = Math.PI / 180;
/** Copies an RGB / XYZ triple into `target` (a new array when there is none). */
const copy3 = (target, source) => {
    const out = Array.isArray(target) || ArrayBuffer.isView(target) ? target : [0, 0, 0];
    out[0] = source[0]; out[1] = source[1]; out[2] = source[2];
    return out;
};
const clampQuality = level => Math.min(3, Math.max(0, Math.round(Number(level) || 0)));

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
     * @param {Object} options
     * @param {EnvironmentProfile|Object} options.profile - Profile (validated here if plain JSON).
     * @param {number} [options.quality=3] - Quality level 0..3.
     * @param {import("./EnvironmentClock.js").SharedTimeSource|null} [options.provider] - Shared-time provider (time.mode "shared").
     * @param {{image?: (name: string) => any}|null} [options.assets] - Resolves image names (sky images) to images.
     */
    constructor({ profile, quality = 3, provider = null, assets = null }) {
        super();
        this.isEnvironment = true;
        this.assets = assets;
        this.provider = provider;
        this.quality = clampQuality(quality);
        this.scene = null;
        /** @type {any} What Attach found on the scene (restored by Detach). */
        this.saved = null;
        this.background = [0, 0, 0, 1];
        this.sky = new Sky();
        /** The grade this environment gives `scene.grading` (profile `grading`; see ColorGrading.js). */
        this.grading = new ColorGrading();
        /** @type {EnvironmentState} */
        this.state = {
            phase: 0, day: 0, seed: 0, time: 0, shared: null, quality: this.quality,
            sunDirection: [0, -1, 0], sunLightDirection: [0, -1, 0], sunElevation: 90, sunColor: [1, 1, 1], sunIntensity: 0, sunLight: [0, 0, 0],
            skyZenith: [0, 0, 0], skyHorizon: [0, 0, 0], skyGround: [0, 0, 0], skyExposure: 1, skySunGlow: 0, skyHaze: 0,
            ambientColor: [1, 1, 1], ambientIntensity: 0, hemisphereSky: [0, 0, 0], hemisphereGround: [0, 0, 0], hemisphereIntensity: 0,
            background: [0, 0, 0], wind: [0, 0, 0, 0], fog: null, grading: null, iblIntensity: 1, wetness: 0, volumetric: null,
        };
        /** @type {EnvironmentLight|null} The image-based light of `lighting.ibl` (null without one, or while its image loads). */
        this.ibl = null;
        /** @type {any} The source `ibl` was made from ("sky" or the HDR data). */
        this.iblSource = null;
        this.fog = { mode: "linear", color: [0, 0, 0], near: 0, far: 0, density: 0, height: { density: 0, base: 0, falloff: 1 } };
        /**
         * G15: the volumetric settings this environment gives `scene.volumetric` (see `state.volumetric`).
         * @type {import("../Render3D/Post/Volumetric.js").VolumetricSettings}
         */
        this.volumetric = { ...VOLUMETRIC_DEFAULTS };
        /** Live layers in profile order: sky bodies, atmosphere layers, distant layers. */
        this.layers = [];
        this.clockSample = { phase: 0, day: 0, seed: 0, time: 0, shared: null };
        this.scratch = [0, 0, 0];
        this.SetProfile(profile);
    }

    /**
     * An Environment from a profile, its JSON, or a scene's `settings.environment` reference
     * (`"name"`, `{ profile: "name", overrides }` or an inline profile) resolved through `assets.json`.
     * @param {any} source
     * @param {Object} [options] - As the constructor, plus `assets.json(name)` for named profiles.
     * @returns {Environment}
     */
    static From(source, options = {}) {
        return new Environment({ ...options, profile: Environment.Resolve(source, /** @type {any} */ (options).assets) });
    }

    /**
     * The profile document a scene's `settings.environment` names.
     * @param {any} source - Profile, inline JSON, `"name"` or `{ profile: "name" | {...}, overrides }`.
     * @param {{json?: (name: string) => any}|null} [assets]
     * @returns {EnvironmentProfile|Object}
     */
    static Resolve(source, assets = null) {
        if (source instanceof EnvironmentProfile) return source;
        const named = name => {
            const document = assets?.json?.(name) ?? null;
            if (!document) throw new Error(`Environment profile "${name}" is not loaded (list its .gfenv.json in resources.json "jsons").`);
            return document;
        };
        if (typeof source === "string") return named(source);
        if (source && typeof source === "object" && "profile" in source && !("schema" in source)) {
            const base = typeof source.profile === "string" ? named(source.profile) : source.profile;
            return EnvironmentProfile.Merge(base instanceof EnvironmentProfile ? base.document : base, source.overrides);
        }
        return source;
    }

    /**
     * Replaces the profile (validated), keeping the attachment (editor preview, zone change).
     * @param {EnvironmentProfile|Object} profile
     * @returns {this}
     */
    SetProfile(profile) {
        this.profile = profile instanceof EnvironmentProfile ? profile : EnvironmentProfile.Parse(profile);
        const d = this.profile.document;
        this.clock = new EnvironmentClock(d.time ?? {}, { provider: this.provider });
        const sky = d.sky ?? {}, sun = sky.sun ?? {}, atmosphere = d.atmosphere ?? {}, fog = atmosphere.fog ?? {}, lighting = d.lighting ?? {};
        this.curves = {
            zenith: CompileCurve(sky.zenith, "color", [0.24, 0.45, 0.78]),
            horizon: CompileCurve(sky.horizon, "color", [0.7, 0.8, 0.9]),
            ground: CompileCurve(sky.ground ?? sky.horizon, "color", [0.35, 0.36, 0.34]),
            exposure: CompileCurve(sky.exposure, "number", 1),
            sunGlow: CompileCurve(sky.sunGlow, "number", 0),
            haze: CompileCurve(sky.haze, "number", 0.6),
            sunElevation: sun.elevation === undefined ? null : CompileCurve(sun.elevation, "number", 45),
            sunColor: CompileCurve(sun.color, "color", [1, 0.96, 0.86]),
            sunIntensity: CompileCurve(sun.intensity, "number", 1.6),
            fogColor: fog.color === "sky" ? null : CompileCurve(fog.color, "color", [0.6, 0.65, 0.7]),
            fogDensity: CompileCurve(fog.density, "number", 0.02),
            heightDensity: CompileCurve(fog.height?.density, "number", 0),
            ambientColor: CompileCurve(lighting.ambient?.color, "color", [1, 1, 1]),
            ambientIntensity: CompileCurve(lighting.ambient?.intensity, "number", 0.12),
            hemisphereSky: CompileCurve(lighting.hemisphere?.sky, "color", [0.6, 0.7, 0.85]),
            hemisphereGround: CompileCurve(lighting.hemisphere?.ground, "color", [0.25, 0.22, 0.18]),
            hemisphereIntensity: CompileCurve(lighting.hemisphere?.intensity, "number", 0.3),
            background: lighting.background === undefined || lighting.background === "sky" ? null : CompileCurve(lighting.background, "color"),
            windStrength: CompileCurve(atmosphere.wind?.strength, "number", 0),
            gradeExposure: CompileCurve(d.grading?.exposure, "number", 1),
            gradeTint: CompileCurve(d.grading?.tint, "color", [1, 1, 1]),
            gradeContrast: CompileCurve(d.grading?.contrast, "number", 1),
            gradeSaturation: CompileCurve(d.grading?.saturation, "number", 1),
            iblIntensity: CompileCurve(lighting.ibl?.intensity, "number", 1),
            wetness: CompileCurve(d.weather?.wetness, "number", 0),
            volumetricDensity: CompileCurve(atmosphere.volumetric?.density, "number", VOLUMETRIC_DEFAULTS.density),
            volumetricHeightDensity: CompileCurve(atmosphere.volumetric?.heightDensity, "number", VOLUMETRIC_DEFAULTS.heightDensity),
            volumetricScattering: CompileCurve(atmosphere.volumetric?.lightScattering, "number", VOLUMETRIC_DEFAULTS.lightScattering),
            volumetricColor: atmosphere.volumetric?.color === undefined ? null : CompileCurve(atmosphere.volumetric.color, "color"),
        };
        // A sky source follows the new profile's sky: bake it again.
        if (this.iblSource === "sky") this.ibl?.Invalidate();
        this.#buildLayers();
        this.Evaluate();
        if (this.scene) this.Apply();
        return this;
    }

    /**
     * Sets the quality level 0..3 (see the class notes) and re-applies.
     * @param {number} level
     * @returns {this}
     */
    SetQuality(level) {
        const quality = clampQuality(level);
        if (quality === this.quality) return this;
        this.quality = quality;
        this.#buildLayers();
        this.Evaluate();
        if (this.scene) this.Apply();
        return this;
    }

    /**
     * Shows a day phase now (editor time scrubber, cutscenes); shared time is not moved.
     * @param {number} phase
     * @returns {this}
     */
    SetPhase(phase) {
        this.clock.Seek(phase);
        if (this.iblSource === "sky") this.ibl?.Invalidate();
        this.Evaluate();
        if (this.scene) this.Apply();
        return this;
    }

    /**
     * Drives a scene: remembers what it changes (restored by Detach) and applies now.
     * @param {Object} scene - Scene3D.
     * @returns {this}
     */
    Attach(scene) {
        if (this.scene && this.scene !== scene) this.Detach();
        this.scene = scene;
        const lights = this.#lights();
        this.saved = {
            sky: scene.sky, fog: scene.fog, backgroundColor: scene.backgroundColor, grading: scene.grading ?? null, volumetric: scene.volumetric ?? null,
            lights: lights.map(light => light && { light, direction: light.direction && [...light.direction], color: light.color && [...light.color],
                intensity: light.intensity, skyColor: light.skyColor && [...light.skyColor], groundColor: light.groundColor && [...light.groundColor] }),
        };
        scene.environment = this;
        this.Apply();
        return this;
    }

    /** Restores what Attach found and releases the layers. */
    Detach() {
        const scene = this.scene;
        if (!scene) return;
        const saved = this.saved;
        scene.sky = saved.sky; scene.fog = saved.fog; scene.backgroundColor = saved.backgroundColor;
        if (this.profile.document.grading || scene.grading === this.grading) scene.grading = saved.grading;
        if (this.profile.document.atmosphere?.volumetric || scene.volumetric === this.volumetric) scene.volumetric = saved.volumetric;
        for (const entry of saved.lights) if (entry) {
            const { light, ...values } = entry;
            for (const [key, value] of Object.entries(values)) if (value !== undefined) light[key] = value;
        }
        if (this.ibl) scene.Remove(this.ibl);
        if (scene.environment === this) scene.environment = null;
        this.scene = null;
    }

    /**
     * Advances the clock (not at quality 0), evaluates and applies. Call once per frame, or add
     * the Environment to a GameObject (OnUpdate); Level3D updates a scene's unowned Environment.
     * @param {number} dt - Seconds.
     */
    Update(dt) {
        if (this.quality > 0) this.clock.Advance(dt);
        this.Evaluate();
        if (this.scene) this.Apply();
        for (const layer of this.layers) layer.instance.Update?.(this.state, dt, this);
    }

    OnUpdate(dt) { this.Update(dt); }

    OnDestroy() {
        for (const layer of this.layers) layer.instance.Dispose?.();
        this.layers = [];
        this.Detach();
    }

    /**
     * Evaluates every curve at the clock's phase (or `phase`) into `state`. Pure: no scene access.
     * @param {number} [phase]
     * @returns {EnvironmentState}
     */
    Evaluate(phase) {
        const state = this.state, c = this.curves, d = this.profile.document, out = this.scratch;
        const sample = this.clock.Sample(this.quality === 0, this.clockSample);
        state.phase = phase ?? sample.phase; state.day = sample.day; state.seed = sample.seed;
        state.time = sample.time; state.shared = sample.shared; state.quality = this.quality;
        const p = state.phase;
        EvaluateCurve(c.zenith, p, state.skyZenith);
        EvaluateCurve(c.horizon, p, state.skyHorizon);
        EvaluateCurve(c.ground, p, state.skyGround);
        state.skyExposure = EvaluateCurve(c.exposure, p, out)[0];
        state.skySunGlow = EvaluateCurve(c.sunGlow, p, out)[0];
        state.skyHaze = EvaluateCurve(c.haze, p, out)[0];

        // Sun path: rises at 0.25 towards azimuth - 90°, peaks at noon (maxElevation), sets at 0.75.
        const elevation = this.#sunElevation(p);
        state.sunElevation = elevation;
        this.#travel(p, elevation, state.sunDirection);
        this.#travel(p, Math.max(elevation, d.lighting?.sun?.minElevation ?? 12), state.sunLightDirection);
        EvaluateCurve(c.sunColor, p, state.sunColor);
        state.sunIntensity = EvaluateCurve(c.sunIntensity, p, out)[0];
        for (let i = 0; i < 3; i++) state.sunLight[i] = state.sunColor[i] * state.sunIntensity;

        EvaluateCurve(c.ambientColor, p, state.ambientColor);
        state.ambientIntensity = EvaluateCurve(c.ambientIntensity, p, out)[0];
        EvaluateCurve(c.hemisphereSky, p, state.hemisphereSky);
        EvaluateCurve(c.hemisphereGround, p, state.hemisphereGround);
        state.hemisphereIntensity = EvaluateCurve(c.hemisphereIntensity, p, out)[0];
        if (c.background) EvaluateCurve(c.background, p, state.background);
        else for (let i = 0; i < 3; i++) state.background[i] = state.skyHorizon[i];

        const wind = d.atmosphere?.wind, strength = EvaluateCurve(c.windStrength, p, out)[0];
        const [wx, wz] = wind?.direction ?? [1, 0], length = Math.hypot(wx, wz) || 1;
        state.wind[0] = (wx / length) * strength; state.wind[1] = 0; state.wind[2] = (wz / length) * strength; state.wind[3] = wind?.gust ?? 0;

        const fog = d.atmosphere?.fog;
        if (!fog || fog.mode === "none") state.fog = null;
        else {
            const f = this.fog;
            f.mode = fog.mode ?? "linear";
            if (c.fogColor) EvaluateCurve(c.fogColor, p, f.color);
            else for (let i = 0; i < 3; i++) f.color[i] = state.skyHorizon[i];
            f.near = fog.near ?? 0; f.far = fog.far ?? 60;
            f.density = EvaluateCurve(c.fogDensity, p, out)[0];
            f.height.density = this.quality === 0 ? 0 : EvaluateCurve(c.heightDensity, p, out)[0];
            f.height.base = fog.height?.base ?? 0; f.height.falloff = fog.height?.falloff ?? 1;
            state.fog = f;
        }

        const grading = d.grading;
        if (!grading || grading.enabled === false || this.quality < (grading.minQuality ?? 1)) state.grading = null;
        else {
            const g = this.grading;
            g.enabled = true;
            g.exposure = EvaluateCurve(c.gradeExposure, p, out)[0];
            EvaluateCurve(c.gradeTint, p, g.tint);
            g.contrast = EvaluateCurve(c.gradeContrast, p, out)[0];
            g.saturation = EvaluateCurve(c.gradeSaturation, p, out)[0];
            g.lift = grading.lift ?? 0; g.gamma = grading.gamma ?? 1; g.gain = grading.gain ?? 1;
            // Quality 1: the core grade only (no vignette, no LUT).
            g.vignette = this.quality >= 2 ? grading.vignette ?? 0 : 0;
            g.lut = this.quality >= 2 && typeof grading.lut === "string" ? this.assets?.image?.(grading.lut) ?? grading.lut : null;
            g.lutStrength = grading.lutStrength ?? 1;
            state.grading = g;
        }
        state.iblIntensity = EvaluateCurve(c.iblIntensity, p, out)[0];
        state.wetness = Math.min(1, Math.max(0, EvaluateCurve(c.wetness, p, out)[0]));

        // G15: atmosphere.volumetric from its minQuality (2 by default); its colour left out: the fog's.
        const volumetric = d.atmosphere?.volumetric;
        if (!volumetric || volumetric.enabled === false || this.quality < (volumetric.minQuality ?? 2)) state.volumetric = null;
        else {
            const v = this.volumetric;
            for (const key of ["height", "heightFalloff", "anisotropy", "noise", "noiseScale", "noiseSpeed", "steps", "maxDistance", "localLights"])
                v[key] = volumetric[key] ?? VOLUMETRIC_DEFAULTS[key];
            v.enabled = true;
            v.density = EvaluateCurve(c.volumetricDensity, p, out)[0];
            v.heightDensity = EvaluateCurve(c.volumetricHeightDensity, p, out)[0];
            v.lightScattering = EvaluateCurve(c.volumetricScattering, p, out)[0];
            v.color = c.volumetricColor ? EvaluateCurve(c.volumetricColor, p, v.color ?? [0, 0, 0]) : null;
            state.volumetric = v;
        }
        return state;
    }

    /**
     * The direction *to* a body that follows the sun's path at a day phase (the sun at the phase;
     * the moon at phase + 0.5), unit length. `elevationScale` lowers the drawn elevation (e.g. to
     * keep a body inside an orthographic camera's virtual sky) without moving sunrise or sunset.
     * @param {number} phase
     * @param {number[]} [out]
     * @param {number} [elevationScale=1]
     * @returns {number[]} out
     */
    BodyDirection(phase, out = [0, 0, 0], elevationScale = 1) {
        const p = ((phase % 1) + 1) % 1;
        this.#travel(p, this.#sunElevation(p) * elevationScale, out);
        out[0] = -out[0]; out[1] = -out[1]; out[2] = -out[2];
        return out;
    }

    /** The sun's elevation (degrees) at a phase: the profile's curve or its daily arc. */
    #sunElevation(p) {
        if (this.curves.sunElevation) return EvaluateCurve(this.curves.sunElevation, p, this.scratch)[0];
        return (this.profile.document.sky?.sun?.maxElevation ?? 50) * Math.sin(2 * Math.PI * (p - 0.25));
    }

    /** The direction sunlight travels at a phase for an elevation (degrees). */
    #travel(p, elevation, target) {
        const azimuth = ((this.profile.document.sky?.sun?.azimuth ?? 150) + (p - 0.5) * 180) * DEG;
        target[0] = -Math.cos(elevation * DEG) * Math.sin(azimuth);
        target[1] = -Math.sin(elevation * DEG);
        target[2] = -Math.cos(elevation * DEG) * Math.cos(azimuth);
        return target;
    }

    /** Writes the evaluated state to the attached scene (only the blocks the profile has). */
    Apply() {
        const scene = this.scene, state = this.state, d = this.profile.document;
        if (!scene) return;
        if (d.sky) {
            scene.sky = this.quality === 0 ? null : this.#updateSky(d.sky);
            this.#setBackground(scene);
        } else if (d.lighting?.background !== undefined) {
            this.#setBackground(scene);
        }
        if (d.atmosphere?.fog) scene.fog = state.fog;
        if (d.atmosphere?.volumetric) scene.volumetric = state.volumetric;
        if (d.grading) scene.grading = state.grading ?? this.saved?.grading ?? null;
        const [directional, ambient, hemisphere] = this.#lights();
        if (directional && d.sky?.sun && d.lighting?.sun?.drive !== false) {
            directional.direction = copy3(directional.direction, state.sunLightDirection);
            directional.color = copy3(directional.color, state.sunColor);
            directional.intensity = state.sunIntensity;
        }
        if (ambient && d.lighting?.ambient) {
            if (d.lighting.ambient.color !== undefined) ambient.color = copy3(ambient.color, state.ambientColor);
            if (d.lighting.ambient.intensity !== undefined) ambient.intensity = state.ambientIntensity;
        }
        if (hemisphere && d.lighting?.hemisphere) {
            if (d.lighting.hemisphere.sky !== undefined) hemisphere.skyColor = copy3(hemisphere.skyColor, state.hemisphereSky);
            if (d.lighting.hemisphere.ground !== undefined) hemisphere.groundColor = copy3(hemisphere.groundColor, state.hemisphereGround);
            if (d.lighting.hemisphere.intensity !== undefined) hemisphere.intensity = state.hemisphereIntensity;
        }
        this.#applyIbl(scene);
    }

    /**
     * Keeps the scene's image-based light in step with `lighting.ibl`: made when its source is
     * available (a new one when the source changes), removed when the profile has none or at
     * quality 0, and given this frame's intensity and rotation.
     */
    #applyIbl(scene) {
        const definition = this.quality > 0 ? this.profile.document.lighting?.ibl : undefined;
        let source = null;
        if (definition) {
            const image = definition.image ?? "sky";
            if (image === "sky") source = "sky";
            else {
                const data = this.assets?.image?.(image);
                source = data && ArrayBuffer.isView(data.data) && data.width > 0 && data.height > 0 ? data : null;
            }
        }
        if (this.ibl && this.iblSource !== source) {
            scene.Remove(this.ibl);
            this.ibl = null;
            this.iblSource = null;
        }
        if (!source) return;
        if (!this.ibl) {
            this.ibl = new EnvironmentLight({ source });
            this.iblSource = source;
        }
        if (!scene.lights.includes(this.ibl)) scene.Add(this.ibl);
        this.ibl.intensity = this.state.iblIntensity;
        this.ibl.rotation = (definition.rotation ?? 0) * DEG;
    }

    /** The background colour (an array owned by the environment, so the scene's own is restored on Detach). */
    #setBackground(scene) {
        const background = this.background;
        copy3(background, this.state.background);
        background[3] = this.saved?.backgroundColor?.[3] ?? 1;
        scene.backgroundColor = background;
    }

    /** The Sky descriptor for this frame (type per quality level, params from the state). */
    #updateSky(definition) {
        const sky = this.sky, state = this.state, params = sky.params;
        const imageSky = definition.type === "cubemap" || definition.type === "equirect" || definition.type === "shader";
        const known = ["gradient", "procedural", "cubemap", "equirect", "shader"].includes(definition.type);
        sky.type = this.quality === 1 && (imageSky || definition.type === "procedural") ? "gradient"
            : this.quality === 1 && !known ? "gradient" : definition.type ?? "gradient";
        sky.exposure = state.skyExposure;
        sky.rotation = (definition.rotation ?? 0) * DEG;
        sky.orthographic.fov = definition.orthographic?.fov ?? 60;
        sky.orthographic.pitch = definition.orthographic?.pitch === undefined ? 12 : definition.orthographic.pitch;
        params.zenith = state.skyZenith; params.horizon = state.skyHorizon; params.ground = state.skyGround;
        params.exponent = definition.exponent ?? 0.6; params.sunGlow = state.skySunGlow; params.haze = state.skyHaze;
        const image = name => (typeof name === "string" ? this.assets?.image?.(name) ?? name : name);
        if (definition.cross) params.cross = image(definition.cross);
        if (definition.images) params.faces = ["px", "nx", "py", "ny", "pz", "nz"].map(face => image(definition.images[face]));
        if (definition.image) params.image = image(definition.image);
        if (definition.source) params.source = definition.source;
        if (definition.uniforms) params.uniforms = definition.uniforms;
        // Sky layers (sun, moon, stars, clouds, distant bands) in profile order.
        sky.quality = this.quality;
        sky.layers.length = 0;
        for (const layer of this.layers) {
            const instance = layer.instance;
            if (!instance.sky) continue;
            instance.Evaluate?.(state, this);
            sky.layers.push(instance.sky);
        }
        return sky;
    }

    /** The scene's first enabled directional, ambient and hemisphere lights. */
    #lights() {
        const lights = this.scene?.GetLights?.() ?? [];
        return ["directional", "ambient", "hemisphere"].map(type => lights.find(light => light.type === type) ?? null);
    }

    /** Instantiates the profile's layers allowed at this quality (registered types only). */
    #buildLayers() {
        for (const layer of this.layers ?? []) layer.instance.Dispose?.();
        this.layers = [];
        const d = this.profile.document;
        const groups = [["sky", d.sky?.bodies], ["atmosphere", d.atmosphere?.layers], ["distant", d.distant?.layers]];
        for (const [group, definitions] of groups) for (const definition of definitions ?? []) {
            const type = EnvironmentLayerType(definition.type);
            if (!type || type.group !== group || definition.enabled === false) continue;
            if ((definition.minQuality ?? 0) > this.quality) continue;
            if (this.quality === 0 && type.animated) continue;
            this.layers.push({ group, definition, instance: type.Create?.(definition, this) ?? {} });
        }
    }
}
