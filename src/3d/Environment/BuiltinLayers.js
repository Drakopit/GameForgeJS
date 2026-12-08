// @ts-check
import { CompileCurve, EvaluateCurve } from "./EnvironmentCurve.js";
import { num, curve, color, text } from "./EnvironmentSpec.js";
import { CreateSkyLayer } from "../Render3D/Sky/SkyLayers.js";

/**
 * Built-in environment layers drawn in the sky pass (see Render3D/Sky/SkyLayers.js): sun disc,
 * moon, stars (profile `sky.bodies`), clouds (`atmosphere.layers`) and distant silhouette bands
 * (`distant.layers`, type `parallax`). Each reads the evaluated environment state (time of day,
 * sun, wind, the environment clock) and fills its sky layer's uniforms in place every update.
 * They add no draw call and nothing to the playable world. The sky pass is off at quality 0, so
 * they are too; quality 1..3 scale their GLSL (octaves, glow, twinkle, cloud shading).
 */

const DEG = Math.PI / 180;
const WHITE = Object.freeze([1, 1, 1]);
const clamp01 = value => Math.min(1, Math.max(0, value));
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Night factor from the sun's elevation (degrees): 0 by day, 1 once the sun is 10° down. */
const night = elevation => smoothstep(2, -10, elevation);

/** Field specs of each built-in layer type (also its `keys`). */
export const BUILTIN_LAYER_FIELDS = Object.freeze({
    sun: {
        size: num(0.05, 30, "range"), color: color(), intensity: curve(0, 64), glow: curve(0, 16), falloff: num(1, 4096),
        softness: num(0, 1, "range"), elevationScale: num(0, 1, "range"), visibility: curve(0, 1),
    },
    moon: {
        size: num(0.05, 30, "range"), color: color(), intensity: curve(0, 64), glow: curve(0, 16), falloff: num(1, 4096),
        softness: num(0, 1, "range"), phase: num(0, 1, "range"), cycle: num(0.01, 10000), orbit: num(0, 1, "range"),
        earthshine: num(0, 1, "range"), craters: num(0, 1, "range"), elevationScale: num(0, 1, "range"), visibility: curve(0, 1),
    },
    stars: {
        density: num(0, 1, "range"), brightness: curve(0, 16), twinkle: num(0, 1, "range"), color: color(),
        scale: num(8, 2048), visibility: curve(0, 1),
    },
    clouds: {
        coverage: curve(0, 1), opacity: curve(0, 1), scale: num(0.01, 100), speed: num(0, 100), direction: { kind: "vec2", editor: "vec2" },
        color: color(), shadow: color(), softness: num(0.001, 1, "range"), height: num(0.001, 1, "range"), sunTint: num(0, 1, "range"),
    },
    parallax: {
        image: text("image"), repeat: num(1, 64), height: num(0, 60, "range"), offset: num(-30, 30, "range"),
        frequency: num(1, 256), sharpness: num(0, 1, "range"), color: color(), fog: curve(0, 1), rim: curve(0, 4),
        parallax: num(0, 1, "range"), distance: num(1, 1e6), rotation: num(-360, 360, "range"),
    },
});

/** Base of the built-in sky-pass layers: compiled curves and one sky layer. */
class SkyPassLayer {
    /**
     * @param {string} skyType
     * @param {Object} definition
     * @param {Record<string, [import("./EnvironmentCurve.js").CurveKind, any]>} curves - key: [kind, fallback]
     */
    constructor(skyType, definition, curves) {
        this.implemented = true;
        this.definition = definition;
        this.sky = CreateSkyLayer(skyType);
        /** @type {Record<string, any>} */
        this.curves = {};
        for (const [key, [kind, fallback]] of Object.entries(curves)) this.curves[key] = definition[key] === undefined && fallback === null ? null : CompileCurve(definition[key], kind, fallback);
        this.out = [0, 0, 0];
        this.color = [0, 0, 0];
        this.direction = [0, 1, 0];
    }

