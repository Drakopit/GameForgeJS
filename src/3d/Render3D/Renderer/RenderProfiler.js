/**
 * Opt-in pass-level profiling for `WebGL3DRenderer` (see `WebGL3DRenderer.EnableProfiling`).
 *
 * Nothing here runs unless a renderer is given a profiler: a renderer without one draws exactly
 * as before, issues no queries and allocates nothing for profiling.
 *
 * - Pass counters: draw calls, triangles and vertices of each pass (`color`, `shadow`,
 *   `localShadows`, `probes`, `reflection`, `ao`, `decals`, `contact`, `ssr`, `sky`, `volumetric`, `taa`, `dof`, `motionBlur`, `bloom`, `lensFlare`, `post`, `grading`, `aa`). Mesh passes add up to the renderer's aggregate
 *   `stats.drawCalls`; `sky` matches `stats.sky`; `color.triangles` matches `stats.triangles`.
 * - CPU phases: milliseconds (`performance.now`) of the renderer's phases (`scene`: gathering and
 *   culling, then the submission of each pass, `render`: the whole call) and of any phase the
 *   caller times with `BeginCpu` / `EndCpu` (e.g. `pose` around animation and CPU skinning).
 * - GPU passes: `EXT_disjoint_timer_query_webgl2` TIME_ELAPSED queries scoped per pass, when the
 *   extension exists and `gpu: true` was asked for. Results arrive a few frames later (`Poll`).
 * - Resource ledger: counts and estimated bytes of the buffers, textures and renderbuffers
 *   created and deleted on the WebGL context while it is attached (see `ResourceLedger`).
 */

/** Passes with their own counters, in frame order. */
export const RENDER_PASSES = Object.freeze(/** @type {const} */ (["shadow", "localShadows", "probes", "reflection", "ao", "decals", "contact", "ssr", "color", "sky", "volumetric", "taa", "dof", "motionBlur", "bloom", "lensFlare", "post", "grading", "aa"]));
/** Renderer CPU phases reset at the start of every frame (caller phases such as `pose` are kept). */
export const RENDER_CPU_PHASES = Object.freeze(/** @type {const} */ (["scene", "shadow", "localShadows", "probes", "reflection", "ao", "decals", "contact", "ssr", "color", "volumetric", "taa", "dof", "motionBlur", "bloom", "lensFlare", "post", "grading", "aa", "render"]));
/**
 * Passes that get a GPU timer scope (sky draws inside the color and reflection scopes; the G15
 * `volumetric` scope interrupts the color scope between the opaque and the transparent meshes).
 */
export const GPU_SCOPES = Object.freeze(/** @type {const} */ (["shadow", "localShadows", "probes", "reflection", "ao", "decals", "contact", "ssr", "color", "volumetric", "taa", "dof", "motionBlur", "bloom", "lensFlare", "post", "grading", "aa"]));
/** Timer queries in flight at most; frames beyond it are not timed (the GPU is that far behind). */
const MAX_PENDING_QUERIES = 96;

const now = () => globalThis.performance?.now?.() ?? Date.now();

/** @returns {RenderPassStats} */
function emptyPass() {
    return { drawCalls: 0, triangles: 0, vertices: 0 };
}

