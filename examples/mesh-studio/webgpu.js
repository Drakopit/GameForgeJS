import { createGpuVisibility } from "./visibility.js";
import { Mat4 } from "../../src/core/Math/Mat4.js";
import { meshWGSL } from "./material.js";

const layouts = [
    {arrayStride:48,attributes:[
        { shaderLocation:0,offset:0,format:"float32x3" },
        { shaderLocation:1,offset:12,format:"float32x3" },
        { shaderLocation:2,offset:24,format:"float32x2" },
        { shaderLocation:3,offset:32,format:"float32x4" },
    ]},
    {arrayStride:80,stepMode:"instance",attributes:
        Array.from({length:5},(_,i) => ({shaderLocation:4+i,offset:16*i,format:"float32x4"}))},
];

function lightProjection(out, light, camera) {
    const { direction, shadowDistance:distance, shadowMapSize:size } = light;
    const view = Mat4.lookAt(Mat4.create(),[0,0,0],direction,Math.abs(direction[1])>0.92?[0,0,1]:[0,1,0]);
    const [x,y,z] = camera.target;
    const cx = view[0]*x+view[4]*y+view[8]*z;
    const cy = view[1]*x+view[5]*y+view[9]*z;
    const cz = view[2]*x+view[6]*y+view[10]*z;
    const radius = distance*0.72, full = radius*2, texel = full/size;
    const left = Math.floor((cx-radius)/texel)*texel;
    const bottom = Math.floor((cy-radius)/texel)*texel;
    const near = Math.floor((-cz-Math.hypot(...direction)*distance)/texel)*texel+0.1;
    const far = near-0.1+distance*3;
    return Mat4.multiply(out,Mat4.orthographic(Mat4.create(),left,left+full,bottom,bottom+full,near,far),view);
}

