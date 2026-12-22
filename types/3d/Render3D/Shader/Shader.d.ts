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
export function SameUniformValue(slot: UniformSlot, value: number | ArrayLike<number>, asInteger?: boolean): boolean;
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
    constructor(gl: any, link: any, pipeline: any, label?: any);
    gl: any;
    label: any;
    /**
     * The link still compiling: null once linked or failed. While set, `program` is the link's
     * program, not yet usable.
     * @type {ShaderLink|null}
     */
    link: ShaderLink | null;
    /** The ProgramPipeline that completes the link and settles draws while it is pending. */
    pipeline: any;
    /** Why the link failed (the program is then null). @type {Error|null} */
    error: Error | null;
    /** "pass" or "object": what a draw with it skipped while pending counts as (see ProgramPipeline). */
    kind: string;
    /** When the link was submitted (performance.now()). */
    submitted: number;
    /** The fence after the link (pipelines without KHR_parallel_shader_compile), or null. @type {WebGLSync|null} */
    fence: WebGLSync | null;
    /** @type {WebGLProgram|null} */
    program: WebGLProgram | null;
    uniforms: Map<any, any>;
    /**
     * Phase 4 (MF-07): the value each uniform was last given through `UniformSlot` (name ->
     * { location, value }), so a renderer uploads a uniform only when its value changed. GL
     * keeps uniform values per program, so the record lives as long as this program.
     * @type {Map<string, UniformSlot>}
     */
    slots: Map<string, UniformSlot>;
    /** True when the program is linked and can draw (not pending, failed or deleted). */
    get ready(): boolean;
    /**
     * Completes the link (blocks until the driver finished it when it has not). Called by the owning
     * ProgramPipeline; a failure leaves `program` null and `error` set.
     * @returns {boolean} True when the program linked.
     */
    Complete(): boolean;
    /**
     * Binds this program for subsequent draw calls. A program still linking (or whose link failed)
     * is not bound: its pipeline binds its placeholder, which draws nothing, and counts the draw.
     * @returns {boolean} False when the program could not be bound (the draw draws nothing).
     */
    Use(): boolean;
    reportedDeleted: boolean;
    /**
     * Obtains and caches a named uniform location.
     * @param {string} name - GLSL uniform name.
     * @returns {WebGLUniformLocation|null} Located uniform.
     */
    GetUniform(name: string): WebGLUniformLocation | null;
    /**
     * Phase 4 (MF-07): the location of a uniform with the value it last uploaded (see
     * `SameUniformValue`), or null while the program links. A caller that uploads the uniform some
     * other way forgets the value first (`ForgetUniformValue`).
     * @param {string} name - GLSL uniform name.
     * @returns {UniformSlot|null}
     */
    UniformSlot(name: string): UniformSlot | null;
    /**
     * Phase 4 (MF-07): forgets the value last uploaded through `UniformSlot` (the next upload is
     * sent whatever its value): for a uniform also written another way.
     * @param {string} name - GLSL uniform name.
     */
    ForgetUniformValue(name: string): void;
    /**
     * Active uniforms of the linked program: name (without "[0]") → { type, size }.
     * @returns {Map<string, {type: number, size: number}>}
     */
    GetActiveUniforms(): Map<string, {
        type: number;
        size: number;
    }>;
    activeUniforms: Map<any, any>;
    /**
     * Sets a numeric or boolean uniform with the setter its GLSL type needs: a vec3 takes the first
     * three numbers of a longer array, a vec4 given three gets alpha 1, an int or bool takes any number.
     * Samplers are bound by the renderer, not here.
     * @param {string} name - Uniform name.
     * @param {number|boolean|number[]|Float32Array} value - Value.
     * @returns {boolean} False when the program has no such active (non-sampler) uniform.
     */
    SetUniform(name: string, value: number | boolean | number[] | Float32Array): boolean;
    /** True when the uniform is an active sampler2D. */
    IsSampler2D(name: any): boolean;
    Dispose(): void;
}
/**
 * A uniform's location and the value last uploaded to it (null: unknown, upload).
 */
export type UniformSlot = {
    location: WebGLUniformLocation | null;
    value: Float32Array | number | null;
};
import { ShaderLink } from "./ShaderLink.js";
