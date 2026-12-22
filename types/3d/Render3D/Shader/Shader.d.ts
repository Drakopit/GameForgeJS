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
import { ShaderLink } from "./ShaderLink.js";
