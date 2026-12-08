/** Field specs of each built-in layer type (also its `keys`). */
export const BUILTIN_LAYER_FIELDS: Readonly<{
    sun: {
        size: import("./EnvironmentSpec.js").FieldSpec;
        color: import("./EnvironmentSpec.js").FieldSpec;
        intensity: import("./EnvironmentSpec.js").FieldSpec;
        glow: import("./EnvironmentSpec.js").FieldSpec;
        falloff: import("./EnvironmentSpec.js").FieldSpec;
        softness: import("./EnvironmentSpec.js").FieldSpec;
        elevationScale: import("./EnvironmentSpec.js").FieldSpec;
        visibility: import("./EnvironmentSpec.js").FieldSpec;
    };
    moon: {
        size: import("./EnvironmentSpec.js").FieldSpec;
        color: import("./EnvironmentSpec.js").FieldSpec;
        intensity: import("./EnvironmentSpec.js").FieldSpec;
        glow: import("./EnvironmentSpec.js").FieldSpec;
        falloff: import("./EnvironmentSpec.js").FieldSpec;
        softness: import("./EnvironmentSpec.js").FieldSpec;
        phase: import("./EnvironmentSpec.js").FieldSpec;
        cycle: import("./EnvironmentSpec.js").FieldSpec;
        orbit: import("./EnvironmentSpec.js").FieldSpec;
        earthshine: import("./EnvironmentSpec.js").FieldSpec;
        craters: import("./EnvironmentSpec.js").FieldSpec;
        elevationScale: import("./EnvironmentSpec.js").FieldSpec;
        visibility: import("./EnvironmentSpec.js").FieldSpec;
    };
    stars: {
        density: import("./EnvironmentSpec.js").FieldSpec;
        brightness: import("./EnvironmentSpec.js").FieldSpec;
        twinkle: import("./EnvironmentSpec.js").FieldSpec;
        color: import("./EnvironmentSpec.js").FieldSpec;
        scale: import("./EnvironmentSpec.js").FieldSpec;
        visibility: import("./EnvironmentSpec.js").FieldSpec;
    };
    clouds: {
        coverage: import("./EnvironmentSpec.js").FieldSpec;
        opacity: import("./EnvironmentSpec.js").FieldSpec;
        scale: import("./EnvironmentSpec.js").FieldSpec;
        speed: import("./EnvironmentSpec.js").FieldSpec;
        direction: {
            kind: string;
            editor: string;
        };
        color: import("./EnvironmentSpec.js").FieldSpec;
        shadow: import("./EnvironmentSpec.js").FieldSpec;
        softness: import("./EnvironmentSpec.js").FieldSpec;
        height: import("./EnvironmentSpec.js").FieldSpec;
        sunTint: import("./EnvironmentSpec.js").FieldSpec;
    };
    parallax: {
        image: import("./EnvironmentSpec.js").FieldSpec;
        repeat: import("./EnvironmentSpec.js").FieldSpec;
        height: import("./EnvironmentSpec.js").FieldSpec;
        offset: import("./EnvironmentSpec.js").FieldSpec;
        frequency: import("./EnvironmentSpec.js").FieldSpec;
        sharpness: import("./EnvironmentSpec.js").FieldSpec;
        color: import("./EnvironmentSpec.js").FieldSpec;
        fog: import("./EnvironmentSpec.js").FieldSpec;
        rim: import("./EnvironmentSpec.js").FieldSpec;
        parallax: import("./EnvironmentSpec.js").FieldSpec;
        distance: import("./EnvironmentSpec.js").FieldSpec;
        rotation: import("./EnvironmentSpec.js").FieldSpec;
    };
}>;
/** Create functions of the built-in sky-pass layer types. */
export const BUILTIN_LAYER_CREATE: Readonly<{
    sun: (definition: any) => BodyLayer;
    moon: (definition: any) => BodyLayer;
    stars: (definition: any) => StarsLayer;
    clouds: (definition: any) => CloudsLayer;
    parallax: (definition: any, environment: any) => ParallaxLayer;
}>;
declare class BodyLayer extends SkyPassLayer {
    constructor(definition: any, moon: any);
    moon: any;
}
declare class StarsLayer extends SkyPassLayer {
    constructor(definition: any);
    Evaluate(state: any): void;
}
declare class CloudsLayer extends SkyPassLayer {
    constructor(definition: any);
    shadowColor: number[];
    Evaluate(state: any): void;
}
declare class ParallaxLayer extends SkyPassLayer {
    constructor(definition: any, environment: any);
    Evaluate(state: any): void;
}
/** Base of the built-in sky-pass layers: compiled curves and one sky layer. */
declare class SkyPassLayer {
    /**
     * @param {string} skyType
     * @param {Object} definition
     * @param {Record<string, [import("./EnvironmentCurve.js").CurveKind, any]>} curves - key: [kind, fallback]
     */
    constructor(skyType: string, definition: any, curves: Record<string, [import("./EnvironmentCurve.js").CurveKind, any]>);
    implemented: boolean;
    definition: any;
    sky: import("../Render3D/Sky/SkyLayers.js").SkyLayer;
    /** @type {Record<string, any>} */
    curves: Record<string, any>;
    out: number[];
    color: number[];
    direction: number[];
    /** A number curve at the state's phase. */
    number(key: any, phase: any): number;
    /** A colour curve at the state's phase, or `fallback` when the definition has none. */
    rgb(key: any, phase: any, fallback: any): number[];
    /** Updates the uniforms (called by the Environment before the sky is drawn). */
    Evaluate(state: any, environment: any): void;
    Update(): void;
    Dispose(): void;
}
export {};
