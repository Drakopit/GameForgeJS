const wgsl = `
struct Instance {
    model: mat4x4f,
    tint: vec4f,
}
struct Indirect {
    indexCount: u32,
    instanceCount: atomic<u32>,
    firstIndex: u32,
    baseVertex: i32,
    firstInstance: u32,
}
struct Settings {
    planes: array<vec4f, 6>,
    model: mat4x4f,
    camera: vec4f,
    options: vec4u,
}
@group(0) @binding(0) var<uniform> u: Settings;
@group(0) @binding(1) var<storage, read> source: array<Instance>;
@group(0) @binding(2) var<storage, read_write> high: array<Instance>;
@group(0) @binding(3) var<storage, read_write> medium: array<Instance>;
@group(0) @binding(4) var<storage, read_write> low: array<Instance>;
@group(0) @binding(5) var<storage, read_write> commands: array<Indirect>;

@compute @workgroup_size(64)
fn classify(@builtin(global_invocation_id) invocation: vec3u) {
    let i = invocation.x;
    if (i >= u.options.x) { return; }
    let value = source[i];
    let world = u.model * value.model;
    let center = world[3];
    // The studio uses sphere geometry and rotation/scale transforms without shear.
    let radius = max(length(world[0].xyz), max(length(world[1].xyz), length(world[2].xyz)));
    if (u.options.y != 0u) {
        for (var p = 0u; p < 6u; p++) {
            if (dot(u.planes[p], center) < -radius) { return; }
        }
    }
    let distance = length(center.xyz - u.camera.xyz);
    if (u.options.z != 0u && distance >= 24.0) {
        low[atomicAdd(&commands[2].instanceCount, 1u)] = value;
    } else if (u.options.z != 0u && distance >= 11.0) {
        medium[atomicAdd(&commands[1].instanceCount, 1u)] = value;
    } else {
        high[atomicAdd(&commands[0].instanceCount, 1u)] = value;
    }
}
`;

const commandBytes = 20;
const stride = 80;

/** Extract normalized inward planes from a GameForge camera's OpenGL clip matrix. */
function writePlanes(data, clip) {
    for (let i = 0; i < 6; i++) {
        const row = i >> 1;
        const sign = i % 2 ? -1 : 1;
        for (let c = 0; c < 4; c++) data[i * 4 + c] = clip[c * 4 + 3] + sign * clip[c * 4 + row];
        const k = i * 4;
        const length = Math.hypot(data[k], data[k + 1], data[k + 2]);
        if (length > 0) for (let c = 0; c < 4; c++) data[k + c] /= length;
    }
}

export function createGpuVisibility(device, lodIndices, capacity) {
    const pipeline = device.createComputePipeline({
        layout: "auto",
        compute: { module: device.createShaderModule({ code: wgsl }), entryPoint: "classify" },
    });
    const makeBuffer = (size, usage) => device.createBuffer({ size, usage });
    const sourceUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX;
    const commandsUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT |
        GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const template = new Uint32Array(15);
    for (let i = 0; i < 3; i++) template[i * 5] = lodIndices[i];
    let boundSource;
    const passes = Array.from({ length: 3 }, () => {
        const uniform = makeBuffer(192, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        const bins = Array.from({ length: 3 }, () => makeBuffer(capacity * stride, sourceUsage));
        const commands = makeBuffer(template.byteLength, commandsUsage);
        device.queue.writeBuffer(commands, 0, template);
        return { uniform, bins, commands };
    });
    const data = new Float32Array(48);
    const options = new Uint32Array(data.buffer, 176, 4);

    return {
        passes,
        encode(encoder, source, count, model, camera, matrices, mode, timestampWrites) {
            if (count > capacity) throw new RangeError("Visibility workload exceeds its instance capacity.");
            if (boundSource !== source) {
                boundSource = source;
                for (const pass of passes) {
                    pass.group = device.createBindGroup({
                        layout: pipeline.getBindGroupLayout(0),
                        entries: [pass.uniform, source, ...pass.bins, pass.commands]
                            .map((buffer, binding) => ({ binding, resource: { buffer } })),
                    });
                }
            }
            for (const [index, pass] of passes.entries()) {
                writePlanes(data, matrices[index]);
                data.set(model, 24);
                data.set(camera, 40);
                options.set([count, Number(mode !== "lod"), Number(mode !== "cull"), 0]);
                device.queue.writeBuffer(pass.uniform, 0, data);
                for (let bucket = 0; bucket < 3; bucket++) encoder.clearBuffer(pass.commands, bucket * commandBytes + 4, 4);
            }
            const compute = encoder.beginComputePass({ timestampWrites });
            compute.setPipeline(pipeline);
            for (const pass of passes) {
                compute.setBindGroup(0, pass.group);
                compute.dispatchWorkgroups(Math.ceil(count / 64));
            }
            compute.end();
        },
        async counts() {
            const bytes = template.byteLength;
            const readback = makeBuffer(bytes * passes.length, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
            try {
                const encoder = device.createCommandEncoder();
                for (const [i, pass] of passes.entries()) encoder.copyBufferToBuffer(pass.commands, 0, readback, i * bytes, bytes);
                device.queue.submit([encoder.finish()]);
                await readback.mapAsync(GPUMapMode.READ);
                const words = new Uint32Array(readback.getMappedRange());
                return passes.map((_, i) => [1, 6, 11].map(offset => words[i * 15 + offset]));
            } finally { readback.destroy(); }
        },
    };
}
