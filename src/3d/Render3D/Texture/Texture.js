/**
 * Lazy WebGL texture resource created from an image or URL.
 *
 * @param {string|TextureImageSource|null} [source=null] - Texture source: a URL, or an image
 *   uploaded as it is (`HTMLImageElement`, `HTMLCanvasElement`, `OffscreenCanvas`, `ImageBitmap`,
 *   `ImageData`; see `Texture.IsImageSource`).
 * @param {Object} [options] - Upload and sampling options.
 * @param {boolean} [options.flipY=true] - Flip source image vertically on upload.
 * @param {boolean} [options.generateMipmaps=true] - Generate mip levels.
 * @param {number} [options.anisotropy=1] - Requested anisotropic filtering amount.
 * @param {"srgb"|"linear"} [options.colorSpace] - Opt-in colour space of the texels. `"srgb"`
 *   stores `SRGB8_ALPHA8`, so sampling returns linear values (use it for albedo/base colour and
 *   emissive); `"linear"` stores `RGBA8` (normal, roughness/metal/ORM, AO, height). Left
 *   undefined, the upload is today's unsized `RGBA` one, unchanged.
 * @param {"auto"|"none"|number} [options.mips] - Opt-in mip chain: `"auto"` the full chain,
 *   `"none"` level 0 only, a number that many levels (clamped to the full chain). Left undefined
 *   it follows `generateMipmaps`.
 *
 * Setting `colorSpace` or `mips` selects the explicit upload: immutable storage
 * (`texStorage2D` with the chosen internal format and level count), level 0 from the image, then
 * `generateMipmap` when there is more than one level (WebGL2 can generate mips of
 * `SRGB8_ALPHA8`; the averaging is done in linear space). With neither set nothing changes.
 */
export class Texture {
    /**
     * @param {string|TextureImageSource|null} [source=null] - Texture source.
     * @param {Object} [options] - Upload and sampling options (see the class).
     * @param {boolean} [options.flipY=true]
     * @param {boolean} [options.generateMipmaps=true]
     * @param {any} [options.wrapS]
     * @param {any} [options.wrapT]
     * @param {any} [options.minFilter]
     * @param {any} [options.magFilter]
     * @param {number} [options.anisotropy=1]
     * @param {TextureColorSpace} [options.colorSpace]
     * @param {TextureMips} [options.mips]
     */
    constructor(source = null, {
        flipY = true,
        generateMipmaps = true,
        wrapS = null,
        wrapT = null,
        minFilter = null,
        magFilter = null,
        anisotropy = 1,
        colorSpace = undefined,
        mips = undefined,
    } = {}) {
        if (colorSpace !== undefined && colorSpace !== "srgb" && colorSpace !== "linear") {
            throw new Error(`Texture: colorSpace must be "srgb" or "linear", got ${JSON.stringify(colorSpace)}`);
        }
        if (mips !== undefined && mips !== "auto" && mips !== "none" && !(Number.isFinite(mips) && mips >= 1)) {
            throw new Error(`Texture: mips must be "auto", "none" or a level count >= 1, got ${JSON.stringify(mips)}`);
        }
        /** @type {any} */
        this.source = source;
        this.flipY = flipY;
        this.generateMipmaps = generateMipmaps;
        this.wrapS = wrapS;
        this.wrapT = wrapT;
        this.minFilter = minFilter;
        this.magFilter = magFilter;
        this.anisotropy = anisotropy;
        /** @type {TextureColorSpace|undefined} */
        this.colorSpace = colorSpace;
        /** @type {TextureMips|undefined} */
        this.mips = mips;
        /** @type {number|null} Mip levels of the last upload (explicit upload only; null for the default one). */
        this.mipLevels = null;
        /** @type {[number, number]|null} Width and height of the last uploaded image (null before the first upload). */
        this.size = null;
        /** @type {TextureImageSource|null} The image of the last upload (null before the first one). */
        this.image = null;
        /** Bumped by every upload (a new image): what reads the pixels on the CPU (`Average`) checks it. */
        this.version = 0;
        this.glTexture = null;
        this.ready = false;
        this.loading = null;
        this.contexts = new Map();
    }

