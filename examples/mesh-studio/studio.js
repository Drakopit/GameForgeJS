import { loadAssets } from "../hdr-studio/assets.js";
import { DirectionalLight, InstancedMesh, Mesh, PerspectiveCamera, PrimitiveMesh, Scene3D, ShaderMaterial, Transform3D, WebGL3DRenderer } from "../../src/3d/index.js";
import { fragmentGL } from "./material.js";
import { createMeshGPU } from "./webgpu.js";

const size = [1920,1080];
const shadowSize = 2048;
const params = new URLSearchParams(location.search);
const mode = params.get("benchmark");
const variant = ["spheres","geometric","swarm"].includes(params.get("scene")) ? params.get("scene") : "spheres";
const gpuMode = variant === "swarm" && ["cull","lod","both"].includes(params.get("opt")) ? params.get("opt") : "off";
const output = document.querySelector("output");
const results = document.querySelector("pre");
const nextFrame = () => new Promise(requestAnimationFrame);
const shader = { format:"gameforge.shader",version:1,name:"HDR mesh studio",domain:"surface",
    properties:[
        ...["uALBEDO","uNORMAL","uARM","uHDR"].map(name=>({name,type:"texture",default:"white"})),
        {name:"uMaterialTint",type:"color",default:[1,1,1,1]},
    ], glsl:{fragment:fragmentGL},
};

function makeScene() {
    const scene = new Scene3D({backgroundColor:[0.085,0.11,0.14,1],planarReflection:{height:0}});
    scene.Add(new PerspectiveCamera({position:[3.65,2.87,6.7],target:[0,1.15,0],fov:44,near:0.1,far:85}));
    scene.Add(new DirectionalLight({direction:[0.9,-1.3,-0.55],castShadow:true,shadowMapSize:shadowSize,
        shadowBias:0.001,shadowDistance:14,shadowStrength:0.62}));
    const material = new ShaderMaterial({shader});
    const floorMaterial = new ShaderMaterial({shader,properties:{uMaterialTint:[0.27,0.34,0.43,0]}});
    floorMaterial.planarReflection=true;
    const sphere = PrimitiveMesh.Sphere(1,{widthSegments:128,heightSegments:96});
    const smallSphere = PrimitiveMesh.Sphere(1,{widthSegments:32,heightSegments:24});
    const cube = PrimitiveMesh.BeveledCube(0.075);
    const hero = scene.Add(new Mesh({geometry:variant==="geometric"?cube:sphere,material,transform:new Transform3D({
        position:[0,1.27,0],scale:variant==="geometric"?[1.86,1.86,1.86]:[1.23,1.23,1.23],
    })}));
    const count = variant==="swarm"?4096:12;
    const batch = scene.Add(new InstancedMesh({geometry:variant==="geometric"?cube:smallSphere,material,capacity:count}));
    for (let i=0;i<count;i++) {
        const angle=i*Math.PI/6;
        const radius=variant==="swarm"?0.24:0.29+0.06*Math.cos((i+1)*1.7);
        const position=variant==="swarm"
            ? [(i%64-31.5)*0.72,0.42+0.26*Math.sin(i*1.7),(Math.floor(i/64)-31.5)*0.72]
            : [2.45*Math.cos(angle),0.34+0.16*Math.sin(angle*3),2.45*Math.sin(angle)];
        batch.Add(new Transform3D({position,scale:[radius,radius,radius]}).GetMatrix(),
            i%2?[0.48,0.88,1.25,1]:[1.3,0.60,0.38,1]);
    }
    if (variant==="swarm") scene.camera.SetPosition(7,7.8,13.2);
    scene.Add(new Mesh({geometry:PrimitiveMesh.Plane(variant==="swarm"?70:32,variant==="swarm"?70:32),material:floorMaterial,castShadow:false}));
    const optimization = gpuMode==="off" ? null : { mesh:batch, mode:gpuMode, geometries:[smallSphere,
        PrimitiveMesh.Sphere(1,{widthSegments:16,heightSegments:12}),
        PrimitiveMesh.Sphere(1,{widthSegments:8,heightSegments:6}),
    ] };
    return {scene,materials:[material,floorMaterial],count,optimization,pose(t) {
        hero.transform.SetRotation(0,t*0.24,0);
        if (variant==="swarm") batch.transform.SetRotation(0,t*0.13,0);
    }};
}

