import { ShaderLink } from "./ShaderLink.js";

/**
 * A uniform's location and the value last uploaded to it (null: unknown, upload).
 * @typedef {{ location: WebGLUniformLocation|null, value: Float32Array|number|null }} UniformSlot
 */

/**
 * Phase 4 (MF-07): true when `value` is what the slot holds (as the GPU stores it: 32-bit floats);
 * otherwise remembers it and answers false, so the caller uploads it. A scalar compares as a float
 * (`asInteger` false) or as an integer.
 * @param {UniformSlot} slot
 * @param {number|ArrayLike<number>} value
 * @param {boolean} [asInteger]
 * @returns {boolean}
 */
export function SameUniformValue(slot, value, asInteger = false) {
    if (typeof value === "number" || typeof value === "boolean") {
        const v = asInteger ? Number(value) : Math.fround(Number(value));
        if (slot.value === v) return true;
        slot.value = v;
        return false;
    }
    // Not a value (a caller passing nothing): uploaded as before, nothing remembered.
    if (value === null || value === undefined || typeof value.length !== "number") { slot.value = null; return false; }
    const n = value.length;
    let held = slot.value;
    if (held instanceof Float32Array && held.length === n) {
        let index = 0;
        while (index < n && held[index] === Math.fround(value[index])) index++;
        if (index === n) return true;
        held.set(value);
        return false;
    }
    slot.value = Float32Array.from(value);
    return false;
}

/** The uniforms of a program that is not linked (yet): nothing, and nothing cached. */
const NO_UNIFORMS = Object.freeze(new Map());

/**
 * A WebGL shader program with cached uniform locations.
 *
 * Programs have one path: a `ProgramPipeline` submits the link (`ShaderLink`, compile + link
 * without waiting) and hands out the Shader at once; the pipeline completes it when the driver
 * finished (`COMPLETION_STATUS_KHR`) or, inside `ProgramPipeline.Synchronous`, before first use.
 * Ask for programs with `ProgramPipeline.For(gl).Request(vertex, fragment, label)`; games
 * generally select a material instead.
 *
 * @param {WebGL2RenderingContext} gl - Context the program belongs to.
 * @param {ShaderLink} link - The submitted link.
 * @param {import("./ProgramPipeline.js").ProgramPipeline} pipeline - The pipeline that completes it.
 * @param {string} [label=link.label] - Error-reporting label.
 */
export class Shader {
    constructor(gl, link, pipeline, label = link?.label ?? "Shader") {
        if (!(link instanceof ShaderLink)) {
            throw new TypeError(`Shader "${label}": new Shader(gl, vertex, fragment) no longer compiles sources (it blocked the main thread). `
                + "Ask the context's pipeline: ProgramPipeline.For(gl).Request(vertex, fragment, label) (docs/program-pipeline.pt-BR.md).");
        }
        this.gl = gl;
        this.label = label;
        /**
         * The link still compiling: null once linked or failed. While set, `program` is the link's
         * program, not yet usable.
         * @type {ShaderLink|null}
         */
        this.link = link;
        /** The ProgramPipeline that completes the link and settles draws while it is pending. */
        this.pipeline = pipeline;
        /** Why the link failed (the program is then null). @type {Error|null} */
        this.error = null;
        /** "pass" or "object": what a draw with it skipped while pending counts as (see ProgramPipeline). */
        this.kind = "pass";
        /** When the link was submitted (performance.now()). */
        this.submitted = 0;
        /** The fence after the link (pipelines without KHR_parallel_shader_compile), or null. @type {WebGLSync|null} */
        this.fence = null;
        /** @type {WebGLProgram|null} */
        this.program = link.program;
        this.uniforms = new Map();
        /**
         * Phase 4 (MF-07): the value each uniform was last given through `UniformSlot` (name ->
         * { location, value }), so a renderer uploads a uniform only when its value changed. GL
         * keeps uniform values per program, so the record lives as long as this program.
         * @type {Map<string, UniformSlot>}
         */
        this.slots = new Map();
    }

    /** True when the program is linked and can draw (not pending, failed or deleted). */
    get ready() {
        return !this.link && Boolean(this.program);
    }

    /**
     * Completes the link (blocks until the driver finished it when it has not). Called by the owning
     * ProgramPipeline; a failure leaves `program` null and `error` set.
     * @returns {boolean} True when the program linked.
     */
    Complete() {
        const link = this.link;
        if (!link) return Boolean(this.program);
        this.link = null;
        try {
            this.program = link.Finish();
        } catch (error) {
            this.program = null;
            this.error = error;
        }
        return Boolean(this.program);
    }

    /**
     * Binds this program for subsequent draw calls. A program still linking (or whose link failed)
     * is not bound: its pipeline binds its placeholder, which draws nothing, and counts the draw.
     * @returns {boolean} False when the program could not be bound (the draw draws nothing).
     */
    Use() {
        if ((this.link || this.error) && !this.pipeline.Settle(this)) {
            this.pipeline.UsePlaceholder();
            return false;
        }
        if (!this.program && !this.reportedDeleted) {
            // Binding a deleted program binds none: the browser then floods the console with
            // "location is not from the associated program" / "no valid shader program in use"
            // without saying which program. Say it once, with the call site (the warning's stack).
            this.reportedDeleted = true;
            console.warn(`Shader "${this.label}": Use() after Dispose(): its program was deleted while still cached, so draws with it fail. Release programs through the renderer (WebGL3DRenderer.ReleaseMaterialPrograms / ReleaseContext), not with Shader.Dispose.`);
        }
        this.gl.useProgram(this.program);
        return Boolean(this.program);
    }