    /** A number curve at the state's phase. */
    number(key, phase) { return EvaluateCurve(this.curves[key], phase, this.out)[0]; }
    /** A colour curve at the state's phase, or `fallback` when the definition has none. */
    rgb(key, phase, fallback) {
        const compiled = this.curves[key];
        if (!compiled) { this.color[0] = fallback[0]; this.color[1] = fallback[1]; this.color[2] = fallback[2]; return this.color; }
        return EvaluateCurve(compiled, phase, this.color);
    }

    /** Updates the uniforms (called by the Environment before the sky is drawn). */
    Evaluate(state, environment) { }
    Update() { }
    Dispose() { }
}

class BodyLayer extends SkyPassLayer {
    constructor(definition, moon) {
        super("body", definition, {
            color: ["color", moon ? [0.88, 0.91, 0.96] : null], intensity: ["number", moon ? 1 : 1.25],
            glow: ["number", moon ? 0.12 : 0.35], visibility: ["number", 1],
        });
        this.moon = moon;
    }

    Evaluate(state, environment) {
        const d = this.definition, data = this.sky.data, p = state.phase;
        const orbit = this.moon ? d.orbit ?? 0.5 : 0;
        environment.BodyDirection(p + orbit, this.direction, d.elevationScale ?? 1);
        const base = this.rgb("color", p, state.sunColor), intensity = this.number("intensity", p);
        let visibility = this.number("visibility", p);
        if (this.moon) visibility *= 0.3 + 0.7 * night(state.sunElevation);
        const radius = (d.size ?? (this.moon ? 1.4 : 1.6)) * DEG;
        data[0] = base[0] * intensity; data[1] = base[1] * intensity; data[2] = base[2] * intensity; data[3] = radius;
        data[4] = this.direction[0]; data[5] = this.direction[1]; data[6] = this.direction[2]; data[7] = this.number("glow", p);
        let litAngle = -1;
        if (this.moon) {
            const cycle = d.cycle ?? 29.5;
            const phase = d.phase ?? (((state.day + state.phase) / cycle) % 1 + 1) % 1;
            litAngle = phase * 2 * Math.PI;
        }
        data[8] = d.falloff ?? (this.moon ? 400 : 180); data[9] = d.softness ?? 0.15; data[10] = litAngle; data[11] = d.earthshine ?? 0.08;
        data[12] = clamp01(visibility); data[13] = d.craters ?? 0.5;
    }
}

class StarsLayer extends SkyPassLayer {
    constructor(definition) {
        super("stars", definition, { color: ["color", [0.87, 0.91, 1]], brightness: ["number", 1], visibility: ["number", 1] });
    }

    Evaluate(state) {
        const d = this.definition, data = this.sky.data, p = state.phase;
        const c = this.rgb("color", p, WHITE);
        data[0] = d.density ?? 0.12; data[1] = this.number("brightness", p); data[2] = d.twinkle ?? 0.5;
        data[3] = clamp01(night(state.sunElevation) * this.number("visibility", p));
        data[4] = c[0]; data[5] = c[1]; data[6] = c[2]; data[7] = d.scale ?? 120;
        // The sky turns once a day about a pole tilted 40° from the zenith (Rodrigues' rotation).
        const angle = p * 2 * Math.PI, tilt = 40 * DEG;
        const kx = 0, ky = Math.cos(tilt), kz = -Math.sin(tilt), c0 = Math.cos(angle), s = Math.sin(angle), t = 1 - c0;
        data[8] = c0 + kx * kx * t; data[9] = kx * ky * t - kz * s; data[10] = kx * kz * t + ky * s;
        data[12] = ky * kx * t + kz * s; data[13] = c0 + ky * ky * t; data[14] = ky * kz * t - kx * s;
        data[16] = kz * kx * t - ky * s; data[17] = kz * ky * t + kx * s; data[18] = c0 + kz * kz * t;
    }
}

