const surface = `
    V3 normal = normalize(tbn * (NORMAL(uv).rgb*2.0 - V3(1.0,1.0,1.0)));
    V3 maps = ARM(uv).rgb;
    V3 base = pow(ALBEDO(uv).rgb,V3(2.2,2.2,2.2)) * tint.rgb;
    F roughness = mix(0.44,clamp(maps.g,0.15,1.0),tint.a);
    F metal = mix(0.18,maps.b,tint.a);
    V3 reflected = reflect(-view,normal);
    F facing = max(dot(view,normal),0.0);
    V3 f0 = mix(V3(0.04,0.04,0.04),base,metal);
    V3 fresnel = f0 + (V3(1.0,1.0,1.0)-f0)*pow(1.0-facing,5.0);
    V3 diffuse = env(normal,5.0)*base*(1.0-metal)*maps.r;
    V3 direct = base*(1.0-metal)*max(dot(normal,lamp),0.0)*
        V3(1.0,0.78,0.57)*shadow*0.42;
    V3 radiance = (diffuse*0.42 + direct + env(reflected,roughness*7.0)*fresnel) * 1.8;
    V3 filmic = (radiance*(2.51*radiance+V3(0.03,0.03,0.03))) /
        (radiance*(2.43*radiance+V3(0.59,0.59,0.59))+V3(0.14,0.14,0.14));
    return pow(clamp(filmic,V3(0.0,0.0,0.0),V3(1.0,1.0,1.0)),
        V3(0.454545,0.454545,0.454545));
`;

function body(gpu) {
    const types = gpu ? { F:"f32", V3:"vec3f" } : { F:"float", V3:"vec3" };
    let code = surface;
    if (gpu) code = code.replace(/\b(F|V3) (\w+) =/g,"var $2: $1 =");
    code = code.replace(/\b(F|V3)\b/g,t => types[t]);
    for (const map of ["NORMAL","ARM","ALBEDO"]) {
        code = code.replace(`${map}(uv)`,gpu
            ? `textureSample(${map.toLowerCase()}, materialSampler, uv)`
            : `texture(u${map}, uv)`);
    }
    return code;
}

export const fragmentGL = `#version 300 es
precision highp float;
#include <gf_surface>
in vec4 vInstanceColor;
uniform sampler2D uALBEDO, uNORMAL, uARM, uHDR;
uniform vec4 uMaterialTint;
uniform bool uHasPlanarReflection;
uniform sampler2D uPlanarMap;
uniform mat4 uPlanarMatrix;
vec3 env(vec3 direction, float mip) {
    vec2 uv = vec2(atan(direction.z,direction.x)*0.159154943+0.5,
        acos(clamp(direction.y,-1.0,1.0))*0.318309886);
    return textureLod(uHDR,uv,mip).rgb;
}
vec3 shade(mat3 tbn, vec2 uv, vec4 tint, vec3 view, vec3 lamp, float shadow) {
    ${body(false)}
}
void main() {
    gfClipReflection();
    vec3 color = shade(vTbn,vUv,vInstanceColor*uMaterialTint,gfViewDirection(),
        normalize(-uDirectionalDirection),readShadow(vShadowCoord));
    if (uHasPlanarReflection) {
        vec4 projected = uPlanarMatrix * vec4(vWorldPosition,1.0);
        vec2 uv = projected.xy / projected.w * 0.5 + 0.5;
        color = mix(color,texture(uPlanarMap,uv).rgb,0.24);
    }
    outColor = vec4(color,1.0);
}
`;

