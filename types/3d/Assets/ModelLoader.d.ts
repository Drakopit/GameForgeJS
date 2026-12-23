/**
 * MF-10: the external sources of glTF documents shared by URL among the documents one asset store
 * loads. Parts written as separate `.gltf` files that point at the same `.bin` and images (a kit of
 * rocks, a pipeline that writes one file per part) read each buffer once, decode each image once
 * (every load decodes its images, MF-17) and share one image source per URL, so
 * `ModelMeshFactory` makes one `Texture` per image and sampler instead of one per document.
 *
 * Entries live as long as the cache (`module3D` keeps one per `AssetManager`). Buffers cost
 * nothing extra: a model's accessors are views over its buffer, kept while the model is. A failed
 * read is forgotten, so a later load tries again.
 */
export class ModelSourceCache {
    /** Buffer reads by URL. @type {Map<string, Promise<ArrayBuffer>>} */
    buffers: Map<string, Promise<ArrayBuffer>>;
    /** Image decodes by URL. @type {Map<string, Promise<any>>} */
    decodes: Map<string, Promise<any>>;
    /** One source identity per image URL (the key `ModelMeshFactory` shares textures by). @type {Map<string, { uri: string }>} */
    sources: Map<string, {
        uri: string;
    }>;
    /** Reads and decodes asked for, and how many were shared. */
    stats: {
        bufferReads: number;
        bufferShared: number;
        imageDecodes: number;
        imageShared: number;
    };
    /**
     * The buffer at `uri`, read once.
     * @param {string} uri
     * @param {() => Promise<ArrayBuffer>} read
     * @returns {Promise<ArrayBuffer>}
     */
    Buffer(uri: string, read: () => Promise<ArrayBuffer>): Promise<ArrayBuffer>;
    /**
     * The decoded image at `uri`, decoded once.
     * @param {string} uri
     * @param {() => Promise<any>} decode
     * @returns {Promise<any>}
     */
    Decode(uri: string, decode: () => Promise<any>): Promise<any>;
    /**
     * The shared identity of the image at `uri`.
     * @param {string} uri
     * @returns {{ uri: string }}
     */
    Source(uri: string): {
        uri: string;
    };
    /** Forgets every entry. */
    Clear(): void;
    #private;
}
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
     * @param {ModelSourceCache} [options.sources] - MF-10: external buffers and images shared by URL
     *   with the other documents loaded through the same cache (with or without a session).
     *
     * MF-17: external images (`uri`, data URIs included) are read and decoded as part of the load
     * (`createImageBitmap`, off the main thread where supported; through the session's limits when
     * there is one), so each image source carries its `image` when the model is ready and its
     * textures upload from memory instead of loading on first draw. An image that fails to load is
     * warned about and left without `image` (`error` says why); the model still loads. Where
     * nothing can decode images (no `createImageBitmap` nor `Image`, e.g. Node) they are left to
     * load on first use, logged once.
     */
    static Load(url: string, options?: {
        session?: import("../../core/Assets/LoadSession.js").LoadSession;
        assetId?: string;
        priority?: string | number;
        sources?: ModelSourceCache;
    }): Promise<any>;
    static LoadGLTF(url: any, options?: any): Promise<any>;
    static LoadGLB(url: any, options?: any): Promise<any>;
    /**
     * `Parse` of a loaded document with its external images decoded (MF-17): inside a load session
     * the CPU work is a "cpu-prepare" step taking a decode slot, after the images are read and
     * decoded (once per image).
     * @param {any} gltf
     * @param {ArrayBuffer[]} buffers
     * @param {string} baseUrl
     * @param {{ session?: any, assetId?: string|null, priority?: string|number, sources?: ModelSourceCache|null }} [options]
     */
    static ParseLoaded(gltf: any, buffers: ArrayBuffer[], baseUrl: string, { session, assetId, priority, sources }?: {
        session?: any;
        assetId?: string | null;
        priority?: string | number;
        sources?: ModelSourceCache | null;
    }): Promise<any>;
    /**
     * MF-17: reads and decodes a document's external images (`uri`), each URL once per
     * `ModelSourceCache`. Resolves to index → `{ image }` or `{ error }` (a failed image is warned
     * about, not thrown). Empty where nothing can decode images (logged once).
     * @param {any} gltf
     * @param {string} baseUrl
     * @param {{ session?: any, assetId?: string|null, priority?: string|number, sources?: ModelSourceCache|null }} [options]
     * @returns {Promise<Map<number, { image?: any, error?: string }>>}
     */
    static DecodeImages(gltf: any, baseUrl: string, { session, assetId, priority, sources }?: {
        session?: any;
        assetId?: string | null;
        priority?: string | number;
        sources?: ModelSourceCache | null;
    }): Promise<Map<number, {
        image?: any;
        error?: string;
    }>>;
    /** Decodes image bytes: an `ImageBitmap` (decoded off the main thread) where supported, else an `HTMLImageElement`. */
    static DecodeImage(bytes: any, type?: string): Promise<any>;
    /**
     * @param {any} gltf
     * @param {ArrayBuffer[]} buffers
     * @param {string} [baseUrl]
     * @param {ModelSourceCache|null} [sources] - Shared image identities (MF-10).
     */
    static Parse(gltf: any, buffers: ArrayBuffer[], baseUrl?: string, sources?: ModelSourceCache | null): Promise<any[]>;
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
    static ParseImages(gltf: any, buffers: any, baseUrl: any, sources?: any): Promise<any[]>;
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
