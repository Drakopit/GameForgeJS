import type { PerspectiveCamera, Scene3D } from "../3d/index.js";

export class WebGPU3DRenderer {
    private constructor();
    static Create(canvas: HTMLCanvasElement): Promise<WebGPU3DRenderer>;
    readonly canvas: HTMLCanvasElement;
    readonly lost: Promise<{ reason: string; message: string }>;
    readonly drawCalls: number;
    Render(scene: Scene3D, camera?: PerspectiveCamera): void;
    Dispose(): void;
}