    Context(gl) {
        const generation = CONTEXT_GENERATIONS.get(gl) ?? 0;
        let state = this.contexts.get(gl);
        // MF-13: a lost and restored context has none of its textures: upload again (see InvalidateContext).
        if (state && state.generation !== generation) {
            state.disposed = true;
            if (this.glTexture === state.texture) this.glTexture = null;
            state = { texture: null, loading: null, disposed: false, generation, restored: true };
            this.contexts.set(gl, state);
        }
        if (!state) this.contexts.set(gl, state = { texture: null, loading: null, disposed: false, generation, restored: false });
        return state;
    }

    /**
     * MF-13: every texture of `gl` is gone (a lost WebGL context, restored or about to be): each
     * Texture uploads again on its next use, from the image of its last upload (`image`, kept on the
     * CPU) or else from its source; the context's counters start over. Nothing is deleted (the
     * objects of a lost context are already invalid).
     * @param {WebGL2RenderingContext} gl
     * @returns {void}
     */
    static InvalidateContext(gl) {
        CONTEXT_GENERATIONS.set(gl, (CONTEXT_GENERATIONS.get(gl) ?? 0) + 1);
        CONTEXT_COUNTERS.delete(gl);
    }

    /**
     * Phase 1 (MF-24): the texture traffic of a WebGL context, for readiness and load screens:
     * images loading on first use, uploads made and images that failed to load.
     * @param {WebGL2RenderingContext} gl
     * @returns {{ loading: number, uploaded: number, failed: number }}
     */
    static Counters(gl) {
        let counters = CONTEXT_COUNTERS.get(gl);
        if (!counters) CONTEXT_COUNTERS.set(gl, counters = { loading: 0, uploaded: 0, failed: 0 });
        return counters;
    }

    /**
     * Creates a lazily loaded URL texture.
     * @param {string} source - Image URL.
     * @param {Object} [options={}] - Texture options.
     * @returns {Texture} Texture resource.
     */
    static Load(source, options = {}) {
        return new Texture(source, options);
    }

    static FromImage(image, options = {}) {
        return new Texture(image, options);
    }

    /**
     * Uploads or begins loading the source when first required by a renderer.
     * @param {WebGL2RenderingContext} gl - Active graphics context.
     * @param {WebGLTexture|null} [fallbackTexture=null] - Temporary texture while loading.
     * @returns {WebGLTexture|null} Current GPU texture or fallback.
     */
    EnsureGPU(gl, fallbackTexture = null) {
        const state = this.Context(gl);
        if (state.texture) return state.texture;
        // MF-13: after a context restore, the last uploaded image (a URL texture's decoded image too).
        if (state.restored && Texture.IsImageSource(this.image)) {
            this.Upload(gl, this.image);
            return this.glTexture;
        }
        if (!this.source) return fallbackTexture;

        if (Texture.IsImageSource(this.source)) {
            this.Upload(gl, this.source);
            return this.glTexture;
        }

        if (typeof this.source === "string") {
            this.LoadImage(gl);
        }

        return fallbackTexture;
    }

    /**
     * Whether a value is an image `Upload` takes as it is: an `HTMLImageElement`,
     * `HTMLCanvasElement`, `OffscreenCanvas`, `ImageBitmap` or `ImageData` (each checked only where
     * the environment has the class).
     * @param {any} source
     * @returns {boolean}
     */
    static IsImageSource(source) {
        if (!source || typeof source !== "object") return false;
        for (const name of IMAGE_SOURCES) {
            const type = /** @type {any} */ (globalThis)[name];
            if (typeof type === "function" && source instanceof type) return true;
        }
        return false;
    }