async function materialMips(bitmap) {
    const levels=[bitmap];
    for (let edge=bitmap.width/2;edge>=1;edge/=2) {
        levels.push(await createImageBitmap(bitmap,{
            resizeWidth:edge,resizeHeight:edge,resizeQuality:"high",colorSpaceConversion:"none",premultiplyAlpha:"none",
        }));
    }
    return levels;
}

function makeGL(canvas, assets, {scene,materials}) {
    const renderer=new WebGL3DRenderer(canvas,{antialias:false,autoResize:false});
    const {gl}=renderer;
    // Maintain a 1080p drawing buffer regardless of CSS size.
    const Render=()=>{renderer.Render(scene); return renderer.drawCalls;};
    const texture = (hdr,source) => {
        const tex=gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
        for (const [mip,value] of source.entries()) {
            if (hdr) gl.texImage2D(gl.TEXTURE_2D,mip,gl.RGBA16F,value.width,value.height,0,gl.RGBA,gl.HALF_FLOAT,value.data);
            else gl.texImage2D(gl.TEXTURE_2D,mip,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,value);
        }
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,hdr?gl.CLAMP_TO_EDGE:gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        return tex;
    };
    const maps=[...assets.mapLevels.map(x=>texture(false,x)),texture(true,assets.levels)];
    for (const material of materials) for (const [i,key] of ["uALBEDO","uNORMAL","uARM","uHDR"].entries()) material.SetProperty(key,maps[i]);
    const issue=renderer.ShaderAssetError(materials[0].asset);
    if (issue) throw new Error(issue);
    const ext=gl.getExtension("EXT_disjoint_timer_query_webgl2"), query=ext&&gl.createQuery();
    const debug=gl.getExtension("WEBGL_debug_renderer_info");
    return { Render,adapter:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):"WebGL 2",
        async capture() {
            Render();
            const [w,h]=size;
            const raw=new Uint8Array(w*h*4), target=new Uint8Array(raw.length);
            gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,raw);
            for(let y=0;y<h;y++) target.set(raw.subarray(y*w*4,(y+1)*w*4),(h-y-1)*w*4);
            return target;
        },
        async time(_scene,phases,pose) {
            if(query) gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
            const start=performance.now();
            for(const phase of phases){pose(phase);Render();}
            const cpu=performance.now()-start;
            if(query) gl.endQuery(ext.TIME_ELAPSED_EXT);
            const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
            gl.flush();
            try {
                for(;;){
                    const state=gl.clientWaitSync(fence,0,0);
                    if(state===gl.ALREADY_SIGNALED||state===gl.CONDITION_SATISFIED) break;
                    if(state===gl.WAIT_FAILED||performance.now()-start>10000) throw new Error("Falha ao sincronizar WebGL.");
                    await new Promise(resolve=>setTimeout(resolve,0));
                }
            } finally {gl.deleteSync(fence);}
            const wall=performance.now()-start;
            let gpu=null;
            if(query){
                for(let i=0;i<20&&!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE);i++) await nextFrame();
                if(!gl.getParameter(ext.GPU_DISJOINT_EXT)&&gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)){
                    gpu=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
                }
            }
            return {cpu,wall,gpu};
        },
    };
}
function stats(samples){
    if(!samples.length)return null;
    const sorted=samples.toSorted((a,b)=>a-b);
    return Object.fromEntries([50,95,99].map(p=>[`p${p}`,Number(sorted[Math.ceil(sorted.length*p/100)-1].toFixed(3))]));
}