/** Opt-in pass-level profiling for `WebGL3DRenderer` (see the module comment above). */
export class RenderProfiler {
    /**
     * @param {WebGL2RenderingContext} gl
     * @param {RenderProfilerOptions} [options]
     */
    constructor(gl, { passes = true, cpu = true, gpu = false, ledger = false } = {}) {
        this.gl = gl;
        /** Frames begun since the profiler was created. */
        this.frame = 0;
        this.inFrame = false;
        /** Per-pass counters of the last frame, or null when not counted. */
        /** @type {RenderPassCounters|null} */
        this.passes = passes ? /** @type {RenderPassCounters} */ (Object.fromEntries(RENDER_PASSES.map(name => [name, emptyPass()]))) : null;
        /** CPU milliseconds by phase (renderer phases of the last frame, caller phases as last measured). */
        /** @type {Record<string, number>|null} */
        this.cpu = cpu ? Object.fromEntries(RENDER_CPU_PHASES.map(name => [name, 0])) : null;
        /** @private @type {Record<string, number|undefined>|null} */
        this.cpuStarts = cpu ? Object.create(null) : null;
        /** @type {ResourceLedger|null} */
        this.ledger = ledger ? ResourceLedger.Attach(gl) : null;
        /** @type {RenderProfilerGpu} */
        this.gpu = { requested: Boolean(gpu), supported: false, scopes: [], frame: -1, passes: null, disjoint: 0, dropped: 0 };
        /** @private @type {any} */
        this.timer = null;
        if (gpu) {
            const ext = gl.getExtension?.("EXT_disjoint_timer_query_webgl2") ?? null;
            if (ext && typeof gl.createQuery === "function") {
                this.timer = { ext, free: [], pending: [], frames: new Map(), active: null };
                this.gpu.supported = true;
                this.gpu.scopes = [...GPU_SCOPES];
            }
        }
    }

    /** Starts a frame: zeroes the pass counters and renderer phases, collects finished GPU queries. */
    BeginFrame() {
        this.frame++;
        this.inFrame = true;
        if (this.passes) for (const name of RENDER_PASSES) {
            const pass = this.passes[name];
            pass.drawCalls = 0; pass.triangles = 0; pass.vertices = 0;
        }
        if (this.cpu) for (const name of RENDER_CPU_PHASES) this.cpu[name] = 0;
        this.ledger?.BeginFrame();
        if (this.timer) this.Poll();
    }

    /** Ends the frame begun by BeginFrame (its GPU results can now be published). */
    EndFrame() {
        this.inFrame = false;
    }

    /**
     * The counters of a pass (null when passes are not counted).
     * @param {string} name
     * @returns {RenderPassStats|null}
     */
    Pass(name) {
        return this.passes ? this.passes[name] ?? null : null;
    }

    /**
     * Starts timing a CPU phase.
     * @param {string} name
     */
    BeginCpu(name) {
        if (this.cpuStarts) this.cpuStarts[name] = now();
    }

    /**
     * Ends a CPU phase started with BeginCpu and returns its milliseconds (added to the frame's total).
     * @param {string} name
     * @returns {number}
     */
    EndCpu(name) {
        if (!this.cpuStarts) return 0;
        const start = this.cpuStarts[name];
        if (start === undefined) return 0;
        const elapsed = now() - start;
        this.cpuStarts[name] = undefined;
        this.cpu[name] = RENDER_CPU_PHASES.includes(name) ? (this.cpu[name] ?? 0) + elapsed : elapsed;
        return elapsed;
    }

    /**
     * Opens the GPU timer scope of a pass (one scope at a time: WebGL timer queries do not nest).
     * @param {string} pass
     */
    BeginGpu(pass) {
        const timer = this.timer;
        if (!timer || timer.active) return;
        if (timer.pending.length >= MAX_PENDING_QUERIES) { this.gpu.dropped++; return; }
        const gl = this.gl;
        const query = timer.free.pop() ?? gl.createQuery();
        if (!query) return;
        gl.beginQuery(timer.ext.TIME_ELAPSED_EXT, query);
        timer.active = { query, pass, frame: this.frame };
    }

    /** Closes the open GPU timer scope. */
    EndGpu() {
        const timer = this.timer;
        if (!timer?.active) return;
        this.gl.endQuery(timer.ext.TIME_ELAPSED_EXT);
        timer.pending.push(timer.active);
        const count = timer.frames.get(timer.active.frame);
        if (count) count.open++;
        else timer.frames.set(timer.active.frame, { open: 1, passes: {} });
        timer.active = null;
    }