    LoadImage(gl) {
        const state = this.Context(gl);
        if (state.loading) return state.loading;

        const counters = Texture.Counters(gl);
        counters.loading++;
        this.loading = state.loading = new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => {
                counters.loading--;
                if (!state.disposed) this.Upload(gl, image);
                resolve(this);
            };
            image.onerror = () => {
                counters.loading--;
                counters.failed++;
                reject(new Error(`Texture: failed to load ${this.source}`));
            };
            image.src = this.source;
        }).catch(error => {
            console.warn(error.message);
            return this;
        });

        return this.loading;
    }

    Upload(gl, image) {
        Texture.Counters(gl).uploaded++;
        const state = this.Context(gl);
        if (state.texture) gl.deleteTexture(state.texture);
        this.glTexture = gl.createTexture();
        state.texture = this.glTexture;
        // Uploading binds on the active unit: restore what was bound there (the renderer may have
        // just bound another map or the shadow map to it).
        const previous = gl.getParameter(gl.TEXTURE_BINDING_2D);
        gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, this.flipY);
        this.size = Texture.ImageSize(image);
        this.image = image;
        this.version++;
        const explicit = this.colorSpace !== undefined || this.mips !== undefined;
        let mipmapped = this.generateMipmaps;
        if (explicit) {
            const [width, height] = Texture.ImageSize(image);
            const levels = this.mipLevels = Texture.MipLevels(width, height, this.mips ?? (this.generateMipmaps ? "auto" : "none"));
            mipmapped = levels > 1;
            gl.texStorage2D(gl.TEXTURE_2D, levels, this.colorSpace === "srgb" ? gl.SRGB8_ALPHA8 : gl.RGBA8, width, height);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, this.wrapS ?? gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, this.wrapT ?? gl.REPEAT);
        // A single-level explicit texture defaults to LINEAR: a mipmap filter would leave it incomplete.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, this.minFilter ?? (explicit && !mipmapped ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, this.magFilter ?? gl.LINEAR);

        if (mipmapped) {
            gl.generateMipmap(gl.TEXTURE_2D);
        }

        if (this.anisotropy > 1) {
            const extension = gl.getExtension("EXT_texture_filter_anisotropic")
                ?? gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic")
                ?? gl.getExtension("MOZ_EXT_texture_filter_anisotropic");
            if (extension) {
                const maximum = gl.getParameter(extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
                gl.texParameterf(
                    gl.TEXTURE_2D,
                    extension.TEXTURE_MAX_ANISOTROPY_EXT,
                    Math.min(this.anisotropy, maximum)
                );
            }
        }

        gl.bindTexture(gl.TEXTURE_2D, previous ?? null);
        this.ready = true;
        return this.glTexture;
    }

    /**
     * Width and height of an image source (0 when unknown).
     * @param {any} image
     * @returns {[number, number]}
     */
    static ImageSize(image) {
        return [image?.naturalWidth || image?.videoWidth || image?.width || 0,
            image?.naturalHeight || image?.videoHeight || image?.height || 0];
    }

    /**
     * Mip levels for a `mips` option: the full chain for `"auto"`, 1 for `"none"`, a count
     * clamped to [1, full chain].
     * @param {number} width
     * @param {number} height
     * @param {TextureMips} [mips="auto"]
     * @returns {number}
     */
    static MipLevels(width, height, mips = "auto") {
        const full = Math.floor(Math.log2(Math.max(1, width, height))) + 1;
        if (mips === "none") return 1;
        if (mips === "auto") return full;
        return Math.min(full, Math.max(1, Math.floor(mips)));
    }

    /**
     * The average colour of the texture's image (rgb, 0..1), or null while there is none to read
     * (a URL not loaded yet, an image not decoded, no canvas readback, a tainted image). Read on
     * the CPU once per image (cached until the next upload). `decodeSrgb` averages the texels
     * decoded from sRGB (what the GPU samples from an sRGB albedo); otherwise the stored values.
     * @param {{ decodeSrgb?: boolean }} [options]
     * @returns {number[]|null}
     */
    Average({ decodeSrgb = false } = {}) {
        const image = this.image ?? (typeof this.source === "string" ? null : this.source);
        const cache = this.#average;
        if (cache && cache.image === image && cache.version === this.version && cache.decodeSrgb === decodeSrgb) return cache.color;
        const [width, height] = Texture.ImageSize(image);
        // Not decoded yet: nothing cached, so it is read once it is.
        if (!(width > 0 && height > 0) || image?.complete === false) return null;
        const color = Texture.AverageColor(image, { decodeSrgb });
        this.#average = { image, version: this.version, decodeSrgb, color };
        return color;
    }

    /** @type {{ image: any, version: number, decodeSrgb: boolean, color: number[]|null }|null} */
    #average = null;

    /**
     * The average colour (rgb, 0..1) of an image: `ImageData`-like pixels (`{ data, width, height }`,
     * RGBA) are read as they are; other images are drawn on a canvas (at most `maxSide` texels on a
     * side, the browser's downscale) and read back. Null when the pixels cannot be read.
     * @param {any} image
     * @param {{ decodeSrgb?: boolean, maxSide?: number }} [options]
     * @returns {number[]|null}
     */
    static AverageColor(image, { decodeSrgb = false, maxSide = 256 } = {}) {
        let pixels = null;
        const [width, height] = Texture.ImageSize(image);
        if (!(width > 0 && height > 0)) return null;
        if (image?.data && image.data.length >= width * height * 4) pixels = image.data;
        else {
            const scale = Math.min(1, maxSide / Math.max(width, height));
            const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
            try {
                const canvas = ReadbackCanvas(w, h), context = /** @type {any} */ (canvas)?.getContext?.("2d", { willReadFrequently: true });
                if (!context || typeof context.getImageData !== "function") return null;
                context.drawImage(image, 0, 0, w, h);
                pixels = context.getImageData(0, 0, w, h).data;
            } catch {
                return null;
            }
        }
        const decode = decodeSrgb ? SrgbTable() : null, sum = [0, 0, 0], count = pixels.length >> 2;
        if (!count) return null;
        for (let i = 0; i < count * 4; i += 4) {
            for (let k = 0; k < 3; k++) sum[k] += decode ? decode[pixels[i + k]] : pixels[i + k] / 255;
        }
        return sum.map(value => value / count);
    }

    Dispose(gl) {
        const state = this.contexts.get(gl);
        if (!state) return;
        state.disposed = true;
        if (state.texture) gl.deleteTexture(state.texture);
        if (this.glTexture === state.texture) this.glTexture = null;
        this.contexts.delete(gl);
        this.ready = this.contexts.size > 0;
    }
}