    /**
     * Obtains and caches a named uniform location.
     * @param {string} name - GLSL uniform name.
     * @returns {WebGLUniformLocation|null} Located uniform.
     */
    GetUniform(name) {
        if (this.link) return null;
        if (!this.uniforms.has(name)) {
            this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
        }
        return this.uniforms.get(name);
    }

    /**
     * Phase 4 (MF-07): the location of a uniform with the value it last uploaded (see
     * `SameUniformValue`), or null while the program links. A caller that uploads the uniform some
     * other way forgets the value first (`ForgetUniformValue`).
     * @param {string} name - GLSL uniform name.
     * @returns {UniformSlot|null}
     */
    UniformSlot(name) {
        if (this.link) return null;
        let slot = this.slots.get(name);
        if (!slot) this.slots.set(name, slot = { location: this.GetUniform(name), value: null });
        return slot;
    }

    /**
     * Phase 4 (MF-07): forgets the value last uploaded through `UniformSlot` (the next upload is
     * sent whatever its value): for a uniform also written another way.
     * @param {string} name - GLSL uniform name.
     */
    ForgetUniformValue(name) {
        const slot = this.slots.get(name);
        if (slot) slot.value = null;
    }

    /**
     * Active uniforms of the linked program: name (without "[0]") → { type, size }.
     * @returns {Map<string, {type: number, size: number}>}
     */
    GetActiveUniforms() {
        if (this.activeUniforms) return this.activeUniforms;
        if (this.link || !this.program) return NO_UNIFORMS;
        const gl = this.gl;
        this.activeUniforms = new Map();
        const count = gl.getProgramParameter(this.program, gl.ACTIVE_UNIFORMS) ?? 0;
        for (let index = 0; index < count; index++) {
            const info = gl.getActiveUniform(this.program, index);
            if (info) this.activeUniforms.set(info.name.replace(/\[0\]$/, ""), { type: info.type, size: info.size });
        }
        return this.activeUniforms;
    }

    /**
     * Sets a numeric or boolean uniform with the setter its GLSL type needs: a vec3 takes the first
     * three numbers of a longer array, a vec4 given three gets alpha 1, an int or bool takes any number.
     * Samplers are bound by the renderer, not here.
     * @param {string} name - Uniform name.
     * @param {number|boolean|number[]|Float32Array} value - Value.
     * @returns {boolean} False when the program has no such active (non-sampler) uniform.
     */
    SetUniform(name, value) {
        const gl = this.gl;
        // Written here, not through a slot: a slot's remembered value no longer holds.
        this.ForgetUniformValue(name);
        this.ForgetUniformValue(`${name}[0]`);
        const info = this.GetActiveUniforms().get(name);
        const location = info && this.GetUniform(info.size > 1 ? `${name}[0]` : name);
        if (!location) return false;
        // Scalars (time, most properties) without building an array.
        if ((typeof value === "number" || typeof value === "boolean") && info.size === 1) {
            if (info.type === gl.FLOAT) { gl.uniform1f(location, Number(value)); return true; }
            if (info.type === gl.INT || info.type === gl.BOOL) { gl.uniform1i(location, Math.trunc(Number(value))); return true; }
        }
        const numbers = typeof value === "number" || typeof value === "boolean" ? [Number(value)] : Array.from(value ?? [], Number);
        const take = count => (numbers.length >= count ? numbers.slice(0, count)
            : [...numbers, ...new Array(count - numbers.length).fill(count === 4 && numbers.length === 3 ? 1 : 0)]);
        const array = info.size > 1;
        switch (info.type) {
            case gl.FLOAT: array ? gl.uniform1fv(location, numbers) : gl.uniform1f(location, numbers[0] ?? 0); break;
            case gl.FLOAT_VEC2: gl.uniform2fv(location, array ? numbers : take(2)); break;
            case gl.FLOAT_VEC3: gl.uniform3fv(location, array ? numbers : take(3)); break;
            case gl.FLOAT_VEC4: gl.uniform4fv(location, array ? numbers : take(4)); break;
            case gl.INT: case gl.BOOL: array ? gl.uniform1iv(location, numbers.map(Math.trunc)) : gl.uniform1i(location, Math.trunc(numbers[0] ?? 0)); break;
            case gl.INT_VEC2: case gl.BOOL_VEC2: gl.uniform2iv(location, take(2).map(Math.trunc)); break;
            case gl.INT_VEC3: case gl.BOOL_VEC3: gl.uniform3iv(location, take(3).map(Math.trunc)); break;
            case gl.INT_VEC4: case gl.BOOL_VEC4: gl.uniform4iv(location, take(4).map(Math.trunc)); break;
            case gl.FLOAT_MAT3: gl.uniformMatrix3fv(location, false, take(9)); break;
            case gl.FLOAT_MAT4: gl.uniformMatrix4fv(location, false, take(16)); break;
            default: return false;
        }
        return true;
    }

    /** True when the uniform is an active sampler2D. */
    IsSampler2D(name) {
        return this.GetActiveUniforms().get(name)?.type === this.gl.SAMPLER_2D;
    }

    Dispose() {
        if (this.fence) { this.gl.deleteSync(this.fence); this.fence = null; }
        if (this.link) {
            // Still linking: ANGLE must finish polling the link before the program is deleted.
            this.link.Cancel(this.pipeline.completionStatus);
            this.link = null;
        } else if (this.program) this.gl.deleteProgram(this.program);
        this.program = null;
    }
}