    /**
     * Reads the GPU queries that finished. When every scope of a frame has a result, it becomes
     * `gpu.passes` (milliseconds by pass) and `gpu.frame`. A disjoint event discards what was in flight.
     * @returns {boolean} True when no query is still pending.
     */
    Poll() {
        const timer = this.timer;
        if (!timer) return true;
        const gl = this.gl;
        if (timer.pending.length && gl.getParameter(timer.ext.GPU_DISJOINT_EXT)) {
            this.gpu.disjoint++;
            for (const entry of timer.pending) timer.free.push(entry.query);
            timer.pending.length = 0;
            timer.frames.clear();
            return true;
        }
        let done = 0;
        for (; done < timer.pending.length; done++) {
            const entry = timer.pending[done];
            if (!gl.getQueryParameter(entry.query, gl.QUERY_RESULT_AVAILABLE)) break;
            const nanoseconds = Number(gl.getQueryParameter(entry.query, gl.QUERY_RESULT));
            timer.free.push(entry.query);
            const frame = timer.frames.get(entry.frame);
            if (!frame) continue;
            frame.passes[entry.pass] = (frame.passes[entry.pass] ?? 0) + nanoseconds / 1e6;
            frame.open--;
        }
        if (done) timer.pending.splice(0, done);
        // A frame is published once all of its scopes have results (frames finish in order).
        for (const [serial, frame] of timer.frames) {
            if (frame.open || (this.inFrame && serial === this.frame)) break;
            this.gpu.frame = serial;
            this.gpu.passes = frame.passes;
            timer.frames.delete(serial);
        }
        return timer.pending.length === 0;
    }

    /**
     * A plain snapshot of the last frame for reports.
     * @returns {RenderProfilerSnapshot}
     */
    Snapshot() {
        return {
            frame: this.frame,
            passes: this.passes ? structuredClone(this.passes) : null,
            cpu: this.cpu ? { ...this.cpu } : null,
            gpu: { requested: this.gpu.requested, supported: this.gpu.supported, scopes: [...this.gpu.scopes],
                frame: this.gpu.frame, passes: this.gpu.passes ? { ...this.gpu.passes } : null,
                disjoint: this.gpu.disjoint, dropped: this.gpu.dropped },
            ledger: this.ledger ? this.ledger.Snapshot() : null,
        };
    }

    /** Deletes the timer queries and detaches the ledger. */
    Dispose() {
        const timer = this.timer;
        if (timer) {
            if (timer.active) this.EndGpu();
            for (const query of timer.free) this.gl.deleteQuery(query);
            for (const entry of timer.pending) this.gl.deleteQuery(entry.query);
            this.timer = null;
        }
        this.ledger?.Detach();
        this.ledger = null;
    }
}

/** Bytes per texel of sized and unsized internal formats (4 when unknown). */
const TEXEL_BYTES = {
    R8: 1, R8UI: 1, R8I: 1, ALPHA: 1, LUMINANCE: 1, LUMINANCE_ALPHA: 2, RG8: 2, R16F: 2, R16UI: 2, R16I: 2,
    RGB: 3, RGB8: 3, SRGB8: 3, RGBA: 4, RGBA8: 4, SRGB8_ALPHA8: 4, R32F: 4, RG16F: 4, R11F_G11F_B10F: 4, RGB10_A2: 4,
    DEPTH_COMPONENT16: 2, DEPTH_COMPONENT24: 4, DEPTH_COMPONENT32F: 4, DEPTH24_STENCIL8: 4, DEPTH32F_STENCIL8: 8,
    DEPTH_COMPONENT: 4, DEPTH_STENCIL: 4, STENCIL_INDEX8: 1,
    RG32F: 8, RGBA16F: 8, RGB16F: 6, RGB32F: 12, RGBA32F: 16, RGBA32UI: 16, RGBA32I: 16,
};