export async function createMeshGPU(canvas, assets, shadowSize, optimization) {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error("WebGPU indisponível.");
    const timestamp = adapter.features.has("timestamp-query");
    const device = await adapter.requestDevice({requiredFeatures:timestamp?["timestamp-query"]:[]});
    try {
        const context = canvas.getContext("webgpu");
        const format = "rgba8unorm";
        context.configure({device,format,alphaMode:"opaque",usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
        return await build(device,context,format,canvas,assets,shadowSize,adapter,timestamp,optimization);
    } catch (error) {
        device.destroy();
        throw error;
    }
}

async function build(device,context,format,canvas,assets,shadowSize,adapter,timestamp,optimization) {
    const module = device.createShaderModule({code:meshWGSL});
    const uniform = visibility => ({binding:0,visibility,buffer:{type:"uniform"}});
    const frameLayout = device.createBindGroupLayout({entries:[uniform(GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT)]});
    const drawLayout = device.createBindGroupLayout({entries:[uniform(GPUShaderStage.VERTEX)]});
    const fragment = GPUShaderStage.FRAGMENT;
    const surfaceLayout = device.createBindGroupLayout({entries:[
        ...[0,1,2,3].map(binding => ({binding,visibility:fragment,texture:{sampleType:"float"}})),
        ...[4,5].map(binding => ({binding,visibility:fragment,sampler:{type:"filtering"}})),
        {binding:6,visibility:fragment,texture:{sampleType:"depth"}},
        {binding:7,visibility:fragment,texture:{sampleType:"float"}},
    ]});
    const depthStencil = {format:"depth24plus",depthWriteEnabled:true,depthCompare:"less"};
    const primitive = {topology:"triangle-list",cullMode:"back",frontFace:"ccw"};
    const [main,shadow,reflection] = await Promise.all([
        device.createRenderPipelineAsync({
            layout:device.createPipelineLayout({bindGroupLayouts:[frameLayout,drawLayout,surfaceLayout]}),
            vertex:{module,entryPoint:"mainVertex",buffers:layouts},
            fragment:{module,entryPoint:"mainFragment",targets:[{format}]},primitive,depthStencil,
        }),
        device.createRenderPipelineAsync({
            layout:device.createPipelineLayout({bindGroupLayouts:[frameLayout,drawLayout]}),
            vertex:{module,entryPoint:"shadowVertex",buffers:layouts},primitive,depthStencil,
        }),
        device.createRenderPipelineAsync({
            layout:device.createPipelineLayout({bindGroupLayouts:[frameLayout,drawLayout,surfaceLayout]}),
            vertex:{module,entryPoint:"mainVertex",buffers:layouts},
            fragment:{module,entryPoint:"mainFragment",targets:[{format}]},
            primitive:{...primitive,frontFace:"cw"},depthStencil,
        }),
    ]);
    const depth = (width,height,usage) => device.createTexture({size:[width,height],format:"depth24plus",usage});
    const shadowDepth = depth(shadowSize,shadowSize,GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING);
    const depthView = depth(canvas.width,canvas.height,GPUTextureUsage.RENDER_ATTACHMENT).createView();
    const textures = assets.mapLevels.map(levels => {
        const bitmap = levels[0];
        const texture = device.createTexture({
            size:[bitmap.width,bitmap.height],mipLevelCount:levels.length,format:"rgba8unorm",
            usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT,
        });
        for (const [mip,source] of levels.entries()) {
            device.queue.copyExternalImageToTexture({source},{texture,mipLevel:mip},[source.width,source.height]);
        }
        return texture;
    });
    const { levels } = assets;
    const hdr = device.createTexture({
        size:[levels[0].width,levels[0].height],mipLevelCount:levels.length,format:"rgba16float",
        usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,
    });
    for (const [mip,level] of levels.entries()) {
        device.queue.writeTexture({texture:hdr,mipLevel:mip},level.data,{bytesPerRow:level.width*8},[level.width,level.height]);
    }
    const reflectionSize=[canvas.width>>1,canvas.height>>1];
    const reflectionTexture=device.createTexture({size:reflectionSize,format,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});
    const reflectionDepth=depth(...reflectionSize,GPUTextureUsage.RENDER_ATTACHMENT).createView();
    const blank=device.createTexture({size:[1,1],format,usage:GPUTextureUsage.TEXTURE_BINDING});
    const surface = view => device.createBindGroup({layout:surfaceLayout,entries:[
        ...textures.map((texture,binding) => ({binding,resource:texture.createView()})),
        {binding:3,resource:hdr.createView()},
        {binding:4,resource:device.createSampler({addressModeU:"repeat",addressModeV:"repeat",minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"})},
        {binding:5,resource:device.createSampler({addressModeU:"repeat",minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"})},
        {binding:6,resource:shadowDepth.createView()},
        {binding:7,resource:view},
    ]});
    const reflectionView=reflectionTexture.createView();
    const litSurface=surface(reflectionView);
    const reflectionSurface=surface(blank.createView());
    function buffer(size,usage) {
        return device.createBuffer({size:Math.ceil(size/4)*4,usage:usage|GPUBufferUsage.COPY_DST});
    }
    function upload(data,usage) {
        const target = buffer(data.byteLength,usage);
        const padded = new Uint8Array(Math.ceil(data.byteLength/4)*4);
        padded.set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
        device.queue.writeBuffer(target,0,padded);
        return target;
    }
    const frameData = new Float32Array(60), drawData = new Float32Array(20);
    const vp = Mat4.create(), lp = Mat4.create();
    const frameBuffer = buffer(frameData.byteLength,GPUBufferUsage.UNIFORM);
    const makeFrameGroup=target=>device.createBindGroup({layout:frameLayout,entries:[{binding:0,resource:{buffer:target}}]});
    const frameGroup=makeFrameGroup(frameBuffer);
    const reflectionBuffer=buffer(frameData.byteLength,GPUBufferUsage.UNIFORM);
    const reflectionGroup=makeFrameGroup(reflectionBuffer);
    const mirror=Mat4.create(), reflectedVP=Mat4.create();
    mirror[5]=-1;
    const identity = new Float32Array(20);
    identity.set(Mat4.create()); identity.set([1,1,1,1],16);
    const single = upload(identity,GPUBufferUsage.VERTEX);
    const geometryCache = new WeakMap(), meshCache = new WeakMap();
    const querySet = timestamp ? device.createQuerySet({type:"timestamp",count:2}) : null;
    const resolve = timestamp ? device.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}) : null;
    const timer = timestamp ? device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}) : null;

    let visibility;

    function geometry(g) {
        const old = geometryCache.get(g);
        if (old?.version === g.version) return old;
        old?.vertex.destroy();
        old?.index?.destroy();
        g.EnsureNormals(); g.EnsureUvs(); g.EnsureTangents();
        const data = new Float32Array(g.vertexCount*12);
        for (let i=0;i<g.vertexCount;i++) {
            data.set(g.positions.subarray(i*3,i*3+3),i*12);
            data.set(g.normals.subarray(i*3,i*3+3),i*12+3);
            data.set(g.uvs.subarray(i*2,i*2+2),i*12+6);
            data.set(g.tangents.subarray(i*4,i*4+4),i*12+8);
        }
        const value = {version:g.version,vertex:upload(data,GPUBufferUsage.VERTEX),
            index:g.indices?.length?upload(g.indices,GPUBufferUsage.INDEX):null};
        geometryCache.set(g,value);
        return value;
    }

    function instanceData(mesh, previous) {
        if (!mesh.isInstancedMesh) return single;
        if (previous.version === mesh.version) return previous.instances;
        const data = new Float32Array(mesh.count*20);
        for (let i=0;i<mesh.count;i++) {
            data.set(mesh.matrices.subarray(i*16,i*16+16),i*20);
            data.set(mesh.colors.subarray(i*4,i*4+4),i*20+16);
        }
        if (!previous.instances || previous.instances.size<data.byteLength) {
            previous.instances?.destroy();
            previous.instances = buffer(data.byteLength,GPUBufferUsage.VERTEX | (optimization ? GPUBufferUsage.STORAGE : 0));
        }
        device.queue.writeBuffer(previous.instances,0,data);
        previous.version = mesh.version;
        return previous.instances;
    }

    function prepare(mesh) {
        let data = meshCache.get(mesh);
        if (!data) {
            const target = buffer(drawData.byteLength,GPUBufferUsage.UNIFORM);
            const group = device.createBindGroup({layout:drawLayout,entries:[{binding:0,resource:{buffer:target}}]});
            data = {target,group};
            meshCache.set(mesh,data);
        }
        const matrix = mesh.transform.GetMatrix();
        drawData.set(matrix);
        drawData.set(mesh.material.GetProperty("uMaterialTint"),16);
        device.queue.writeBuffer(data.target,0,drawData);
        return {mesh,data,geometry:geometry(mesh.geometry),instances:instanceData(mesh,data)};
    }

    function emit(pass,item,passIndex) {
        if (visibility && item.mesh === optimization.mesh) {
            const branch = visibility.passes[passIndex];
            pass.setBindGroup(1,item.data.group);
            const lods = optimization.mode === "cull" ? 1 : 3;
            for (let lod = 0; lod < lods; lod++) {
                const g = optimization.geometries[lod];
                const buffers = geometry(g);
                pass.setVertexBuffer(0,buffers.vertex);
                pass.setVertexBuffer(1,branch.bins[lod]);
                pass.setIndexBuffer(buffers.index,g.indices instanceof Uint32Array?"uint32":"uint16");
                pass.drawIndexedIndirect(branch.commands,lod*20);
            }
            return;
        }
        const {mesh,data,geometry:buffers,instances} = item;
        pass.setBindGroup(1,data.group);
        pass.setVertexBuffer(0,buffers.vertex);
        pass.setVertexBuffer(1,instances);
        if (buffers.index) {
            pass.setIndexBuffer(buffers.index,mesh.geometry.indices instanceof Uint32Array?"uint32":"uint16");
            pass.drawIndexed(mesh.geometry.indices.length,mesh.count??1);
        } else pass.draw(mesh.geometry.vertexCount,mesh.count??1);
    }

    function Render(scene,{begin=false,end=false,readback}={}) {
        const {camera} = scene, light = scene.lights.find(x => x.type==="directional"&&x.castShadow);
        camera.UpdateProjection(canvas.width/canvas.height);
        camera.UpdateView();
        Mat4.multiply(vp,camera.projectionMatrix,camera.viewMatrix);
        frameData.set(vp); frameData.set(lightProjection(lp,light,camera),16);
        frameData.set(camera.position,32); frameData.set(light.direction,36);
        frameData[39]=light.shadowBias; frameData[40]=shadowSize; frameData[41]=light.shadowStrength;
        Mat4.multiply(reflectedVP,vp,mirror);
        frameData.set(reflectedVP,44);
        frameData[42]=0;
        device.queue.writeBuffer(frameBuffer,0,frameData);
        frameData.set(reflectedVP);
        frameData[33]=-camera.position[1];
        frameData[42]=1;
        device.queue.writeBuffer(reflectionBuffer,0,frameData);
        const items = scene.objects.filter(m => m.visible!==false&&m.streamed!==false&&m.geometry&&(m.count??1)>0).map(prepare);
        const encoder = device.createCommandEncoder();
        const optimizedItem = optimization && items.find(item=>item.mesh===optimization.mesh);
        if (optimizedItem) {
            visibility ??= createGpuVisibility(device, optimization.geometries.map(g=>g.indices.length), optimizedItem.mesh.count);
            visibility.encode(encoder,optimizedItem.instances,optimizedItem.mesh.count,
                optimizedItem.mesh.transform.GetMatrix(),camera.position,[lp,reflectedVP,vp],optimization.mode,
                querySet&&begin?{querySet,beginningOfPassWriteIndex:0}:undefined);
        }
        const first = encoder.beginRenderPass({
            colorAttachments:[],
            depthStencilAttachment:{view:shadowDepth.createView(),depthLoadOp:"clear",depthClearValue:1,depthStoreOp:"store"},
            timestampWrites:querySet&&begin&&!optimizedItem?{querySet,beginningOfPassWriteIndex:0}:undefined,
        });
        first.setPipeline(shadow); first.setBindGroup(0,frameGroup);
        for (const item of items) if (item.mesh.castShadow!==false) emit(first,item,0);
        first.end();
        const mirrored=encoder.beginRenderPass({
            colorAttachments:[{view:reflectionView,loadOp:"clear",clearValue:scene.backgroundColor,storeOp:"store"}],
            depthStencilAttachment:{view:reflectionDepth,depthLoadOp:"clear",depthClearValue:1,depthStoreOp:"discard"},
        });
        mirrored.setPipeline(reflection); mirrored.setBindGroup(0,reflectionGroup); mirrored.setBindGroup(2,reflectionSurface);
        const reflectable=items.filter(item=>!item.mesh.material.planarReflection&&item.mesh.reflect!==false);
        for(const item of reflectable)emit(mirrored,item,1);
        mirrored.end();
        const texture = context.getCurrentTexture();
        const second = encoder.beginRenderPass({
            colorAttachments:[{view:texture.createView(),loadOp:"clear",clearValue:scene.backgroundColor,storeOp:"store"}],
            depthStencilAttachment:{view:depthView,depthLoadOp:"clear",depthClearValue:1,depthStoreOp:"discard"},
            timestampWrites:querySet&&end?{querySet,endOfPassWriteIndex:1}:undefined,
        });
        second.setPipeline(main); second.setBindGroup(0,frameGroup); second.setBindGroup(2,litSurface);
        for (const item of items) emit(second,item,2);
        second.end();
        if (readback) encoder.copyTextureToBuffer({texture},{buffer:readback,bytesPerRow:canvas.width*4},[canvas.width,canvas.height]);
        if (querySet&&end) {
            encoder.resolveQuerySet(querySet,0,2,resolve,0);
            encoder.copyBufferToBuffer(resolve,0,timer,0,16);
        }
        device.queue.submit([encoder.finish()]);
        const extraDraws = optimizedItem && optimization.mode !== "cull" ? 6 : 0;
        return items.length + reflectable.length + items.filter(x=>x.mesh.castShadow!==false).length + extraDraws;
    }
    return {Render,device,counts:()=>visibility?.counts(),adapter:adapter.info.description||[adapter.info.vendor,adapter.info.architecture].join(" "),
        async time(scene,phases,pose) {
            const start=performance.now();
            phases.forEach((phase,i)=>{pose(phase); Render(scene,{begin:i===0,end:i===phases.length-1});});
            const cpu=performance.now()-start;
            await device.queue.onSubmittedWorkDone();
            const wall=performance.now()-start;
            if (!timer) return {wall,cpu,gpu:null};
            await timer.mapAsync(GPUMapMode.READ);
            const [a,b]=new BigUint64Array(timer.getMappedRange());
            timer.unmap();
            return {wall,cpu,gpu:b>a?Number(b-a)/1e6:null};
        },
        async capture(scene) {
            const target=device.createBuffer({size:canvas.width*canvas.height*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
            try {
                Render(scene,{readback:target}); await target.mapAsync(GPUMapMode.READ);
                return new Uint8Array(target.getMappedRange()).slice();
            } finally {target.destroy();}
        },
    };
}