export const meshWGSL = `
struct Frame {
    viewProjection: mat4x4f,
    lightProjection: mat4x4f,
    camera: vec4f,
    light: vec4f,
    shadowSize: vec4f,
    reflection: mat4x4f,
}
struct Draw {
    model: mat4x4f,
    tint: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> draw: Draw;
@group(2) @binding(0) var albedo: texture_2d<f32>;
@group(2) @binding(1) var normal: texture_2d<f32>;
@group(2) @binding(2) var arm: texture_2d<f32>;
@group(2) @binding(3) var hdr: texture_2d<f32>;
@group(2) @binding(4) var materialSampler: sampler;
@group(2) @binding(5) var envSampler: sampler;
@group(2) @binding(6) var shadowMap: texture_depth_2d;
@group(2) @binding(7) var planarMap: texture_2d<f32>;

struct VertexInput {
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) tangent: vec4f,
    @location(4) m0: vec4f,
    @location(5) m1: vec4f,
    @location(6) m2: vec4f,
    @location(7) m3: vec4f,
    @location(8) tint: vec4f,
}
struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) tangent: vec3f,
    @location(3) bitangent: vec3f,
    @location(4) uv: vec2f,
    @location(5) tint: vec4f,
    @location(6) shadow: vec4f,
}
fn clipDepth(clip: vec4f) -> vec4f {
    return vec4f(clip.xy,(clip.z+clip.w)*0.5,clip.w);
}
@vertex fn shadowVertex(input: VertexInput) -> @builtin(position) vec4f {
    let world = draw.model * mat4x4f(input.m0,input.m1,input.m2,input.m3) * vec4f(input.position,1.0);
    return clipDepth(frame.lightProjection*world);
}
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    let model = draw.model*mat4x4f(input.m0,input.m1,input.m2,input.m3);
    let world = model*vec4f(input.position,1.0);
    let m = mat3x3f(model[0].xyz,model[1].xyz,model[2].xyz);
    let a = cross(m[1],m[2]);
    let b = cross(m[2],m[0]);
    let c = cross(m[0],m[1]);
    let n = normalize((mat3x3f(a,b,c)*input.normal) * sign(dot(a,m[0])));
    let t0 = normalize(m*input.tangent.xyz);
    let t = normalize(t0 - n*dot(n,t0));
    var out: VertexOutput;
    out.position = clipDepth(frame.viewProjection*world);
    out.world = world.xyz;
    out.normal = n;
    out.tangent = t;
    out.bitangent = cross(n,t)*input.tangent.w;
    out.uv = input.uv;
    out.tint = input.tint*draw.tint;
    out.shadow = frame.lightProjection*world;
    return out;
}
fn env(direction: vec3f, mip: f32) -> vec3f {
    let uv = vec2f(atan2(direction.z,direction.x)*0.159154943+0.5,
        acos(clamp(direction.y,-1.0,1.0))*0.318309886);
    return textureSampleLevel(hdr,envSampler,uv,mip).rgb;
}
fn readShadow(shadow: vec4f) -> f32 {
    let p = shadow.xyz / shadow.w * 0.5 + vec3f(0.5);
    if (any(p < vec3f(0.0)) || any(p > vec3f(1.0))) { return 1.0; }
    let size = i32(frame.shadowSize.x);
    let pixel = vec2i(floor(vec2f(p.x,1.0-p.y)*f32(size)));
    var visibility = 0.0;
    for (var x = -1; x <= 1; x++) {
        for (var y = -1; y <= 1; y++) {
            let address = clamp(pixel+vec2i(x,y),vec2i(0),vec2i(size-1));
            let depth = textureLoad(shadowMap,address,0);
            visibility += select(0.0,1.0,p.z-frame.light.w <= depth);
        }
    }
    return mix(1.0-frame.shadowSize.y,1.0,visibility/9.0);
}
fn shade(tbn: mat3x3f, uv: vec2f, tint: vec4f, view: vec3f, lamp: vec3f, shadow: f32) -> vec3f {
    ${body(true)}
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4f {
    if (frame.shadowSize.z > 0.5 && input.world.y < 0.0) { discard; }
    var color = shade(mat3x3f(input.tangent,input.bitangent,input.normal),input.uv,input.tint,
        normalize(frame.camera.xyz-input.world),normalize(-frame.light.xyz),readShadow(input.shadow));
    if (frame.shadowSize.z < 0.5 && input.tint.a < 0.5) {
        let projected = frame.reflection * vec4f(input.world,1.0);
        let uv = projected.xy/projected.w * 0.5 + 0.5;
        color = mix(color,textureSampleLevel(planarMap,materialSampler,vec2f(uv.x,1.0-uv.y),0.0).rgb,0.24);
    }
    return vec4f(color,1.0);
}
`;