function emptyKind() {
    return { created: 0, deleted: 0, live: 0, bytes: 0, peakBytes: 0 };
}

/** Bytes of a bufferData `size or data` argument. */
function bufferBytes(data, srcOffset = 0, length = 0) {
    if (typeof data === "number") return data;
    if (!data) return 0;
    if (ArrayBuffer.isView(data)) {
        const element = data.BYTES_PER_ELEMENT ?? 1;
        return length ? length * element : data.byteLength - srcOffset * element;
    }
    return data.byteLength ?? 0;
}

/** Width and height of a texImage2D call (sized or from an image source). */
function imageSize(args) {
    if (args.length >= 8) return [Number(args[3]) || 0, Number(args[4]) || 0];
    const source = args[5];
    return [source?.videoWidth || source?.naturalWidth || source?.displayWidth || source?.width || 0,
        source?.videoHeight || source?.naturalHeight || source?.displayHeight || source?.height || 0];
}

const LEDGERS = new WeakMap();
/** Methods the ledger wraps on the context instance while attached. */
const WRAPPED = ["createBuffer", "deleteBuffer", "bindBuffer", "bufferData", "bufferSubData", "bindVertexArray",
    "createTexture", "deleteTexture", "activeTexture", "bindTexture", "texImage2D", "texImage3D", "texStorage2D",
    "texStorage3D", "texSubImage2D", "generateMipmap", "createRenderbuffer", "deleteRenderbuffer", "bindRenderbuffer",
    "renderbufferStorage", "renderbufferStorageMultisample"];

/**
 * Counts and estimated bytes of a WebGL context's buffers, textures and renderbuffers: created,
 * deleted, live, current bytes and peak bytes per kind, a total, and the bytes uploaded during
 * the last frame (bufferData / bufferSubData / texImage / texSubImage).
 *
 * One ledger per context, shared by the renderers that attach it (reference counted). It wraps
 * the context's resource calls on the context object itself while attached and removes the
 * wrappers on the last Detach; it sees only resources created while attached. Bytes are
 * estimates: level 0 per texture image, 4/3 of it after generateMipmap, samples times the
 * size of a multisampled renderbuffer. Immutable textures (texStorage2D) count their exact mip
 * chain (six faces for a cube map), and a generateMipmap on them adds nothing. `Describe(texture)` gives a texture's
 * internal format, colour space and mip levels.
 */
export class ResourceLedger {
    /**
     * The context's ledger, attached (created on first use).
     * @param {WebGL2RenderingContext} gl
     * @returns {ResourceLedger}
     */
    static Attach(gl) {
        let ledger = LEDGERS.get(gl);
        if (!ledger) LEDGERS.set(gl, ledger = new ResourceLedger(gl));
        ledger.#attach();
        return ledger;
    }

    /**
     * The context's ledger if one is attached.
     * @param {WebGL2RenderingContext} gl
     * @returns {ResourceLedger|null}
     */
    static Of(gl) {
        const ledger = LEDGERS.get(gl);
        return ledger?.attached ? ledger : null;
    }

    /** @param {WebGL2RenderingContext} gl */
    constructor(gl) {
        this.gl = gl;
        this.attached = 0;
        /** @type {ResourceKindCounters} */
        this.buffers = emptyKind();
        /** @type {ResourceKindCounters} */
        this.textures = emptyKind();
        /** @type {ResourceKindCounters} */
        this.renderbuffers = emptyKind();
        /** @type {{bytes: number, peakBytes: number}} */
        this.total = { bytes: 0, peakBytes: 0 };
        /** Bytes sent to the GPU since the last BeginFrame, and in the frame before it. */
        this.uploadBytes = 0;
        this.lastFrameUploadBytes = 0;
        /**
         * Named render targets registered by renderers (e.g. `sceneHdr` with `hdr: true`): their
         * descriptor and bytes. Listed in Snapshot as `targets` only when there is at least one.
         * @type {Map<string, RenderTargetDescriptor>}
         */
        this.targets = new Map();
        /** @private */
        this.entries = new WeakMap();
        /** @private @type {Record<string, Function>|null} */
        this.originals = null;
        /** @private @type {Map<number, number>|null} */
        this.formatBytes = null;
        /** @private */
        this.binding = { buffers: new Map(), unit: 0, textures: new Map(), renderbuffer: null, vao: null, vaoElements: new Map() };
    }

