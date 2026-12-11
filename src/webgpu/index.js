import { Mat4 } from "../core/Math/Mat4.js";

const shaderSource = `
struct Draw {
    mvp: mat4x4<f32>,
    color: vec4<f32>,
}
@group(0) @binding(0) var<uniform> draw: Draw;

@vertex fn vertexMain(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {
    let clip = draw.mvp * vec4<f32>(position, 1.0);
    // GameForge cameras use WebGL clip depth [-w, w]. WebGPU expects [0, w].
    return vec4<f32>(clip.xy, (clip.z + clip.w) * 0.5, clip.w);
}

@fragment fn fragmentMain() -> @location(0) vec4<f32> {
    return draw.color;
}
`;

/** Opt-in browser WebGPU pilot for opaque, untextured, unlit Scene3D meshes. */
export class WebGPU3DRenderer {
    static async Create(canvas, { timestampQueries = false } = {}) {
        const gpu = globalThis.navigator?.gpu;
        if (!gpu) throw new Error("WebGPU is unavailable in this browser or context.");
        const adapter = await gpu.requestAdapter();
        if (!adapter) throw new Error("WebGPU could not find a GPU adapter.");
        const requiredFeatures = timestampQueries && adapter.features.has("timestamp-query") ? ["timestamp-query"] : [];
        const device = await adapter.requestDevice({ requiredFeatures });
        try {
            const format = gpu.getPreferredCanvasFormat();
            const shader = device.createShaderModule({ code: shaderSource });
            const pipeline = await device.createRenderPipelineAsync({
                layout: "auto",
                vertex: {
                    module: shader, entryPoint: "vertexMain",
                    buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }],
                },
                fragment: { module: shader, entryPoint: "fragmentMain", targets: [{ format }] },
                primitive: { topology: "triangle-list", cullMode: "back" },
                depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
            });
            const context = canvas.getContext("webgpu");
            if (!context) throw new Error("Canvas could not create a WebGPU context.");
            context.configure({ device, format, alphaMode: "opaque" });
            const renderer = new WebGPU3DRenderer(canvas, context, device, pipeline);
            const { vendor, architecture, device: id, description, isFallbackAdapter } = adapter.info;
            renderer.adapterInfo = { vendor, architecture, id, description, isFallbackAdapter };
            return renderer;
        } catch (error) {
            device.destroy();
            throw error;
        }
    }

    constructor(canvas, context, device, pipeline) {
        this.canvas = canvas;
        this.context = context;
        this.device = device;
        this.pipeline = pipeline;
        this.lost = device.lost;
        this.drawCalls = 0;
        this.disposed = false;
        this.geometry = new Map();
        this.draws = new Map();
        this.viewProjection = Mat4.create();
        this.uniform = new Float32Array(20);
    }

    #upload(data, usage) {
        const buffer = this.device.createBuffer({
            size: Math.ceil(data.byteLength / 4) * 4,
            usage,
            mappedAtCreation: true,
        });
        new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        buffer.unmap();
        return buffer;
    }

    #meshBuffers(geometry) {
        let cached = this.geometry.get(geometry);
        if (cached?.version === geometry.version) return cached;
        cached?.positions.destroy();
        cached?.indices?.destroy();
        cached = {
            version: geometry.version,
            positions: this.#upload(geometry.positions, GPUBufferUsage.VERTEX),
            indices: geometry.indices?.length ? this.#upload(geometry.indices, GPUBufferUsage.INDEX) : null,
        };
        this.geometry.set(geometry, cached);
        return cached;
    }

    #drawBinding(mesh) {
        let binding = this.draws.get(mesh);
        if (!binding) {
            const buffer = this.device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            const group = this.device.createBindGroup({
                layout: this.pipeline.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: { buffer } }],
            });
            binding = { buffer, group };
            this.draws.set(mesh, binding);
        }
        return binding;
    }

    Render(scene, camera = scene?.camera, timestampWrites) {
        if (this.disposed) throw new Error("Cannot render with a disposed renderer.");
        if (!camera) throw new Error("WebGPU pilot requires a scene camera.");
        const objects = scene.objects.filter(mesh => mesh.visible !== false && mesh.streamed !== false && mesh.geometry?.vertexCount);
        for (const mesh of objects) {
            if (mesh.isInstancedMesh || mesh.material?.type !== "unlit" || mesh.material.albedoMap ||
                mesh.material.transparent || mesh.material.albedoColor[3] !== 1) {
                throw new Error(`WebGPU pilot does not support the material or mesh: ${mesh.name}.`);
            }
        }

        const { width, height } = this.canvas;
        if (!width || !height) return;
        if (!this.depth || width !== this.width || height !== this.height) {
            this.depth?.destroy();
            this.depth = this.device.createTexture({ size: [width, height], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT });
            this.width = width;
            this.height = height;
        }
        camera.UpdateProjection(width / height);
        camera.UpdateView();
        Mat4.multiply(this.viewProjection, camera.projectionMatrix, camera.viewMatrix);
        const [r, g, b, a] = scene.backgroundColor;
        const encoder = this.device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
            timestampWrites,
            colorAttachments: [{
                view: this.context.getCurrentTexture().createView(),
                clearValue: { r, g, b, a }, loadOp: "clear", storeOp: "store",
            }],
            depthStencilAttachment: {
                view: this.depth.createView(), depthClearValue: 1,
                depthLoadOp: "clear", depthStoreOp: "discard",
            },
        });
        pass.setPipeline(this.pipeline);
        this.drawCalls = 0;
        for (const mesh of objects) {
            const { geometry } = mesh;
            const buffers = this.#meshBuffers(geometry);
            const binding = this.#drawBinding(mesh);
            Mat4.multiply(this.uniform, this.viewProjection, mesh.transform.GetMatrix());
            this.uniform.set(mesh.material.albedoColor, 16);
            this.device.queue.writeBuffer(binding.buffer, 0, this.uniform);
            pass.setBindGroup(0, binding.group);
            pass.setVertexBuffer(0, buffers.positions);
            if (buffers.indices) {
                pass.setIndexBuffer(buffers.indices, geometry.indices instanceof Uint32Array ? "uint32" : "uint16");
                pass.drawIndexed(geometry.indices.length);
            } else {
                pass.draw(geometry.vertexCount);
            }
            this.drawCalls++;
        }
        pass.end();
        this.device.queue.submit([encoder.finish()]);
    }

    Dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.context.unconfigure();
        this.device.destroy();
        this.draws.clear();
        this.geometry.clear();
    }
}