class CloudsLayer extends SkyPassLayer {
    constructor(definition) {
        super("clouds", definition, {
            coverage: ["number", 0.45], opacity: ["number", 0.85], color: ["color", [1, 1, 1]], shadow: ["color", [0.62, 0.66, 0.74]],
        });
        this.shadowColor = [0, 0, 0];
    }

    Evaluate(state) {
        const d = this.definition, data = this.sky.data, p = state.phase;
        // Lit by the sun (its colour, by `sunTint`), dimmed at night.
        const day = 0.18 + 0.82 * (1 - night(state.sunElevation)), tint = d.sunTint ?? 0.5;
        const sun = state.sunColor, peak = Math.max(sun[0], sun[1], sun[2], 1e-3);
        const lit = this.rgb("color", p, WHITE);
        for (let i = 0; i < 3; i++) data[i] = lit[i] * (1 - tint + tint * sun[i] / peak) * day;
        data[3] = clamp01(this.number("coverage", p));
        const shadow = EvaluateCurve(this.curves.shadow, p, this.shadowColor);
        for (let i = 0; i < 3; i++) data[4 + i] = shadow[i] * day;
        data[7] = clamp01(this.number("opacity", p));
        // Drift with the wind (or `direction`) on the environment clock; wrapped to keep float precision.
        const windy = Math.hypot(state.wind[0], state.wind[2]) > 1e-6;
        const wx = d.direction ? d.direction[0] : windy ? state.wind[0] : 1, wz = d.direction ? d.direction[1] : windy ? state.wind[2] : 0;
        const length = Math.hypot(wx, wz) || 1, travel = ((state.time * (d.speed ?? 0.02)) % 4096);
        data[8] = (wx / length) * travel; data[9] = (wz / length) * travel; data[10] = d.scale ?? 1.2; data[11] = d.softness ?? 0.18;
        data[12] = -state.sunDirection[0]; data[13] = -state.sunDirection[1]; data[14] = -state.sunDirection[2]; data[15] = d.height ?? 0.18;
    }
}

class ParallaxLayer extends SkyPassLayer {
    constructor(definition, environment) {
        super("parallax", definition, { color: ["color", [0.36, 0.44, 0.45]], fog: ["number", 0.35], rim: ["number", 0.3] });
        const image = definition.image;
        this.sky.image = typeof image === "string" ? environment?.assets?.image?.(image) ?? image : null;
    }

    Evaluate(state) {
        const d = this.definition, data = this.sky.data, p = state.phase;
        const c = this.rgb("color", p, WHITE);
        data[0] = c[0]; data[1] = c[1]; data[2] = c[2]; data[3] = clamp01(this.number("fog", p));
        data[4] = state.skyHorizon[0]; data[5] = state.skyHorizon[1]; data[6] = state.skyHorizon[2]; data[7] = this.number("rim", p);
        data[8] = Math.tan((d.height ?? 6) * DEG); data[9] = Math.tan((d.offset ?? 0) * DEG); data[10] = d.frequency ?? 9; data[11] = (d.seed ?? 1) % 997;
        data[12] = (d.parallax ?? 1) / (d.distance ?? 300); data[13] = d.sharpness ?? 0.6; data[14] = this.sky.image ? 1 : 0; data[15] = d.repeat ?? 1;
        data[16] = -state.sunDirection[0]; data[17] = -state.sunDirection[1]; data[18] = -state.sunDirection[2]; data[19] = (d.rotation ?? 0) * DEG;
    }
}

/** Create functions of the built-in sky-pass layer types. */
export const BUILTIN_LAYER_CREATE = Object.freeze({
    sun: definition => new BodyLayer(definition, false),
    moon: definition => new BodyLayer(definition, true),
    stars: definition => new StarsLayer(definition),
    clouds: definition => new CloudsLayer(definition),
    parallax: (definition, environment) => new ParallaxLayer(definition, environment),
});
