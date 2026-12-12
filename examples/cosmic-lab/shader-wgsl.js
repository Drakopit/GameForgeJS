// Paired with shader.js. Keep phase, integration and tone mapping in sync.
export const cosmosWGSL = `
struct Parameters {
    resolution: vec2f,
    time: f32,
    subject: f32,
    inclination: f32,
    activity: f32,
}
@group(0) @binding(0) var<uniform> u: Parameters;

@vertex
fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let triangle = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(triangle[index], 0, 1);
}

fn hash(p: vec3f) -> f32 {
    var cell = fract(p*0.1031);
    cell += vec3f(dot(cell, cell.yzx + vec3f(33.33)));
    return fract((cell.x+cell.y)*cell.z);
}
fn noise(p: vec3f) -> f32 {
    var i = floor(p);
    var f = fract(p);
    f=f*f*(vec3f(3.0)-2.0*f);
    var a = mix(hash(i),hash(i+vec3f(1,0,0)),f.x);
    var b = mix(hash(i+vec3f(0,1,0)),hash(i+vec3f(1,1,0)),f.x);
    var c = mix(hash(i+vec3f(0,0,1)),hash(i+vec3f(1,0,1)),f.x);
    var d = mix(hash(i+vec3f(0,1,1)),hash(i+vec3f(1,1,1)),f.x);
    return mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
}
fn turbulence(p: vec3f) -> f32 {
    var samplePoint = p;
    var value = 0.0;
    var weight = 0.55;
    for (var i = 0; i < 4; i++) {
        value+=noise(samplePoint)*weight;
        samplePoint=samplePoint*2.07+vec3f(10.2,3.7,6.4);
        weight*=0.48;
    }
    return value;
}
fn stars(ray: vec3f) -> vec3f {
    var pos = ray*175.0;
    var cell = floor(pos);
    var delta = fract(pos)-vec3f(0.5);
    var seed = hash(cell);
    var points = step(0.979,seed)*exp(-dot(delta,delta)*52.0)*(0.4+seed*1.9);
    var dust = turbulence(ray*6.0+vec3f(2.6,2.2,1.2));
    var band = exp(-5.0*abs(dot(ray,normalize(vec3f(0.42,0.63,0.66)))));
    var cloud = vec3f(0.09,0.035,0.17)*pow(dust,3.0)*band;
    return vec3f(0.002,0.004,0.012)+cloud+points*mix(vec3f(0.60,0.74,1.0),vec3f(1.0,0.73,0.44),seed);
}
fn diskAt(p: vec3f, ray: vec3f) -> vec4f {
    var radius = length(p.xz);
    var cover = smoothstep(1.46,1.81,radius)*(1.0-smoothstep(4.05,5.15,radius));
    if (cover <= 0.001) { return vec4f(0); }
    var angle = atan2(p.z,p.x);
    var speed = u.time*0.88/pow(radius,0.75);
    var swirl = vec3f(cos(angle+speed),sin(angle+speed),radius);
    var eddy = turbulence(swirl*vec3f(7.8,7.8,11.0)+vec3f(0.0,u.time*0.08,0.0));
    var filaments = 0.52+0.48*sin(radius*24.0+eddy*7.0+angle*3.0);
    var heat = exp(-0.56*(radius-1.46));
    var front = dot(normalize(vec3f(-p.z,0.0,p.x)), -ray);
    var boost = pow(1.0+front*0.32,3.0);
    var amber = mix(vec3f(0.59,0.10,0.06),vec3f(1.55,0.54,0.12),heat);
    var hot = mix(amber,vec3f(2.5,1.57,0.91),pow(heat,2.3));
    var alpha = cover*(0.32+0.64*eddy);
    return vec4f(hot*(0.27+1.5*eddy+0.38*filaments)*boost,alpha);
}
fn blackHole(uv: vec2f) -> vec3f {
    var angle = radians(u.inclination);
    var origin = vec3f(0,sin(angle)*9.2,cos(angle)*9.2);
    var forward = normalize(-origin);
    var right = normalize(cross(forward,vec3f(0,1,0)));
    var up = cross(right,forward);
    var ray = normalize(forward+0.50*(right*uv.x+up*uv.y));
    var pos = origin;
    var light = vec3f(0);
    var transmittance = 1.0;
    var nearest = 9.2;
    var swallowed = false;
    for (var i = 0; i < 132; i++) {
        var r = length(pos);
        nearest=min(nearest,r);
        if(r<0.69){swallowed=true;break;}
        if (r > 15.0 && dot(pos, ray) > 0.0) { break; }
        var stepSize = clamp(r*0.11,0.038,0.61);
        var acceleration = -pos * (0.98/(r*r*r));
        ray=normalize(ray+stepSize*(acceleration-ray*dot(acceleration,ray)));
        var nextPosition = pos+ray*stepSize;
        if(pos.y*nextPosition.y<0.0){
            var at = mix(pos,nextPosition,pos.y/(pos.y-nextPosition.y));
            var disk = diskAt(at,ray);
            light+=transmittance*disk.rgb*disk.a;
            transmittance*=1.0-disk.a;
        }
        pos=nextPosition;
    }
    if (!swallowed) { light += transmittance * stars(ray); }
    else { light *= 0.98; }
    var halo = exp(-abs(nearest-1.09)*3.7)*0.10;
    return light+vec3f(1.0,0.46,0.18)*halo*transmittance;
}
fn stellar(uv: vec2f) -> vec3f {
    var t = u.time;
    var activity = u.activity;
    let radius = select(select(0.50, 0.73, u.subject < 2.5), 0.60, u.subject < 1.5);
    let hot = select(select(vec3f(0.53,1.2,3.3), vec3f(2.6,0.30,0.12), u.subject < 2.5), vec3f(2.8,0.96,0.24), u.subject < 1.5);
    let corona = select(select(vec3f(0.13,0.52,1.7), vec3f(1.35,0.13,0.16), u.subject < 2.5), vec3f(1.1,0.30,0.045), u.subject < 1.5);
    var r = length(uv)/radius;
    var theta = atan2(uv.y,uv.x);
    var sky = stars(normalize(vec3f(uv,1.0)));
    var glow = vec3f(0.0);
    if(r<1.0){
        var n = vec3f(uv/radius,sqrt(max(0.0,1.0-r*r)));
        var moving: vec3f;
        var spin = t*0.24;
        var c = cos(spin);
        var s = sin(spin);
        moving=vec3f(n.x*c-n.z*s,n.y,n.x*s+n.z*c);
        var cells = turbulence(moving*24.0+vec3f(0.0,t*0.095,0.0));
        var grain = pow(clamp(cells*1.16,0.0,1.0),1.55);
        var spot = smoothstep(0.64,0.81,noise(moving*7.3+vec3f(3.7,0.8,6.2)));
        var limb = 0.28+0.72*pow(n.z,0.48);
        glow=hot*(0.24+1.2*grain)*limb*(1.0-0.58*spot);
        glow+=corona*exp(-abs(r-0.994)*135.0)*0.50;
    }else{
        var height = r-1.0;
        var twisted = vec3f(cos(theta+height*1.6),sin(theta+height*1.6),height);
        var winds = turbulence(twisted*vec3f(13,13,8)+vec3f(t*0.045,0,-t*0.42));
        var filaments = pow(0.5+0.5*sin(theta*21.0+height*7.0+3.3*winds),4.0);
        var plume = pow(clamp(winds*1.18,0.0,1.0),2.1)*exp(-height*4.7);
        var archAngle = theta-0.22*sin(t*0.24);
        var arcs = pow(0.5+0.5*cos(archAngle*5.0),18.0);
        var archRadius = 0.12+0.12*sin(archAngle*13.0+t*0.5);
        var loops = arcs*exp(-46.0*abs(height-archRadius))*smoothstep(0.0,0.055,height);
        glow=corona*(plume*(0.44+filaments)*activity+loops*1.25*activity+exp(-height*21.0)*0.18);
        sky+=glow;
        return sky;
    }
    return glow;
}

@fragment
fn fragmentMain(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
    // WGSL fragment coordinates start at the upper left.
    let fragment = vec2f(pixel.x, u.resolution.y - pixel.y);
    let uv = (fragment * 2.0 - u.resolution) / u.resolution.y;
    var light: vec3f;
    if (u.subject < 0.5) {
        light = blackHole(uv);
    } else {
        light = stellar(uv);
    }
    light *= max(0.0, 1.0 - 0.11 * dot(uv, uv));
    return vec4f(pow(vec3f(1) - exp(-max(light, vec3f(0))), vec3f(0.88)), 1);
}
`;