/** Texture counters per WebGL context (see Texture.Counters). */
const CONTEXT_COUNTERS = new WeakMap();
/** MF-13: per WebGL context, how many times its textures were invalidated (see Texture.InvalidateContext). */
const CONTEXT_GENERATIONS = new WeakMap();
/** The image classes `Upload` takes as they are (checked by name: not every environment has each). */
const IMAGE_SOURCES = Object.freeze(["HTMLImageElement", "HTMLCanvasElement", "OffscreenCanvas", "ImageBitmap", "ImageData"]);

/** A 2D canvas for pixel readback (OffscreenCanvas, else a DOM canvas), or null. */
function ReadbackCanvas(width, height) {
    if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
    const doc = /** @type {any} */ (globalThis).document;
    if (!doc || typeof doc.createElement !== "function") return null;
    const canvas = doc.createElement("canvas");
    canvas.width = width; canvas.height = height;
    return canvas;
}

/** @type {Float64Array|null} */
let srgbTable = null;
/** sRGB byte -> linear 0..1. */
function SrgbTable() {
    if (srgbTable) return srgbTable;
    srgbTable = new Float64Array(256);
    for (let i = 0; i < 256; i++) {
        const c = i / 255;
        srgbTable[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    return srgbTable;
}

/** @typedef {HTMLImageElement|HTMLCanvasElement|OffscreenCanvas|ImageBitmap|ImageData} TextureImageSource An image `Texture` uploads as it is. */
/** @typedef {"srgb"|"linear"} TextureColorSpace Colour space of an explicit upload: `"srgb"` stores SRGB8_ALPHA8 (sampled as linear), `"linear"` RGBA8. */
/** @typedef {"auto"|"none"|number} TextureMips Mip chain of an explicit upload: `"auto"` the full chain, `"none"` one level, or a level count. */