    /** Starts a frame's upload count. */
    BeginFrame() {
        this.lastFrameUploadBytes = this.uploadBytes;
        this.uploadBytes = 0;
    }

    /**
     * A plain copy of the counters (and of the named targets, when any is registered).
     * @returns {ResourceLedgerSnapshot}
     */
    Snapshot() {
        /** @type {ResourceLedgerSnapshot} */
        const snapshot = {
            buffers: { ...this.buffers }, textures: { ...this.textures }, renderbuffers: { ...this.renderbuffers },
            total: { ...this.total }, uploadBytes: this.uploadBytes, lastFrameUploadBytes: this.lastFrameUploadBytes,
        };
        if (this.targets.size) snapshot.targets = Object.fromEntries([...this.targets].map(([name, target]) => [name, { ...target }]));
        return snapshot;
    }

    /**
     * Registers (or updates) a named render target: `{ format, samples, scale, colorSpace, width,
     * height, bytes, ... }`. Its GPU memory is already counted under textures / renderbuffers;
     * this names it for reports.
     * @param {string} name
     * @param {RenderTargetDescriptor} descriptor
     */
    SetTarget(name, descriptor) {
        this.targets.set(name, descriptor);
    }

    /**
     * Removes a named render target.
     * @param {string} name
     */
    DeleteTarget(name) {
        this.targets.delete(name);
    }

    /** Releases one attachment; the last one removes the wrappers. */
    Detach() {
        if (!this.attached || --this.attached) return;
        for (const name of Object.keys(this.originals ?? {})) delete this.gl[name];
        this.originals = null;
    }