async function benchmark(renderer,subject){
    const {scene,pose,count}=subject;
    output.textContent="Medindo. Mantenha a página visível.";
    const frames=[], cpu=[], gpu=[], wall=[];
    let previous, draws;
    for(let i=0;i<225;i++){
        const t=await nextFrame();
        if(document.hidden)throw new Error("A aba deixou de estar visível. Repita a medição.");
        pose(i/60);
        const start=performance.now();
        draws=renderer.Render(scene);
        if(i>=45){frames.push(t-previous);cpu.push(performance.now()-start);}
        previous=t;
    }
    const batchSize=6;
    for(let batch=0;batch<24;batch++){
        await nextFrame();
        if(document.hidden)throw new Error("A aba deixou de estar visível. Repita a medição.");
        const run=await renderer.time(scene,Array.from({length:batchSize},(_,i)=>(batch*batchSize+i)/60),pose);
        if(batch<4)continue;
        if(run.gpu!==null)gpu.push(run.gpu/batchSize);
        wall.push(run.wall/batchSize);
    }
    pose(0); renderer.Render(scene);
    const bins = await renderer.counts?.();
    results.textContent=JSON.stringify({scene:variant,backend:mode,optimization:mode==="gpu"?gpuMode:"off",
        resolution:size,adapter:renderer.adapter,bins:bins?{shadow:bins[0],reflection:bins[1],main:bins[2]}:null,
        instances:count,draws,warmupFrames:45,frames:frames.length,batchSize,batchSamples:wall.length,
        frameIntervalMs:stats(frames),cpuSubmitMs:stats(cpu),gpuMs:stats(gpu),gpuSamples:gpu.length,completionMs:stats(wall)},null,2);
    results.dataset.state="complete";
    output.textContent="Medição concluída.";
}

async function start(){
    const measuring=mode==="gl"||mode==="gpu";
    if(measuring){
        document.querySelector(`#${mode==="gl"?"gpu":"gl"}-panel`).hidden=true;
        document.querySelector("main").classList.add("single");
    }
    for(const selector of ["gl","gpu","compare"]){
        const query=new URLSearchParams({scene:variant});
        if(selector!=="compare")query.set("benchmark",selector);
        if(gpuMode!=="off" && selector!=="gl")query.set("opt",gpuMode);
        document.querySelector(`#link-${selector}`).href=`?${query}`;
    }
    const controls=document.querySelector("#optimizations");
    controls.hidden=variant!=="swarm";
    for(const link of controls.querySelectorAll("a")){
        const query=new URLSearchParams({scene:"swarm"});
        if(link.dataset.opt!=="off")query.set("opt",link.dataset.opt);
        if(mode==="gpu")query.set("benchmark","gpu");
        link.href=`?${query}`;
        if(link.dataset.opt===gpuMode)link.setAttribute("aria-current","true");
    }
    const subject=makeScene();
    document.querySelector("#load").textContent=`${subject.count} instâncias em um lote · shadow map 2048² · resolução 1920 × 1080. WebGPU: ${gpuMode==="off"?"sem otimização":gpuMode==="both"?"culling + LOD":gpuMode==="cull"?"culling":"LOD"}.`;
    const assets=await loadAssets();
    assets.mapLevels=await Promise.all(assets.maps.map(materialMips));
    const gl=mode!=="gpu"?makeGL(document.querySelector("#gl"),assets,subject):null;
    let gpu;
    try {
        if(mode!=="gl")gpu=await createMeshGPU(document.querySelector("#gpu"),assets,shadowSize,subject.optimization);
    } catch(error){
        if(measuring)throw error;
        gl.Render(); output.textContent=`WebGPU: ${error.message}`; return;
    } finally {
        for(const mip of assets.mapLevels.flat())mip.close();
    }
    gpu?.device.addEventListener("uncapturederror", event=>{output.textContent=event.error.message;});
    if(measuring)return benchmark(gl??gpu,subject);
    const {scene,pose}=subject;
    const [a,b]=await Promise.all([gl.capture(),gpu.capture(scene)]);
    let sum=0, over=0;
    for(let i=0;i<a.length;i+=4){
        const delta=[0,1,2].map(c=>Math.abs(a[i+c]-b[i+c]));
        sum+=delta[0]+delta[1]+delta[2];
        if(Math.max(...delta)>3)over++;
    }
    const pixels=a.length/4;
    output.textContent=`Diferença média RGB: ${(sum/pixels/3).toFixed(3)}/255 · acima de 3 níveis: ${(over/pixels*100).toFixed(3)}%.`;
    const bins=await gpu.counts();
    if(bins) output.textContent+=` WebGPU no passe principal (alta/média/baixa): ${bins[2].join(" / ")}.`;
    gl.Render(); gpu.Render(scene);
    const button=document.querySelector("button");
    button.hidden=false;
    let tick=0;
    function animate(t){pose(t/1000);gl.Render();gpu.Render(scene);tick=requestAnimationFrame(animate);}
    button.onclick=()=>{if(tick){cancelAnimationFrame(tick);tick=0;button.textContent="Animar";}else{tick=requestAnimationFrame(animate);button.textContent="Pausar";}};
}
start().catch(error=>{output.textContent=error.message;results.dataset.state="error";});
