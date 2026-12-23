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
    constructor({ backgroundColor = [0.03, 0.04, 0.07, 1], fog = null, planarReflection = null, wind = null, volumetric = null } = {}) {
        this.backgroundColor = [...backgroundColor];
        /** The scene's own wind (used without an Environment), or null. */
        this.wind = wind;
        // Optional linear distance fog for native Standard/Toon/Unlit materials.
        this.fog = fog;
        /**
         * G15: the scene's volumetric fog (`true`, settings over the defaults, or null: none); the
         * renderer's own `volumetric`, when set, wins. Set by an Environment with `atmosphere.volumetric`.
         * @type {boolean|Partial<import("../Post/Volumetric.js").VolumetricSettings>|null}
         */
        this.volumetric = volumetric;
        this.planarReflection = planarReflection;
        this.objects = [];
        this.lights = [];
        /**
         * G12: the scene's reflection probes (`Add` a ReflectionProbe), captured and applied by a
         * WebGL3DRenderer to the `brdf: "ggx"` materials of a scene with an EnvironmentLight.
         * @type {import("../Light/ReflectionProbe.js").ReflectionProbe[]}
         */
        this.reflectionProbes = [];
        /**
         * AAA-06: the scene's projected decals (`Add` a Decal3D), drawn by a WebGL3DRenderer onto the
         * opaque lit meshes whose decal layers they share.
         * @type {import("../Decal/Decal3D.js").Decal3D[]}
         */
        this.decals = [];
        this.camera = null;
        /**
         * Sky drawn behind everything (a `Sky`; set by an Environment or directly; a 4x3 cross
         * image is a `cubemap` Sky with `params.cross`). Without one, the background colour shows.
         */
        this.sky = null;
        /** The Environment driving sky, fog, lights and the shared environment uniforms, if any. */
        this.environment = null;
        /** Optional colour grading of the rendered frame (a ColorGrading); null renders as before. */
        this.grading = null;
    }

    /**
     * Registers a mesh, light, camera or sky based on its Render3D marker.
     * @param {Object} item - Runtime scene item.
     * @returns {Object} The supplied item.
     */
    Add(item) {
        if (!item) return item;

        if (item.isCamera3D) {
            this.camera = item;
            return item;
        }

        if (item.isSky) {
            this.sky = item;
            return item;
        }

        if (item.isLight3D) {
            this.lights.push(item);
            return item;
        }

        if (item.isReflectionProbe) {
            this.reflectionProbes.push(item);
            return item;
        }

        if (item.isDecal3D) {
            this.decals.push(item);
            return item;
        }

        this.objects.push(item);
        return item;
    }

    /**
     * Removes an item from all applicable scene slots.
     * @param {Object} item - Previously added scene item.
     * @returns {void}
     */
    Remove(item) {
        this.objects = this.objects.filter(object => object !== item);
        this.lights = this.lights.filter(light => light !== item);
        if (item?.isReflectionProbe) this.reflectionProbes = this.reflectionProbes.filter(probe => probe !== item);
        if (item?.isDecal3D) this.decals = this.decals.filter(decal => decal !== item);
        if (this.camera === item) this.camera = null;
        if (this.sky === item) this.sky = null;
    }

    /**
     * Returns visible objects with drawable geometry (not those a `SceneChunks` streamed out).
     * MF-21: `out` is filled in place (emptied first) and returned, so a caller that asks every
     * frame reuses one array; without it a new array is returned.
     * @param {Object[]} [out] - Array to fill (its previous contents are dropped).
     * @returns {Object[]} Mesh-like renderable objects.
     */
    GetRenderableObjects(out = []) {
        // Written in place and truncated once (`length = 0` would drop the array's storage, and
        // the pushes would allocate it again every call).
        let count = 0;
        for (const object of this.objects) {
            if (object?.visible !== false && object?.streamed !== false && object?.geometry) out[count++] = object;
        }
        out.length = count;
        return out;
    }

    /**
     * Returns enabled lights, optionally filtered by type. MF-21: `out` is filled in place (emptied
     * first) and returned; without it a new array is returned.
     * @param {string|null} [type=null] - Light type filter.
     * @param {Object[]} [out] - Array to fill (its previous contents are dropped).
     * @returns {Object[]} Enabled lights.
     */
    GetLights(type = null, out = []) {
        let count = 0;
        for (const light of this.lights) {
            if (light.enabled !== false && (!type || light.type === type)) out[count++] = light;
        }
        out.length = count;
        return out;
    }
}