    #attach() {
        if (this.attached++) return;
        const gl = this.gl;
        const originals = this.originals = {};
        for (const name of WRAPPED) {
            const original = gl[name];
            if (typeof original !== "function") continue;
            originals[name] = original;
            const hook = this.#hooks[name];
            gl[name] = (...args) => {
                const result = original.apply(gl, args);
                hook?.(args, result);
                return result;
            };
        }
    }

    #kind(name) {
        return this[name];
    }

    #track(kind, object) {
        if (!object) return;
        const counters = this.#kind(kind);
        counters.created++; counters.live++;
        this.entries.set(object, { kind, bytes: 0, images: kind === "textures" ? new Map() : null, mipmaps: false,
            format: null, width: 0, height: 0, levels: 0, storage: false });
    }

    #setBytes(object, bytes) {
        const entry = object && this.entries.get(object);
        if (!entry) return;
        this.#change(entry, bytes - entry.bytes);
        entry.bytes = bytes;
    }

    #change(entry, delta) {
        if (!delta) return;
        const counters = this.#kind(entry.kind);
        counters.bytes += delta;
        if (counters.bytes > counters.peakBytes) counters.peakBytes = counters.bytes;
        this.total.bytes += delta;
        if (this.total.bytes > this.total.peakBytes) this.total.peakBytes = this.total.bytes;
    }

    #delete(object) {
        const entry = object && this.entries.get(object);
        if (!entry) return;
        this.#change(entry, -entry.bytes);
        const counters = this.#kind(entry.kind);
        counters.deleted++; counters.live--;
        this.entries.delete(object);
    }

    #texelBytes(format) {
        if (!this.formatBytes) {
            this.formatBytes = new Map();
            for (const [name, bytes] of Object.entries(TEXEL_BYTES)) if (this.gl[name] !== undefined) this.formatBytes.set(this.gl[name], bytes);
        }
        return this.formatBytes.get(format) ?? 4;
    }

    /** Bytes per pixel of client data in `format` / `type` (uploads). */
    #pixelBytes(format, type) {
        const gl = this.gl;
        const components = format === gl.RGBA || format === gl.RGBA_INTEGER ? 4 : format === gl.RGB || format === gl.RGB_INTEGER ? 3
            : format === gl.RG || format === gl.RG_INTEGER || format === gl.LUMINANCE_ALPHA ? 2 : 1;
        if (type === gl.FLOAT || type === gl.UNSIGNED_INT || type === gl.INT) return components * 4;
        if (type === gl.HALF_FLOAT || type === gl.UNSIGNED_SHORT || type === gl.SHORT) return components * 2;
        if (type === gl.UNSIGNED_SHORT_5_6_5 || type === gl.UNSIGNED_SHORT_4_4_4_4 || type === gl.UNSIGNED_SHORT_5_5_5_1) return 2;
        if (type === gl.UNSIGNED_INT_24_8 || type === gl.UNSIGNED_INT_2_10_10_10_REV || type === gl.UNSIGNED_INT_10F_11F_11F_REV || type === gl.UNSIGNED_INT_5_9_9_9_REV) return 4;
        return components;
    }

    /** The texture bound for a texImage target (cube faces resolve to the cube map binding). */
    #boundTexture(target) {
        const gl = this.gl;
        const faces = [gl.TEXTURE_CUBE_MAP_POSITIVE_X, gl.TEXTURE_CUBE_MAP_NEGATIVE_X, gl.TEXTURE_CUBE_MAP_POSITIVE_Y,
            gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, gl.TEXTURE_CUBE_MAP_POSITIVE_Z, gl.TEXTURE_CUBE_MAP_NEGATIVE_Z];
        const binding = faces.includes(target) ? gl.TEXTURE_CUBE_MAP : target;
        return this.binding.textures.get(`${this.binding.unit}:${binding}`) ?? null;
    }

    /** Records a texture's internal format and level-0 size / level count. */
    #textureShape(texture, format, width, height, levels) {
        const entry = texture && this.entries.get(texture);
        if (!entry) return;
        entry.format = format; entry.width = width; entry.height = height;
        if (levels) { entry.levels = levels; entry.storage = true; }
    }

    /**
     * A tracked texture's internal format (constant name), colour space ("srgb" for SRGB8 /
     * SRGB8_ALPHA8, else "linear"), mip levels and estimated bytes; null when not tracked.
     * @param {WebGLTexture} texture
     * @returns {ResourceLedgerTexture|null}
     */
    Describe(texture) {
        const entry = texture && this.entries.get(texture);
        if (!entry || entry.kind !== "textures") return null;
        const gl = this.gl;
        const name = Object.keys(TEXEL_BYTES).find(key => gl[key] !== undefined && gl[key] === entry.format) ?? entry.format;
        const full = Math.floor(Math.log2(Math.max(1, entry.width, entry.height))) + 1;
        const levels = entry.storage ? entry.levels : entry.mipmaps ? full : Math.max(1, new Set([...entry.images.keys()].map(key => key.split(":")[1])).size);
        return {
            internalFormat: name,
            colorSpace: name === "SRGB8_ALPHA8" || name === "SRGB8" ? "srgb" : "linear",
            width: entry.width, height: entry.height, levels, bytes: entry.bytes,
        };
    }

    #textureImage(texture, key, bytes) {
        const entry = texture && this.entries.get(texture);
        if (!entry) return;
        entry.images.set(key, bytes);
        let sum = 0;
        for (const value of entry.images.values()) sum += value;
        this.#setBytes(texture, entry.mipmaps ? Math.round(sum * 4 / 3) : sum);
    }

    #boundBuffer(target) {
        const binding = this.binding;
        if (target === this.gl.ELEMENT_ARRAY_BUFFER && binding.vao) return binding.vaoElements.get(binding.vao) ?? null;
        return binding.buffers.get(target) ?? null;
    }

    #hooks = {
        createBuffer: (_, buffer) => this.#track("buffers", buffer),
        deleteBuffer: ([buffer]) => this.#delete(buffer),
        bindBuffer: ([target, buffer]) => {
            const binding = this.binding;
            if (target === this.gl.ELEMENT_ARRAY_BUFFER && binding.vao) binding.vaoElements.set(binding.vao, buffer);
            else binding.buffers.set(target, buffer);
        },
        bindVertexArray: ([vao]) => { this.binding.vao = vao ?? null; },
        bufferData: ([target, data, , srcOffset, length]) => {
            const bytes = bufferBytes(data, srcOffset, length);
            this.#setBytes(this.#boundBuffer(target), bytes);
            if (typeof data !== "number") this.uploadBytes += bytes;
        },
        bufferSubData: ([, , data, srcOffset, length]) => { this.uploadBytes += bufferBytes(data, srcOffset, length); },
        createTexture: (_, texture) => this.#track("textures", texture),
        deleteTexture: ([texture]) => this.#delete(texture),
        activeTexture: ([unit]) => { this.binding.unit = unit; },
        bindTexture: ([target, texture]) => { this.binding.textures.set(`${this.binding.unit}:${target}`, texture); },
        texImage2D: args => {
            const [width, height] = imageSize(args);
            const bytes = width * height * this.#texelBytes(args[2]);
            if (Number(args[1]) === 0) this.#textureShape(this.#boundTexture(args[0]), args[2], width, height, 0);
            this.#textureImage(this.#boundTexture(args[0]), `${args[0]}:${args[1]}`, bytes);
            const pixels = args.length >= 8 ? args[8] : args[5];
            if (pixels) this.uploadBytes += bytes;
        },
        texImage3D: args => {
            const bytes = (Number(args[3]) || 0) * (Number(args[4]) || 0) * (Number(args[5]) || 0) * this.#texelBytes(args[2]);
            this.#textureImage(this.#boundTexture(args[0]), `${args[0]}:${args[1]}`, bytes);
            if (args[9]) this.uploadBytes += bytes;
        },
        texStorage2D: ([target, levels, format, width, height]) => {
            let bytes = 0;
            for (let level = 0, w = width, h = height; level < levels; level++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) bytes += w * h;
            if (target === this.gl.TEXTURE_CUBE_MAP) bytes *= 6;
            this.#textureShape(this.#boundTexture(target), format, width, height, levels);
            this.#textureImage(this.#boundTexture(target), `${target}:storage`, bytes * this.#texelBytes(format));
        },
        texStorage3D: ([target, levels, format, width, height, depth]) => {
            this.#textureImage(this.#boundTexture(target), `${target}:storage`, width * height * depth * this.#texelBytes(format) * (levels > 1 ? 4 / 3 : 1));
        },
        texSubImage2D: args => {
            // (target, level, x, y, width, height, format, type, pixels) or (target, level, x, y, format, type, source).
            const sized = args.length >= 9;
            const [width, height] = sized ? [Number(args[4]) || 0, Number(args[5]) || 0] : imageSize([0, 0, 0, 0, 0, args[6]]);
            this.uploadBytes += width * height * (sized ? this.#pixelBytes(args[6], args[7]) : 4);
        },
        generateMipmap: ([target]) => {
            const texture = this.#boundTexture(target);
            const entry = texture && this.entries.get(texture);
            // Immutable storage already counts every level it allocated.
            if (!entry || entry.mipmaps || entry.storage) return;
            entry.mipmaps = true;
            this.#setBytes(texture, Math.round(entry.bytes * 4 / 3));
        },
        createRenderbuffer: (_, renderbuffer) => this.#track("renderbuffers", renderbuffer),
        deleteRenderbuffer: ([renderbuffer]) => this.#delete(renderbuffer),
        bindRenderbuffer: ([, renderbuffer]) => { this.binding.renderbuffer = renderbuffer; },
        renderbufferStorage: ([, format, width, height]) => {
            this.#setBytes(this.binding.renderbuffer, width * height * this.#texelBytes(format));
        },
        renderbufferStorageMultisample: ([, samples, format, width, height]) => {
            this.#setBytes(this.binding.renderbuffer, Math.max(1, samples) * width * height * this.#texelBytes(format));
        },
    };
}

