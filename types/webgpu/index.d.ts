import type { PerspectiveCamera, Scene3D } from "../3d/index.js";

export class WebGPU3DRenderer {
    private constructor();
    static Create(canvas: HTMLCanvasElement, options?: { timestampQueries?: boolean }): Promise<WebGPU3DRenderer>;
    readonly canvas: HTMLCanvasElement;
    readonly lost: Promise<{ reason: string; message: string }>;
    readonly adapterInfo: { vendor: string; architecture: string; id: string; description: string; isFallbackAdapter: boolean };
    readonly drawCalls: number;
    Render(scene: Scene3D, camera?: PerspectiveCamera): void;
    Dispose(): void;
}
