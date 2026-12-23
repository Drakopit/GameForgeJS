/**
 * Container for renderable meshes, lights, one camera, one sky and an optional environment.
 *
 * The renderer queries this lightweight collection each frame; gameplay remains
 * in levels and entities rather than in the scene container.
 *
 * @param {Object} [options] - Initial scene properties.
 * @param {number[]} [options.backgroundColor] - RGBA fallback clear color.
 * @param {{height:number}|null} [options.planarReflection=null] - Horizontal reflection plane.
 * @param {{color:number[],near:number,far:number,mode?:string,density?:number,height?:{density:number,base:number,falloff:number}}|null} [options.fog=null] - Optional fog for Standard, Toon, Unlit and ShaderMaterial surfaces: `mode` "linear" (default; near..far), "exp" or "exp2" (density, from near), plus optional height fog.
 * @param {{direction?:number[],strength?:number,gust?:number,time?:number}|null} [options.wind=null] - The scene's wind
 *   without an Environment (AAA-04; an Environment's `atmosphere.wind` wins): `direction` [x, z], `strength`, `gust`
 *   and optionally a fixed `time` (seconds; otherwise the renderer's clock). Moves FoliageMaterial and `wind` materials.
 * @param {boolean|Partial<import("../Post/Volumetric.js").VolumetricSettings>|null} [options.volumetric=null] - G15
 *   volumetric fog of this scene (`true` or settings over the defaults, see Post/Volumetric.js), drawn by a
 *   WebGL3DRenderer whose own `volumetric` is null. An Environment with `atmosphere.volumetric` sets it.
 */
export class Scene3D {
    constructor({ backgroundColor, fog, planarReflection, wind, volumetric }?: {
        backgroundColor?: number[];
        fog?: any;
        planarReflection?: any;
        wind?: any;
        volumetric?: any;
    });
    backgroundColor: number[];
    /** The scene's own wind (used without an Environment), or null. */
    wind: any;
    fog: any;
    /**
     * G15: the scene's volumetric fog (`true`, settings over the defaults, or null: none); the
     * renderer's own `volumetric`, when set, wins. Set by an Environment with `atmosphere.volumetric`.
     * @type {boolean|Partial<import("../Post/Volumetric.js").VolumetricSettings>|null}
     */
    volumetric: boolean | Partial<import("../Post/Volumetric.js").VolumetricSettings> | null;
    planarReflection: any;
    objects: any[];
    lights: any[];
    /**
     * G12: the scene's reflection probes (`Add` a ReflectionProbe), captured and applied by a
     * WebGL3DRenderer to the `brdf: "ggx"` materials of a scene with an EnvironmentLight.
     * @type {import("../Light/ReflectionProbe.js").ReflectionProbe[]}
     */
    reflectionProbes: import("../Light/ReflectionProbe.js").ReflectionProbe[];
    /**
     * AAA-06: the scene's projected decals (`Add` a Decal3D), drawn by a WebGL3DRenderer onto the
     * opaque lit meshes whose decal layers they share.
     * @type {import("../Decal/Decal3D.js").Decal3D[]}
     */
    decals: import("../Decal/Decal3D.js").Decal3D[];
    camera: any;
    /**
     * Sky drawn behind everything (a `Sky`; set by an Environment or directly; a 4x3 cross
     * image is a `cubemap` Sky with `params.cross`). Without one, the background colour shows.
     */
    sky: any;
    /** The Environment driving sky, fog, lights and the shared environment uniforms, if any. */
    environment: any;
    /** Optional colour grading of the rendered frame (a ColorGrading); null renders as before. */
    grading: any;
    /**
     * Registers a mesh, light, camera or sky based on its Render3D marker.
     * @param {Object} item - Runtime scene item.
     * @returns {Object} The supplied item.
     */
    Add(item: any): any;
    /**
     * Removes an item from all applicable scene slots.
     * @param {Object} item - Previously added scene item.
     * @returns {void}
     */
    Remove(item: any): void;
    /**
     * Returns visible objects with drawable geometry (not those a `SceneChunks` streamed out).
     * MF-21: `out` is filled in place (emptied first) and returned, so a caller that asks every
     * frame reuses one array; without it a new array is returned.
     * @param {Object[]} [out] - Array to fill (its previous contents are dropped).
     * @returns {Object[]} Mesh-like renderable objects.
     */
    GetRenderableObjects(out?: any[]): any[];
    /**
     * Returns enabled lights, optionally filtered by type. MF-21: `out` is filled in place (emptied
     * first) and returned; without it a new array is returned.
     * @param {string|null} [type=null] - Light type filter.
     * @param {Object[]} [out] - Array to fill (its previous contents are dropped).
     * @returns {Object[]} Enabled lights.
     */
    GetLights(type?: string | null, out?: any[]): any[];
}