/** @typedef {typeof RENDER_PASSES[number]} RenderPassName */
/**
 * @typedef {Object} RenderPassStats
 * @property {number} drawCalls
 * @property {number} triangles
 * @property {number} vertices
 */
/** @typedef {Record<RenderPassName, RenderPassStats>} RenderPassCounters */
/**
 * @typedef {Object} RenderProfilerOptions
 * @property {boolean} [passes=true] - Count draws, triangles and vertices per pass.
 * @property {boolean} [cpu=true] - Time CPU phases with performance.now.
 * @property {boolean} [gpu=false] - Time passes with EXT_disjoint_timer_query_webgl2 when available.
 * @property {boolean} [ledger=false] - Attach the context's resource ledger.
 */
/**
 * @typedef {Object} ResourceKindCounters
 * @property {number} created
 * @property {number} deleted
 * @property {number} live
 * @property {number} bytes
 * @property {number} peakBytes
 */
/**
 * A named render target registered in the ledger (e.g. `sceneHdr` with `hdr: true`). Its GPU
 * memory is also counted under `textures` / `renderbuffers`; the entry names it for reports.
 * @typedef {Object} RenderTargetDescriptor
 * @property {string} format - Colour format, e.g. "RGBA16F" or "RGBA8".
 * @property {string} [depthFormat] - Depth format when the target has its own depth, e.g. "DEPTH_COMPONENT24".
 * @property {number} samples - MSAA samples (0: single-sampled).
 * @property {number} scale - Size relative to the canvas.
 * @property {string} colorSpace - "scene" (scene-referred values) or "display" (display-referred, 0–1).
 * @property {number} width
 * @property {number} height
 * @property {number} [colorBytes]
 * @property {number} [depthBytes]
 * @property {number} bytes - Total bytes of the target's images.
 */
