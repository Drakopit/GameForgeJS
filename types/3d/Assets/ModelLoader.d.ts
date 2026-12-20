/**
 * glTF/GLB loader for Render3D model assets.
 *
 * The loader keeps GameForgeJS dependency-free while following the glTF 2.0
 * object model: mesh primitives reference accessors, materials reference
 * textures/images/samplers, and skins/animations feed SkeletalAnimator playback.
 */
export class ModelLoader {
    /**
     * Loads a .gltf or .glb.
     * @param {string} url
     * @param {Object} [options] - Opt-in; without options the load is unchanged.
     * @param {import("../../core/Assets/LoadSession.js").LoadSession} [options.session] - Reads (the
     *   file, its buffers) and decodes go through the session's limits and events, and stop when it is
     *   cancelled. A part waiting for its buffers holds no read slot.
     * @param {string} [options.assetId] - Parent id of the model's read/decode events.
     * @param {string|number} [options.priority] - Priority of its reads (default: the session's).
     * @param {boolean} [options.decodeImages=false] - With a session: external images (`uri`) are
     *   read and decoded too (`createImageBitmap`, off the main thread where supported), so each
     *   image source carries its `image` and is decoded once, not once per texture.
     */
    static Load(url: string, options?: {
        session?: import("../../core/Assets/LoadSession.js").LoadSession;
        assetId?: string;
        priority?: string | number;
        decodeImages?: boolean;
    }): Promise<any>;
    static LoadGLTF(url: any, options?: any): Promise<any>;
    static LoadGLB(url: any, options?: any): Promise<any>;
    /**
     * `Parse` inside a load session: the CPU work is a "cpu-prepare" step taking a decode slot, and
     * with `decodeImages` the external images are read and decoded (once per image) before it.
     */
    static ParseInSession(gltf: any, buffers: any, baseUrl: any, { session, assetId, priority, decodeImages }?: {
        assetId?: any;
        priority?: any;
        decodeImages?: boolean;
    }): Promise<any>;
    /** Decodes image bytes: an `ImageBitmap` (decoded off the main thread) where supported, else an `HTMLImageElement`. */
    static DecodeImage(bytes: any, type?: string): Promise<any>;
    static Parse(gltf: any, buffers: any, baseUrl?: string): Promise<any[]>;
    static PushMeshParts(models: any, gltf: any, buffers: any, mesh: any, instance: any, materials: any, skins: any): void;
    /**
     * Morph targets of a primitive (glTF blend shapes), for `SkeletalAnimator`:
     * - `morphTargets`: one `{ index, name, positions, normals, vertices, sparse }` per target, with
     *   POSITION / NORMAL deltas as dense Float32Arrays (sparse accessors are expanded; integer
     *   quantized deltas are converted to floats) or null when the target omits that attribute, and
     *   `vertices` the ascending indices of the vertices the target moves. TANGENT deltas are not
     *   read: morphed meshes keep their bind-pose tangents.
     * - `morphWeights`: the default weights (`mesh.weights`, else zeros);
     * - `morphTargetNames`: `mesh.extras.targetNames` when it names every target, else `target_<i>`.
     * A target that cannot be read is reported and the part is loaded without morph fields (it
     * draws its base shape and cannot be animated), as before morph support.
     */
    static ParseMorphTargets(gltf: any, buffers: any, mesh: any, primitive: any, meshIndex: any): {
        morphTargets: any;
        morphWeights: Float32Array<any>;
        morphTargetNames: any;
    };
    /** One VEC3 delta per vertex as a Float32Array, or null without an accessor. */
    static ReadMorphDeltas(gltf: any, buffers: any, accessorIndex: any, vertexCount: any): Float32Array<ArrayBufferLike>;
    static BuildPartName(mesh: any, node: any, primitiveIndex: any): any;
    static ParseNode(node: any, index: any): {
        index: any;
        name: any;
        mesh: any;
        skin: any;
        children: any;
        matrix: any[];
        translation: any[];
        rotation: any[];
        scale: any[];
        extensions: any;
        extras: any;
    };
    static CollectMeshInstances(gltf: any): any[];
    static ParseMaterial(material: any, index: any, textures: any): {
        index: any;
        name: any;
        baseColorFactor: any;
        metallicFactor: any;
        roughnessFactor: any;
        baseColorTexture: any;
        metallicRoughnessTexture: any;
        normalTexture: any;
        occlusionTexture: any;
        emissiveTexture: any;
        emissiveFactor: any;
        alphaMode: any;
        alphaCutoff: any;
        doubleSided: boolean;
        extensions: any;
        extras: any;
    };
    static ParseTextureInfo(info: any, textures: any): any;
    static ParseImages(gltf: any, buffers: any, baseUrl: any): Promise<any[]>;
    static ParseSkins(gltf: any, buffers: any): any;
    static ParseAnimations(gltf: any, buffers: any): any;
    static ReadAccessor(gltf: any, buffers: any, accessorIndex: any): any;
    static ReadAccessorBase(gltf: any, buffers: any, accessor: any, componentCount: any, ArrayType: any, componentBytes: any): any;
    static ApplySparseAccessor(gltf: any, buffers: any, accessor: any, componentCount: any, output: any): void;
    static ReadSparseIndices(gltf: any, buffers: any, sparse: any): any;
    static ReadSparseValues(gltf: any, buffers: any, sparse: any, accessor: any, componentCount: any): any;
    static ReadComponent(dataView: any, byteOffset: any, componentType: any): any;
    static NormalizeComponent(value: any, componentType: any): any;
    static FetchArrayBuffer(uri: any): Promise<ArrayBuffer>;
    static LoadHtmlImage(src: any): Promise<any>;
    static ResolveUri(uri: any, baseUrl?: string): any;
    static GetBaseUrl(url: any): any;
    static GuessMimeType(uri: any): "image/png" | "image/jpeg" | "image/webp" | "image/ktx2";
}
