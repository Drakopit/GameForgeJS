import { cosmosWGSL } from "./shader-wgsl.js";

export async function createWebGPU(canvas, { instrumented = false, captureFrames = false } = {}) {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("WebGPU indisponível. Abra o laboratório em WebGL 2.");
    const timestamp = instrumented && adapter.features.has("timestamp-query");
    const device = await adapter.requestDevice({ requiredFeatures: timestamp ? ["timestamp-query"] : [] });
    try {
        return await build(canvas, adapter, device, { instrumented, timestamp, captureFrames });
    } catch (error) {
        device.destroy();
        throw error;
    }
}

async function build(canvas, adapter, device, { instrumented, timestamp, captureFrames }) {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: cosmosWGSL });
    const diagnostics = await module.getCompilationInfo();
    const errors = diagnostics.messages.filter(message => message.type === "error");
    if (errors.length) throw new Error(errors.map(message => message.message).join("\n"));

    const pipeline = await device.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module, entryPoint: "vertexMain" },
        fragment: { module, entryPoint: "fragmentMain", targets: [{ format }] },
        primitive: { topology: "triangle-list" },
    });
    const target = instrumented ? device.createTexture({
        size: [canvas.width, canvas.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT,
    }) : null;
    const context = target ? null : canvas.getContext("webgpu");
    if (!target && !context) throw new Error("Falha ao abrir o canvas WebGPU.");
    context?.configure({
        device, format, alphaMode: "opaque",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (captureFrames ? GPUTextureUsage.COPY_SRC : 0),
    });
    const values = new Float32Array(6);
    const uniform = device.createBuffer({
        size: values.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniform } }],
    });

    const querySet = timestamp ? device.createQuerySet({ type: "timestamp", count: 2 }) : null;
    const resolved = timestamp ? device.createBuffer({
        size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    }) : null;
    const readback = timestamp ? device.createBuffer({
        size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    }) : null;
    function draw({ time, subject, inclination, activity }, begin = false, end = false, capture) {
        values.set([canvas.width, canvas.height, time, subject, inclination, activity]);
        device.queue.writeBuffer(uniform, 0, values);
        const texture = target ?? context.getCurrentTexture();
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
            colorAttachments: [{ view: texture.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
            timestampWrites: begin || end ? {
                querySet, beginningOfPassWriteIndex: begin ? 0 : undefined,
                endOfPassWriteIndex: end ? 1 : undefined,
            } : undefined,
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
        if (end) {
            encoder.resolveQuerySet(querySet, 0, 2, resolved, 0);
            encoder.copyBufferToBuffer(resolved, 0, readback, 0, 16);
        }
        if (capture) {
            encoder.copyTextureToBuffer({ texture }, capture, [canvas.width, canvas.height]);
        }
        device.queue.submit([encoder.finish()]);
    }

    return {
        name: "WebGPU",
        adapter: [adapter.info.vendor, adapter.info.architecture, adapter.info.description].filter(Boolean).join(" "),
        draw,
        canTime: timestamp,
        lost: device.lost,
        async time(states) {
            for (const [i, state] of states.entries()) draw(state, i === 0, i === states.length - 1);
            let timeout;
            try {
                await Promise.race([
                    readback.mapAsync(GPUMapMode.READ),
                    new Promise((_, reject) => {
                        timeout = setTimeout(() => reject(new Error("Tempo limite da consulta WebGPU.")), 5000);
                    }),
                ]);
            } finally {
                clearTimeout(timeout);
            }
            const ticks = new BigUint64Array(readback.getMappedRange());
            const elapsed = Number(ticks[1] - ticks[0]) / 1e6;
            readback.unmap();
            return elapsed > 0 ? elapsed : null;
        },
        async capture(state) {
            const width = canvas.width, height = canvas.height;
            const row = width * 4, bytesPerRow = Math.ceil(row / 256) * 256;
            const buffer = device.createBuffer({
                size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
            });
            try {
                draw(state, false, false, { buffer, bytesPerRow });
                await buffer.mapAsync(GPUMapMode.READ);
                const source = new Uint8Array(buffer.getMappedRange());
                const pixels = new Uint8Array(row * height);
                for (let y = 0; y < height; y++) {
                    pixels.set(source.subarray(y * bytesPerRow, y * bytesPerRow + row), y * row);
                }
                if (format === "bgra8unorm") {
                    for (let i = 0; i < pixels.length; i += 4) {
                        const blue = pixels[i];
                        pixels[i] = pixels[i + 2];
                        pixels[i + 2] = blue;
                    }
                }
                return pixels;
            } finally {
                buffer.destroy();
            }
        },
        dispose() {
            context?.unconfigure();
            device.destroy();
        },
    };
}
