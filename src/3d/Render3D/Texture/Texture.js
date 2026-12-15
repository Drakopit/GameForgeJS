/**
 * Lazy WebGL texture resource created from an image or URL.
 *
 * @param {string|HTMLImageElement|HTMLCanvasElement|null} [source=null] - Texture source.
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
     * @param {string|HTMLImageElement|HTMLCanvasElement|ImageBitmap|null} [source=null] - Texture source.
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
        this.glTexture = null;
        this.ready = false;
        this.loading = null;
        this.contexts = new Map();
    }

    Context(gl) {
        if (!this.contexts.has(gl)) this.contexts.set(gl, { texture: null, loading: null, disposed: false });
        return this.contexts.get(gl);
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
        if (!this.source) return fallbackTexture;

        const isImageBitmap = typeof ImageBitmap !== "undefined" && this.source instanceof ImageBitmap;
        if ((typeof HTMLImageElement !== "undefined" && this.source instanceof HTMLImageElement)
            || (typeof HTMLCanvasElement !== "undefined" && this.source instanceof HTMLCanvasElement) || isImageBitmap) {
            this.Upload(gl, this.source);
            return this.glTexture;
        }

        if (typeof this.source === "string") {
            this.LoadImage(gl);
        }

        return fallbackTexture;
    }

    LoadImage(gl) {
        const state = this.Context(gl);
        if (state.loading) return state.loading;

        this.loading = state.loading = new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => {
                if (!state.disposed) this.Upload(gl, image);
                resolve(this);
            };
            image.onerror = () => reject(new Error(`Texture: failed to load ${this.source}`));
            image.src = this.source;
        }).catch(error => {
            console.warn(error.message);
            return this;
        });

        return this.loading;
    }

    Upload(gl, image) {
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

/** @typedef {"srgb"|"linear"} TextureColorSpace Colour space of an explicit upload: `"srgb"` stores SRGB8_ALPHA8 (sampled as linear), `"linear"` RGBA8. */
/** @typedef {"auto"|"none"|number} TextureMips Mip chain of an explicit upload: `"auto"` the full chain, `"none"` one level, or a level count. */