/**
 * @typedef {Object} ResourceLedgerSnapshot
 * @property {ResourceKindCounters} buffers
 * @property {ResourceKindCounters} textures
 * @property {ResourceKindCounters} renderbuffers
 * @property {{bytes: number, peakBytes: number}} total
 * @property {number} uploadBytes
 * @property {number} lastFrameUploadBytes
 * @property {Record<string, RenderTargetDescriptor>} [targets] - Named render targets, present only when at least one is registered.
 */
/**
 * @typedef {Object} ResourceLedgerTexture
 * @property {string|number|null} internalFormat
 * @property {"srgb"|"linear"} colorSpace
 * @property {number} width
 * @property {number} height
 * @property {number} levels
 * @property {number} bytes
 */
/**
 * @typedef {Object} RenderProfilerGpu
 * @property {boolean} requested
 * @property {boolean} supported
 * @property {string[]} scopes
 * @property {number} frame - Frame serial of `passes`, -1 until a frame resolves.
 * @property {Record<string, number>|null} passes - GPU milliseconds by pass of the last resolved frame.
 * @property {number} disjoint
 * @property {number} dropped
 */
/**
 * @typedef {Object} RenderProfilerSnapshot
 * @property {number} frame
 * @property {RenderPassCounters|null} passes
 * @property {Record<string, number>|null} cpu
 * @property {RenderProfilerGpu} gpu
 * @property {ResourceLedgerSnapshot|null} ledger
 */
