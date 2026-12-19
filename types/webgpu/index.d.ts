/** Opt-in browser WebGPU pilot for opaque, untextured, unlit Scene3D meshes. */
export class WebGPU3DRenderer {
    /** @param {number} width @param {number} height */
    static CreateOffscreen(width: number, height: number): Promise<WebGPU3DRenderer>;
    /**
     * Creates a renderer on a canvas (the constructor is internal: use this).
     * @param {HTMLCanvasElement|OffscreenCanvas} canvas
     * @param {{timestampQueries?: boolean}} [options] - `timestampQueries`: request the
     *   `timestamp-query` feature when the adapter has it.
     * @returns {Promise<WebGPU3DRenderer>}
     */
    static Create(canvas: HTMLCanvasElement | OffscreenCanvas, { timestampQueries }?: {
        timestampQueries?: boolean;
    }): Promise<WebGPU3DRenderer>;
    /** @private */
    private constructor();
    /** @readonly @type {HTMLCanvasElement} */
    readonly canvas: HTMLCanvasElement;
    /** @private */
    private context;
    /** @private */
    private device;
    /** @private */
    private pipeline;
    /** @readonly @type {Promise<{reason: string, message: string}>} Resolves when the device is lost. */
    readonly lost: Promise<{
        reason: string;
        message: string;
    }>;
    /** @readonly @type {{vendor: string, architecture: string, id: string, description: string, isFallbackAdapter: boolean}} Set by Create. */
    readonly adapterInfo: {
        vendor: string;
        architecture: string;
        id: string;
        description: string;
        isFallbackAdapter: boolean;
    };
    /** @readonly @type {number} Draw calls of the last Render. */
    readonly drawCalls: number;
    /** @private */
    private disposed;
    /** @private */
    private geometry;
    /** @private */
    private draws;
    /** @private */
    private viewProjection;
    /** @private */
    private uniform;
    /**
     * Draws the scene's meshes (opaque, untextured, unlit only; throws on anything else).
     * @param {Scene3D} scene
     * @param {PerspectiveCamera} [camera] - Default: `scene.camera`.
     * @param {any} [timestampWrites] - GPURenderPassTimestampWrites of the pass (with `timestampQueries`).
     */
    Render(scene: Scene3D, camera?: PerspectiveCamera, timestampWrites?: any): void;
    /** @private */
    private depth;
    /** @private */
    private width;
    /** @private */
    private height;
    Dispose(): void;
    #private;
}
import type { Scene3D } from "../3d/index.js";
import type { PerspectiveCamera } from "../3d/index.js";
