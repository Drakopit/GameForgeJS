import { glVertex, glFragment, wgsl } from "./shaders.js";

export const width = 1920;
export const height = 1080;

function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
}

export function createGL(canvas, { maps, levels }) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false });
    if (!gl) throw new Error("WebGL 2 indisponível.");
    const program = gl.createProgram();
    for (const [type,source] of [[gl.VERTEX_SHADER,glVertex],[gl.FRAGMENT_SHADER,glFragment]]) {
        const shader = compile(gl,type,source);
        gl.attachShader(program,shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.viewport(0,0,width,height);
    const settings = gl.getUniformLocation(program,"settings");
    for (const [i,name] of ["albedo","normal","arm","hdr"].entries()) {
        gl.activeTexture(gl.TEXTURE0+i);
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,i===3 ? gl.CLAMP_TO_EDGE : gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,i===3 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        if (i===3) {
            for (const [mip,level] of levels.entries()) {
                gl.texImage2D(gl.TEXTURE_2D,mip,gl.RGBA16F,level.width,level.height,0,gl.RGBA,gl.HALF_FLOAT,level.data);
            }
        } else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,maps[i]);
        gl.uniform1i(gl.getUniformLocation(program,name),i);
    }
    const uploadError = gl.getError();
    if (uploadError) throw new Error(`Erro de upload WebGL: ${uploadError}`);
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const query = ext && gl.createQuery();
    function draw(phase) {
        gl.uniform3f(settings,width,height,phase);
        gl.drawArrays(gl.TRIANGLES,0,3);
    }
    return {
        adapter: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "Não identificado",
        draw,
        async capture(phase) {
            draw(phase);
            const raw = new Uint8Array(width * height * 4);
            gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,raw);
            const pixels = new Uint8Array(raw.length);
            const stride = width * 4;
            for (let y = 0; y < height; y++) pixels.set(raw.subarray(y*stride,(y+1)*stride),(height-1-y)*stride);
            return pixels;
        },
        async batch(phases) {
            if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
            const start = performance.now();
            for (const phase of phases) draw(phase);
            const cpu = performance.now() - start;
            if (query) gl.endQuery(ext.TIME_ELAPSED_EXT);
            const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
            if (!fence) throw new Error("WebGL não criou a cerca de sincronização.");
            gl.flush();
            try {
                for (;;) {
                    const state = gl.clientWaitSync(fence,0,0);
                    if (state === gl.ALREADY_SIGNALED || state === gl.CONDITION_SATISFIED) break;
                    if (state === gl.WAIT_FAILED || performance.now() - start > 10000) {
                        throw new Error("A GPU não confirmou a conclusão do lote WebGL.");
                    }
                    await new Promise(resolve => setTimeout(resolve,0));
                }
            } finally { gl.deleteSync(fence); }
            const elapsed = performance.now() - start;
            if (query) {
                for (let i = 0; i < 15 && !gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE); i++) {
                    await new Promise(requestAnimationFrame);
                }
            }
            const gpu = query && !gl.getParameter(ext.GPU_DISJOINT_EXT) &&
                gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) ? gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6 : null;
            return { cpu,elapsed,gpu };
        },
    };
}

export async function createGPU(canvas, { maps, levels }) {
    if (!navigator.gpu) throw new Error("WebGPU indisponível neste contexto.");
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("Nenhum adaptador WebGPU encontrado.");
    const timestamp = adapter.features.has("timestamp-query");
    const device = await adapter.requestDevice({ requiredFeatures: timestamp ? ["timestamp-query"] : [] });
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("Não foi possível criar o canvas WebGPU.");
    const format = "rgba8unorm";
    context.configure({ device,format,alphaMode:"opaque",usage:GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const shader = device.createShaderModule({ code:wgsl });
    const pipeline = await device.createRenderPipelineAsync({
        layout:"auto",
        vertex:{module:shader,entryPoint:"vertexMain"},
        fragment:{module:shader,entryPoint:"fragmentMain",targets:[{format}]},
        primitive:{topology:"triangle-list"},
    });
    const textures = maps.map(bitmap => {
        const size = [bitmap.width,bitmap.height];
        const texture = device.createTexture({
            size, format:"rgba8unorm",
            usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        device.queue.copyExternalImageToTexture({source:bitmap},{texture},size);
        return texture;
    });
    const hdr = device.createTexture({
        size:[levels[0].width,levels[0].height],mipLevelCount:levels.length,format:"rgba16float",
        usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    for (const [mip,level] of levels.entries()) {
        device.queue.writeTexture({texture:hdr,mipLevel:mip},level.data,{bytesPerRow:level.width*8},[level.width,level.height]);
    }
    const uniform = device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    const parameters = new Float32Array([width,height,0,0]);
    const materialSampler = device.createSampler({addressModeU:"repeat",addressModeV:"repeat",minFilter:"linear",magFilter:"linear"});
    const hdrSampler = device.createSampler({addressModeU:"repeat",minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"});
    const resources = [{buffer:uniform}, ...textures.map(texture => texture.createView()),hdr.createView(),materialSampler,hdrSampler];
    const group = device.createBindGroup({
        layout:pipeline.getBindGroupLayout(0),
        entries:resources.map((resource,binding) => ({binding,resource})),
    });
    const querySet = timestamp ? device.createQuerySet({type:"timestamp",count:2}) : null;
    const resolve = timestamp ? device.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}) : null;
    const timer = timestamp ? device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}) : null;

    function draw(phase, { first = false, last = false, capture = null } = {}) {
        parameters[2] = phase;
        device.queue.writeBuffer(uniform,0,parameters);
        const encoder = device.createCommandEncoder();
        const target = context.getCurrentTexture();
        const stamp = querySet && (first || last) ? { querySet } : undefined;
        if (stamp && first) stamp.beginningOfPassWriteIndex = 0;
        if (stamp && last) stamp.endOfPassWriteIndex = 1;
        const pass = encoder.beginRenderPass({
            colorAttachments:[{view:target.createView(),loadOp:"clear",storeOp:"store"}],
            timestampWrites:stamp,
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0,group);
        pass.draw(3);
        pass.end();
        if (capture) encoder.copyTextureToBuffer({texture:target},{buffer:capture,bytesPerRow:width*4},[width,height]);
        if (querySet && last) {
            encoder.resolveQuerySet(querySet,0,2,resolve,0);
            encoder.copyBufferToBuffer(resolve,0,timer,0,16);
        }
        device.queue.submit([encoder.finish()]);
    }

    const info = adapter.info;
    return {
        adapter: { vendor:info.vendor, architecture:info.architecture, description:info.description, fallback:info.isFallbackAdapter },
        draw, device,
        async capture(phase) {
            const readback = device.createBuffer({size:width*height*4,usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
            try {
                draw(phase,{capture:readback});
                await readback.mapAsync(GPUMapMode.READ);
                return new Uint8Array(readback.getMappedRange()).slice();
            } finally { readback.destroy(); }
        },
        async batch(phases) {
            const start = performance.now();
            phases.forEach((phase,i) => draw(phase,{first:i===0,last:i===phases.length-1}));
            const cpu = performance.now()-start;
            await device.queue.onSubmittedWorkDone();
            const elapsed = performance.now()-start;
            let gpu = null;
            if (timer) {
                await timer.mapAsync(GPUMapMode.READ);
                const [begin,end] = new BigUint64Array(timer.getMappedRange());
                timer.unmap();
                if (end > begin) gpu = Number(end-begin)/1e6;
            }
            return {cpu,elapsed,gpu};
        },
    };
}
