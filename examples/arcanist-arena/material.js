import { ShaderAsset, ShaderMaterial, Texture } from "../../src/3d/index.js";

export const lightDirection = [0.54, -0.68, -0.49];
export const shadowSize = 1024;
export const shadowBias = 0.0019;
export const shadowStrength = 0.72;

const shade = `
V3 paint(V3 p, V3 n, V3 v, V3 albedo, V4 style, F shadow) {
    V3 key = normalize(V3(-0.54, 0.68, 0.49));
    V3 fill = normalize(V3(0.73, 0.27, 0.43));
    V3 rim = normalize(V3(-0.14, 0.44, -0.89));
    F keyDiffuse = max(dot(n, key), 0.0);
    F fillDiffuse = max(dot(n, fill), 0.0);
    F back = max(dot(n, rim), 0.0);
    F fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.5);
    F cloud = sin(p.x*3.6 + p.z*3.2)*sin(p.y*4.7 - p.z*5.1);
    F grain = sin(p.x*17.0 + p.z*4.5) * sin(p.z*21.0 + p.y*13.7) * sin(p.y*19.2 + p.x*9.7);
    V3 base = albedo * (1.0 + style.w*(0.13*cloud + 0.07*grain));
    V3 keyColor = V3(2.20, 1.50, 0.98);
    V3 fillColor = V3(0.27, 0.48, 0.80);
    V3 rimColor = V3(0.34, 0.23, 1.35);
    F ao = 0.86 + 0.14 * n.y;
    V3 diffuse = base * (V3(0.19, 0.24, 0.39)*ao + keyColor*keyDiffuse*shadow +
        fillColor*fillDiffuse + rimColor*back*0.52);
    F gloss = pow(max(dot(n, normalize(key + v)), 0.0), mix(104.0, 12.0, style.x));
    V3 specular = mix(V3(0.037, 0.037, 0.037), base, style.y) * gloss * keyColor * shadow * keyDiffuse;
    V3 scatter = base * V3(0.18, 0.05, 0.025) * max((dot(n,key)+0.4)/1.4-keyDiffuse,0.0);
    V3 radiance = diffuse*(1.0-style.y*0.45) + specular + scatter +
        rimColor*fresnel*(0.07+0.15*back) + base*style.z;
    F haze = 1.0 - exp(-length(p - CAMERA)*0.052);
    V3 light = mix(radiance, V3(0.028, 0.054, 0.107), haze*0.68);
    V3 mapped = (light*(2.51*light+V3(0.03,0.03,0.03))) /
        (light*(2.43*light+V3(0.59,0.59,0.59))+V3(0.14,0.14,0.14));
    return pow(clamp(mapped,V3(0.0,0.0,0.0),V3(1.0,1.0,1.0)),V3(0.454545,0.454545,0.454545));
}
`;

function surface(gpu) {
    const types = gpu ? { V3: "vec3f", V4: "vec4f", F: "f32" } : { V3: "vec3", V4: "vec4", F: "float" };
    let source = shade.replace("CAMERA", gpu ? "frame.eye.xyz" : "uCameraPosition");
    if (gpu) {
        source = source.replace(/^V3 paint\([^\n]+/m, "fn paint(p: V3, n: V3, v: V3, albedo: V3, style: V4, shadow: F) -> V3 {")
            .replace(/\b(F|V3) (\w+) =/g, "let $2: $1 =");
    }
    return source.replace(/\b(F|V[34])\b/g, type => types[type]);
}

const fragment = `#version 300 es
precision highp float;
#include <gf_fragment>
#include <gf_lights>
uniform sampler2D uAlbedo;
uniform vec4 uTint, uStyle;
${surface(false)}
void main() {
    vec3 base = pow(texture(uAlbedo, vUv).rgb, vec3(2.2)) * uTint.rgb;
    outColor = vec4(paint(vWorldPosition, normalize(vNormal), gfViewDirection(), base, uStyle,
        readShadow(vShadowCoord)), 1.0);
}
`;

export const arenaAsset = new ShaderAsset({
    format: "gameforge.shader", version: 1, name: "Moonwell arena", domain: "surface",
    properties: [
        { name: "uAlbedo", type: "texture", default: "white" },
        { name: "uTint", type: "color", default: [1, 1, 1, 1] },
        { name: "uStyle", type: "vec4", default: [0.6, 0, 0, 0] },
    ],
    glsl: { fragment },
});
const textures = new WeakMap();

export function material(tint, style, image = null) {
    if (image && !textures.has(image)) {
        textures.set(image, Texture.FromImage(image, {
            flipY: false, wrapS: 33071, wrapT: 33071, minFilter: 9729, magFilter: 9729,
        }));
    }
    const value = new ShaderMaterial({
        shader: arenaAsset, properties: {
            uTint: [...tint, 1], uStyle: style, uAlbedo: image ? textures.get(image) : "white",
        },
    });
    value.arenaImage = image;
    return value;
}

export const arenaWGSL = `
struct Frame {
    vp: mat4x4f,
    lightVP: mat4x4f,
    eye: vec4f,
}
struct Draw {
    model: mat4x4f,
    normal: mat4x4f,
    tint: vec4f,
    style: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> object: Draw;
@group(2) @binding(0) var albedoMap: texture_2d<f32>;
@group(2) @binding(1) var albedoSampler: sampler;
@group(2) @binding(2) var shadowMap: texture_depth_2d;
struct Vertex {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) shadow: vec4f,
}
fn remap(clip: vec4f) -> vec4f {
    return vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w);
}
@vertex fn depthVertex(@location(0) position: vec3f) -> @builtin(position) vec4f {
    return remap(frame.lightVP * object.model * vec4f(position, 1.0));
}
@vertex fn colorVertex(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f) -> Vertex {
    let world = object.model * vec4f(position, 1.0);
    return Vertex(remap(frame.vp * world), world.xyz, normalize((object.normal * vec4f(normal, 0.0)).xyz),
        uv, frame.lightVP * world);
}
fn readShadow(clip: vec4f) -> f32 {
    let p = clip.xyz / clip.w * 0.5 + vec3f(0.5);
    if (any(p < vec3f(0.0)) || any(p > vec3f(1.0))) { return 1.0; }
    let size = vec2i(textureDimensions(shadowMap));
    let pixel = vec2i(floor(vec2f(p.x, 1.0-p.y) * vec2f(size)));
    var visibility = 0.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let level = textureLoad(shadowMap, clamp(pixel + vec2i(x,y), vec2i(0), size - vec2i(1)), 0);
            visibility += select(0.0, 1.0, p.z - ${shadowBias} <= level);
        }
    }
    return mix(${1-shadowStrength}, 1.0, visibility / 9.0);
}
${surface(true)}
@fragment fn colorFragment(input: Vertex) -> @location(0) vec4f {
    let base = pow(textureSample(albedoMap, albedoSampler, input.uv).rgb, vec3f(2.2)) * object.tint.rgb;
    let view = normalize(frame.eye.xyz - input.world);
    return vec4f(paint(input.world, normalize(input.normal), view, base, object.style, readShadow(input.shadow)), 1.0);
}
`;
