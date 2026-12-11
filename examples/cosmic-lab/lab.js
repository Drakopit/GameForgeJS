import { PerspectiveCamera, Scene3D, ShaderMaterial, WebGL3DRenderer } from "../../src/3d/index.js";
import { cosmos } from "./shader.js";

const canvas=document.querySelector("canvas");
const subject=document.querySelector("#subject");
const incline=document.querySelector("#inclination");
const activity=document.querySelector("#activity");
const play=document.querySelector("#play");
const status=document.querySelector("#status");

function run() {
    const renderer=new WebGL3DRenderer(canvas,{antialias:false,pixelRatio:0.9});
    const scene=new Scene3D();
    scene.Add(new PerspectiveCamera());
    const shader=new ShaderMaterial({shader:{
        format:"gameforge.shader",version:1,name:"Cosmic lab",domain:"post",
        properties:[
            {name:"uSubject",type:"float",default:0},
            {name:"uInclination",type:"float",default:13},
            {name:"uActivity",type:"float",default:1},
        ],glsl:{fragment:cosmos},
    }});
    const issue=renderer.ShaderAssetError(shader.asset);
    if(issue)throw new Error(issue);
    renderer.SetPostProcess(shader);
    let paused=matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last=performance.now(), time=0, requested=false;
    function request() {
        if(requested)return;
        requested=true;
        requestAnimationFrame(frame);
    }
    function frame(now) {
        requested=false;
        if(!paused)time+=Math.min((now-last)/1000,0.05);
        last=now;
        shader.time=time;
        shader.SetProperty("uSubject",subject.selectedIndex);
        shader.SetProperty("uInclination",Number(incline.value));
        shader.SetProperty("uActivity",Number(activity.value));
        renderer.Render(scene);
        if(!paused)request();
    }
    function sync() {
        document.querySelector("#tilt").hidden=subject.selectedIndex!==0;
        document.querySelector("#plasma").hidden=subject.selectedIndex===0;
        play.textContent=paused?"Animar":"Pausar";
        play.setAttribute("aria-pressed",String(paused));
        request();
    }
    subject.onchange=sync;
    incline.oninput=request;
    activity.oninput=request;
    play.onclick=()=>{paused=!paused;last=performance.now();sync();};
    new ResizeObserver(request).observe(canvas);
    sync();
}
try { run(); } catch(error) { status.textContent=error.message; }
