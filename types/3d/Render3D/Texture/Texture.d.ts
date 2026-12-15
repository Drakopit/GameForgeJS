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
     * Creates a lazily loaded URL texture.
     * @param {string} source - Image URL.
     * @param {Object} [options={}] - Texture options.
     * @returns {Texture} Texture resource.
     */
    static Load(source: string, options?: any): Texture;
    static FromImage(image: any, options?: {}): Texture;
    /**
     * Width and height of an image source (0 when unknown).
     * @param {any} image
     * @returns {[number, number]}
     */
    static ImageSize(image: any): [number, number];
    /**
     * Mip levels for a `mips` option: the full chain for `"auto"`, 1 for `"none"`, a count
     * clamped to [1, full chain].
     * @param {number} width
     * @param {number} height
     * @param {TextureMips} [mips="auto"]
     * @returns {number}
     */
    static MipLevels(width: number, height: number, mips?: TextureMips): number;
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
    constructor(source?: string | HTMLImageElement | HTMLCanvasElement | ImageBitmap | null, { flipY, generateMipmaps, wrapS, wrapT, minFilter, magFilter, anisotropy, colorSpace, mips, }?: {
        flipY?: boolean;
        generateMipmaps?: boolean;
        wrapS?: any;
        wrapT?: any;
        minFilter?: any;
        magFilter?: any;
        anisotropy?: number;
        colorSpace?: TextureColorSpace;
        mips?: TextureMips;
    });
    /** @type {any} */
    source: any;
    flipY: boolean;
    generateMipmaps: boolean;
    wrapS: any;
    wrapT: any;
    minFilter: any;
    magFilter: any;
    anisotropy: number;
    /** @type {TextureColorSpace|undefined} */
    colorSpace: TextureColorSpace | undefined;
    /** @type {TextureMips|undefined} */
    mips: TextureMips | undefined;
    /** @type {number|null} Mip levels of the last upload (explicit upload only; null for the default one). */
    mipLevels: number | null;
    /** @type {[number, number]|null} Width and height of the last uploaded image (null before the first upload). */
    size: [number, number] | null;
    glTexture: any;
    ready: boolean;
    loading: Promise<any>;
    contexts: Map<any, any>;
    Context(gl: any): any;
    /**
     * Uploads or begins loading the source when first required by a renderer.
     * @param {WebGL2RenderingContext} gl - Active graphics context.
     * @param {WebGLTexture|null} [fallbackTexture=null] - Temporary texture while loading.
     * @returns {WebGLTexture|null} Current GPU texture or fallback.
     */
    EnsureGPU(gl: WebGL2RenderingContext, fallbackTexture?: WebGLTexture | null): WebGLTexture | null;
    LoadImage(gl: any): any;
    Upload(gl: any, image: any): any;
    Dispose(gl: any): void;
}
/**
 * Colour space of an explicit upload: `"srgb"` stores SRGB8_ALPHA8 (sampled as linear), `"linear"` RGBA8.
 */
export type TextureColorSpace = "srgb" | "linear";
/**
 * Mip chain of an explicit upload: `"auto"` the full chain, `"none"` one level, or a level count.
 */
export type TextureMips = "auto" | "none" | number;
