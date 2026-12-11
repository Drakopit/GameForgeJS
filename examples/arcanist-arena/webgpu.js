import { Mat4 } from "../../src/core/Math/Mat4.js";
import { RenderQueue3D } from "../../src/3d/Render3D/Renderer/RenderQueue3D.js";
import { arenaWGSL, shadowSize } from "./material.js";
import { skyColor } from "./stage.js";

const format = "rgba8unorm";
const depthFormat = "depth24plus";
const stream = (shaderLocation, size) => ({
    arrayStride: 4 * size, attributes: [{ shaderLocation, offset: 0, format: `float32x${size}` }],
});

function lightProjection(light, target) {
    const view = Mat4.lookAt(Mat4.create(), [0, 0, 0], light.direction, [0, 1, 0]);
    const [x, y, z] = target;
    const cx = view[0]*x + view[4]*y + view[8]*z;
    const cy = view[1]*x + view[5]*y + view[9]*z;
    const cz = view[2]*x + view[6]*y + view[10]*z;
    const distance = light.shadowDistance;
    const radius = distance * 0.72, texel = 2 * radius / shadowSize;
    const left = Math.floor((cx - radius) / texel) * texel;
    const bottom = Math.floor((cy - radius) / texel) * texel;
    const near = Math.floor((-cz - Math.hypot(...light.direction) * distance) / texel) * texel + 0.1;
    const projection = Mat4.orthographic(Mat4.create(), left, left + 2*radius, bottom, bottom + 2*radius,
        near, near - 0.1 + distance * 3);
    return Mat4.multiply(projection, projection, view);
}

/** Bytes per texel of the formats this adapter allocates (resource ledger estimate). */
const TEXEL_BYTES = { rgba8unorm: 4, bgra8unorm: 4, depth24plus: 4, depth32float: 4 };

/**
 * Counts and bytes of the device's buffers and textures (created, destroyed, live, current and
 * peak), by wrapping createBuffer / createTexture on this device only. Same shape as the
 * engine's WebGL ResourceLedger snapshot.
 */
function attachLedger(device) {
    const kind = () => ({ created: 0, deleted: 0, live: 0, bytes: 0, peakBytes: 0 });
    const ledger = { buffers: kind(), textures: kind(), renderbuffers: kind(), total: { bytes: 0, peakBytes: 0 }, uploadBytes: 0, lastFrameUploadBytes: 0 };
    const change = (counters, delta) => {
        counters.bytes += delta; counters.peakBytes = Math.max(counters.peakBytes, counters.bytes);
        ledger.total.bytes += delta; ledger.total.peakBytes = Math.max(ledger.total.peakBytes, ledger.total.bytes);
    };
    const track = (counters, resource, bytes) => {
        counters.created++; counters.live++; change(counters, bytes);
        const destroy = resource.destroy.bind(resource);
        let live = true;
        resource.destroy = () => {
            if (live) { live = false; counters.deleted++; counters.live--; change(counters, -bytes); }
            destroy();
        };
        return resource;
    };
    const createBuffer = device.createBuffer.bind(device), createTexture = device.createTexture.bind(device);
    device.createBuffer = descriptor => track(ledger.buffers, createBuffer(descriptor), descriptor.size);
    device.createTexture = descriptor => {
        const [width, height = 1, layers = 1] = Array.isArray(descriptor.size) ? descriptor.size
            : [descriptor.size.width, descriptor.size.height, descriptor.size.depthOrArrayLayers];
        const bytes = width * height * layers * (TEXEL_BYTES[descriptor.format] ?? 4) * (descriptor.sampleCount ?? 1);
        return track(ledger.textures, createTexture(descriptor), bytes);
    };
    const writeBuffer = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buffer, offset, data, dataOffset = 0, size) => {
        ledger.uploadBytes += size !== undefined ? size * (data.BYTES_PER_ELEMENT ?? 1) : data.byteLength - dataOffset * (data.BYTES_PER_ELEMENT ?? 1);
        return writeBuffer(buffer, offset, data, dataOffset, size);
    };
    return ledger;
}

// `passTimestamps` times the shadow and color passes separately with timestamp-query (when the
// adapter has it; read with passTimes). `ledger` counts the device's buffers and textures.
// `offscreen` draws into a texture of the canvas size instead of presenting to the canvas.
export async function createWebGPU(canvas, stage, { benchmark = false, capture = false, passTimestamps = false, ledger = false, offscreen = false } = {}) {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("WebGPU indisponível neste navegador. A cena também está disponível em WebGL 2.");
    const timestamps = (benchmark || passTimestamps) && adapter.features.has("timestamp-query");
    const device = await adapter.requestDevice({ requiredFeatures: timestamps ? ["timestamp-query"] : [] });
    const resources = ledger ? attachLedger(device) : null;
    try {
        return await build(device, adapter, canvas, stage, benchmark, timestamps, capture, passTimestamps && timestamps, resources, offscreen);
    } catch (error) {
        device.destroy();
        throw error;
    }
}

