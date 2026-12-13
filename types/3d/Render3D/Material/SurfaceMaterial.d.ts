/** The surface presets and the values each one gives (MaterialSchema reads them for defaults). */
export const SURFACE_PRESETS: Readonly<{
    water: Readonly<{
        albedoColor: "#327d92";
        roughness: 0.16;
        metallic: 0.12;
        reflection: 0.8;
        surface: 1;
    }>;
    metal: Readonly<{
        albedoColor: "#b9b9ac";
        roughness: 0.22;
        metallic: 0.92;
        reflection: 0.75;
        surface: 2;
    }>;
    stone: Readonly<{
        albedoColor: "#9d9987";
        roughness: 0.86;
        metallic: 0;
        reflection: 0.08;
        surface: 3;
    }>;
    wood: Readonly<{
        albedoColor: "#96683f";
        roughness: 0.67;
        metallic: 0;
        reflection: 0.12;
        surface: 4;
    }>;
}>;
/**
 * Standard shader surface presets with analytic environment lighting and
 * optional sampling of the scene horizontal planar reflection.
 * @param {Object} [options] Standard material overrides plus preset, scale and wetness.
 */
export class SurfaceMaterial extends StandardMaterial {
    constructor({ preset, scale, wetness, reflection, planarReflection, waterDepth, ...options }?: {
        preset?: string;
        scale?: number;
        wetness?: number;
        planarReflection?: boolean;
        waterDepth?: number;
    });
    preset: string;
    surface: any;
    surfaceScale: number;
    planarReflection: boolean;
    waterDepth: number;
    reflection: any;
    time: number;
    ripples: any[];
    rippleUniforms: Float32Array<ArrayBuffer>;
    /** Advance from the engine lifecycle, once per shared material per frame. */
    Advance(dt: any): void;
    /** Bounded, world-space impact ring; x/z match the water mesh world position. */
    AddRipple(point: any, strength?: number): void;
}
import { StandardMaterial } from './StandardMaterial.js';