async function build(device, adapter, canvas, stage, benchmark, timestamps, capture, passTimestamps, resources, offscreen) {
    const size = [canvas.width, canvas.height];
    const attachment = GPUTextureUsage.RENDER_ATTACHMENT;
    const presented = !benchmark && !offscreen;
    const context = presented ? canvas.getContext("webgpu") : null;
    if (presented && !context) throw new Error("Não foi possível configurar o canvas WebGPU.");
    context?.configure({
        device, format, alphaMode: "opaque", usage: attachment | (capture ? GPUTextureUsage.COPY_SRC : 0),
    });
    const target = presented ? null : device.createTexture({ size, format, usage: attachment | (capture ? GPUTextureUsage.COPY_SRC : 0) });
    const shadowView = device.createTexture({
        size: [shadowSize, shadowSize], format: depthFormat, usage: attachment | GPUTextureUsage.TEXTURE_BINDING,
    }).createView();
    const depthView = device.createTexture({ size, format: depthFormat, usage: attachment }).createView();
    const module = device.createShaderModule({ code: arenaWGSL });
    const diagnostics = await module.getCompilationInfo();
    const errors = diagnostics.messages.filter(message => message.type === "error");
    if (errors.length) throw new Error(errors.map(message => message.message).join("\n"));

    const uniform = (visibility) => ({ binding: 0, visibility, buffer: { type: "uniform" } });
    const vertex = GPUShaderStage.VERTEX, fragment = GPUShaderStage.FRAGMENT;
    const frameLayout = device.createBindGroupLayout({ entries: [uniform(vertex | fragment)] });
    const drawLayout = device.createBindGroupLayout({ entries: [uniform(vertex | fragment)] });
    const textureLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: fragment, texture: { sampleType: "float" } },
        { binding: 1, visibility: fragment, sampler: { type: "filtering" } },
        { binding: 2, visibility: fragment, texture: { sampleType: "depth" } },
    ] });
    const depthStencil = { format: depthFormat, depthWriteEnabled: true, depthCompare: "less" };
    const primitive = { topology: "triangle-list", cullMode: "back" };
    const [shadowPipeline, colorPipeline] = await Promise.all([
        device.createRenderPipelineAsync({
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, drawLayout] }),
            vertex: { module, entryPoint: "depthVertex", buffers: [stream(0, 3)] },
            depthStencil, primitive,
        }),
        device.createRenderPipelineAsync({
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, drawLayout, textureLayout] }),
            vertex: { module, entryPoint: "colorVertex", buffers: [stream(0, 3), stream(1, 3), stream(2, 2)] },
            fragment: { module, entryPoint: "colorFragment", targets: [{ format }] },
            depthStencil, primitive,
        }),
    ]);

    const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    const mappedTexture = image => device.createTexture({
        size: image ? [image.width, image.height] : [1, 1], format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | attachment,
    });
    const white = mappedTexture(null);
    device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
    const textures = new Map();
    function textureGroup(image = null) {
        if (!textures.has(image)) {
            const texture = image ? mappedTexture(image) : white;
            if (image) device.queue.copyExternalImageToTexture({ source: image }, { texture }, [image.width, image.height]);
            textures.set(image, device.createBindGroup({ layout: textureLayout, entries: [
                { binding: 0, resource: texture.createView() }, { binding: 1, resource: sampler },
                { binding: 2, resource: shadowView },
            ] }));
        }
        return textures.get(image);
    }

    function buffer(bytes, usage) {
        return device.createBuffer({ size: Math.ceil(bytes / 4) * 4, usage });
    }
    function upload(values, usage) {
        const result = buffer(values.byteLength, usage | GPUBufferUsage.COPY_DST);
        const padded = new Uint8Array(result.size);
        padded.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
        device.queue.writeBuffer(result, 0, padded);
        return result;
    }
    function uniformStorage(values, layout) {
        const storage = buffer(values.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: storage } }] });
        return { storage, group };
    }

    const frameValues = new Float32Array(36), drawValues = new Float32Array(40);
    const frame = uniformStorage(frameValues, frameLayout);
    const drawState = new WeakMap(), geometries = new WeakMap();
    const vp = Mat4.create(), world = Mat4.create(), normal = Mat4.create();
    const { scene, camera, light } = stage;
    const queue = new RenderQueue3D();
    const shadowMembers = scene.GetRenderableObjects().filter(mesh => mesh.castShadow !== false);
    const boundGeometry = new WeakMap();

    function bindMesh(mesh) {
        const g = mesh.geometry;
        let gpuGeometry = geometries.get(g);
        if (!gpuGeometry) {
            const index = g.indices;
            gpuGeometry = {
                position: upload(g.positions, GPUBufferUsage.VERTEX),
                normal: upload(g.EnsureNormals().normals, GPUBufferUsage.VERTEX),
                uv: upload(g.EnsureUvs().uvs, GPUBufferUsage.VERTEX),
                index: index ? upload(index, GPUBufferUsage.INDEX) : null,
                format: index instanceof Uint32Array ? "uint32" : "uint16",
                count: index?.length ?? g.vertexCount,
                version: g.version,
            };
            geometries.set(g, gpuGeometry);
        } else if (gpuGeometry.version !== g.version) {
            device.queue.writeBuffer(gpuGeometry.position, 0, g.positions);
            device.queue.writeBuffer(gpuGeometry.normal, 0, g.normals);
            gpuGeometry.version = g.version;
        }
        let data = drawState.get(mesh);
        if (!data) {
            data = uniformStorage(drawValues, drawLayout);
            data.textures = textureGroup(mesh.material.arenaImage);
            drawState.set(mesh, data);
        }
        mesh.transform.GetMatrix(world);
        drawValues.set(world);
        Mat4.transpose(normal, Mat4.invert(normal, world));
        drawValues.set(normal, 16);
        drawValues.set(mesh.material.GetProperty("uTint"), 32);
        drawValues.set(mesh.material.GetProperty("uStyle"), 36);
        device.queue.writeBuffer(data.storage, 0, drawValues);
        boundGeometry.set(mesh, gpuGeometry);
    }

    function emit(pass, mesh, color) {
        const g = boundGeometry.get(mesh);
        const data = drawState.get(mesh);
        pass.setBindGroup(1, data.group);
        pass.setVertexBuffer(0, g.position);
        if (color) {
            pass.setBindGroup(2, data.textures);
            pass.setVertexBuffer(1, g.normal);
            pass.setVertexBuffer(2, g.uv);
        }
        if (g.index) {
            pass.setIndexBuffer(g.index, g.format);
            pass.drawIndexed(g.count);
        } else pass.draw(g.count);
    }

    const querySet = timestamps && benchmark ? device.createQuerySet({ type: "timestamp", count: 2 }) : null;
    // Per-pass timestamps: shadow begin / end, color begin / end of the last render.
    const passQueries = passTimestamps ? device.createQuerySet({ type: "timestamp", count: 4 }) : null;
    const passResolve = passQueries ? buffer(32, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC) : null;
    const passRead = passQueries ? buffer(32, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST) : null;
    let passPending = false;
    const emptyPass = () => ({ drawCalls: 0, triangles: 0, vertices: 0 });
    const passStats = { shadow: emptyPass(), color: emptyPass() };
    const count = (stats, mesh) => {
        const g = boundGeometry.get(mesh);
        stats.drawCalls++; stats.triangles += g.count / 3; stats.vertices += g.count;
    };
    const resolve = timestamps ? buffer(16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC) : null;
    const timeBuffer = timestamps ? buffer(16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST) : null;
    const renderables = scene.GetRenderableObjects();
    const visible = [];

    function render({ first = false, last = false, readback } = {}) {
        // Like the engine's ledger: uploadBytes counts this frame, lastFrameUploadBytes the one before.
        if (resources) { resources.lastFrameUploadBytes = resources.uploadBytes; resources.uploadBytes = 0; }
        camera.UpdateProjection(size[0] / size[1]);
        camera.UpdateView();
        frameValues.set(Mat4.multiply(vp, camera.projectionMatrix, camera.viewMatrix));
        frameValues.set(lightProjection(light, camera.target), 16);
        frameValues.set(camera.position, 32);
        device.queue.writeBuffer(frame.storage, 0, frameValues);

        const colorMembers = queue.Build(renderables, camera, visible);
        for (const mesh of shadowMembers) bindMesh(mesh);
        for (const mesh of colorMembers) {
            if (mesh.castShadow === false) bindMesh(mesh);
        }
        const encoder = device.createCommandEncoder();
        const shadowPass = encoder.beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: { view: shadowView, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 1 },
            timestampWrites: querySet && first ? { querySet, beginningOfPassWriteIndex: 0 }
                : passQueries && !passPending ? { querySet: passQueries, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } : undefined,
        });
        shadowPass.setPipeline(shadowPipeline);
        shadowPass.setBindGroup(0, frame.group);
        for (const key in passStats) Object.assign(passStats[key], emptyPass());
        for (const mesh of shadowMembers) { emit(shadowPass, mesh, false); count(passStats.shadow, mesh); }
        shadowPass.end();

        const texture = target ?? context.getCurrentTexture();
        const colorPass = encoder.beginRenderPass({
            colorAttachments: [{ view: texture.createView(), clearValue: skyColor, loadOp: "clear", storeOp: "store" }],
            depthStencilAttachment: { view: depthView, depthLoadOp: "clear", depthStoreOp: "discard", depthClearValue: 1 },
            timestampWrites: querySet && last ? { querySet, endOfPassWriteIndex: 1 }
                : passQueries && !passPending ? { querySet: passQueries, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } : undefined,
        });
        colorPass.setPipeline(colorPipeline);
        colorPass.setBindGroup(0, frame.group);
        for (const mesh of colorMembers) { emit(colorPass, mesh, true); count(passStats.color, mesh); }
        colorPass.end();
        if (querySet && last) {
            encoder.resolveQuerySet(querySet, 0, 2, resolve, 0);
            encoder.copyBufferToBuffer(resolve, 0, timeBuffer, 0, 16);
        }
        if (passQueries && !passPending) {
            encoder.resolveQuerySet(passQueries, 0, 4, passResolve, 0);
            encoder.copyBufferToBuffer(passResolve, 0, passRead, 0, 32);
            passPending = true;
        }
        if (readback) encoder.copyTextureToBuffer({ texture }, readback, size);
        device.queue.submit([encoder.finish()]);
        return colorMembers.length + shadowMembers.length;
    }

    return {
        label: "WebGPU", adapter: [adapter.info.vendor, adapter.info.architecture, adapter.info.description].filter(Boolean).join(" "),
        render, canTime: Boolean(querySet), lost: device.lost,
        /** Adapter strings (WebGPU exposes no driver version) and the features used. */
        info() {
            const info = adapter.info ?? {};
            return {
                vendor: info.vendor ?? "", architecture: info.architecture ?? "", device: info.device ?? "",
                description: info.description ?? "", isFallbackAdapter: info.isFallbackAdapter ?? null,
                timestampQuery: adapter.features.has("timestamp-query"), features: [...adapter.features].sort(),
            };
        },
        /** Draw calls, triangles and vertices of the shadow and color passes of the last render. */
        stats: () => structuredClone(passStats),
        ledger: () => resources ? structuredClone(resources) : null,
        /** GPU milliseconds of the shadow and color passes of the last timed render (null without timestamps). */
        async passTimes() {
            if (!passPending) return null;
            await passRead.mapAsync(GPUMapMode.READ);
            const [shadowStart, shadowEnd, colorStart, colorEnd] = new BigUint64Array(passRead.getMappedRange().slice(0));
            passRead.unmap();
            passPending = false;
            const ms = (start, end) => end >= start ? Number(end - start) / 1e6 : null;
            return { shadow: ms(shadowStart, shadowEnd), color: ms(colorStart, colorEnd) };
        },
        async measure(times, pose) {
            for (const [i, time] of times.entries()) {
                pose(time);
                render({ first: i === 0, last: i === times.length - 1 });
            }
            if (!timeBuffer) return null;
            await timeBuffer.mapAsync(GPUMapMode.READ);
            const [start, end] = new BigUint64Array(timeBuffer.getMappedRange());
            timeBuffer.unmap();
            return end > start ? Number(end - start) / 1e6 : null;
        },
        async pixels() {
            const row = size[0] * 4, bytesPerRow = Math.ceil(row / 256) * 256;
            const storage = buffer(bytesPerRow * size[1], GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
            try {
                render({ readback: { buffer: storage, bytesPerRow } });
                await storage.mapAsync(GPUMapMode.READ);
                const raw = new Uint8Array(storage.getMappedRange());
                const data = new Uint8Array(row * size[1]);
                for (let y = 0; y < size[1]; y++) data.set(raw.subarray(y * bytesPerRow, y * bytesPerRow + row), y * row);
                return data;
            } finally { storage.destroy(); }
        },
        dispose() {
            context?.unconfigure();
            device.destroy();
        },
    };
}
