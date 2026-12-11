const functions = [];
function define(name, result, args, code) {
    functions.push({ name, result, args, code });
}

define("sphere", "F", [["ro","V3"],["rd","V3"],["center","V3"],["radius","F"]], `
    V3 q = ro - center;
    F b = dot(q, rd);
    F d = b*b - dot(q,q) + radius*radius;
    if (d < 0.0) { return 999.0; }
    F t = -b - sqrt(d);
    if (t < 0.003) { return 999.0; }
    return t;
`);
define("centerAt", "V3", [["i","I"]], `
    if (i == 0) { return V3(0.0, 1.27, 0.0); }
    F angle = F(i - 1) * 0.5235988;
    return V3(cos(angle)*2.45, 0.34 + 0.16 * sin(angle*3.0), sin(angle)*2.45);
`);
define("radiusAt", "F", [["i","I"]], `
    if (i == 0) { return 1.23; }
    return 0.29 + 0.06 * cos(F(i)*1.7);
`);
define("trace", "V2", [["ro","V3"],["rd","V3"]], `
    F t = 999.0;
    F id = -1.0;
    if (rd.y < -0.0001) { t = -ro.y / rd.y; id = 13.0; }
    for (I i = 0; i < 13; i = i + 1) {
        F d = sphere(ro, rd, centerAt(i), radiusAt(i));
        if (d < t) { t = d; id = F(i); }
    }
    return V2(t, id);
`);
define("env", "V3", [["d","V3"],["mip","F"]], `
    V2 uv = V2(ATAN2(d.z,d.x) * 0.159154943 + 0.5,
        acos(clamp(d.y,-1.0,1.0)) * 0.318309886);
    return ENV_SAMPLE(uv,mip).rgb;
`);
define("studio", "V3", [["pixel","V2"],["size","V2"],["phase","F"]], `
    V2 screen = (pixel * 2.0 - size) / size.y;
    V3 camera = V3(3.65, 2.87, 6.7);
    V3 front = normalize(V3(0.0, 1.15, 0.0) - camera);
    V3 right = normalize(cross(front, V3(0.0, 1.0, 0.0)));
    V3 up = cross(right, front);
    V3 ray = normalize(front + 0.40 * (screen.x * right + screen.y * up));
    V2 hit = trace(camera, ray);
    V3 radiance = V3(0.014, 0.020, 0.027);
    if (hit.x < 60.0) {
        V3 p = camera + hit.x * ray;
        I id = I(hit.y);
        V3 n = V3(0.0, 1.0, 0.0);
        V3 base = V3(0.025, 0.037, 0.052);
        F rough = 0.22;
        F metal = 0.07;
        F ao = 1.0;
        if (id < 13) {
            n = normalize(p - centerAt(id));
            F longitude = ATAN2(n.z,n.x);
            V2 uv = V2(longitude * 0.159154943 + 0.5 + phase * 0.10,
                acos(clamp(n.y,-1.0,1.0)) * 0.318309886);
            V3 tangent = V3(-sin(longitude), 0.0, cos(longitude));
            V3 bitangent = normalize(cross(n,tangent));
            V3 bump = NORMAL_SAMPLE(uv).rgb * 2.0 - V3(1.0,1.0,1.0);
            n = normalize(tangent*bump.x + bitangent*bump.y + n*max(0.25,bump.z));
            V3 arm = ARM_SAMPLE(uv).rgb;
            ao = arm.r;
            rough = clamp(arm.g,0.18,0.94);
            metal = arm.b;
            base = pow(ALBEDO_SAMPLE(uv).rgb,V3(2.2,2.2,2.2));
            if (id == 0) { base = base * V3(1.23,0.86,0.66); }
            else {
                F tint = 0.5 + 0.5 * sin(F(id)*1.7);
                base = base * mix(V3(0.48,0.88,1.25),V3(1.3,0.60,0.38),tint);
            }
        }
        V3 view = -ray;
        V3 reflected = reflect(ray,n);
        F facing = max(dot(n,view),0.0);
        V3 f0 = mix(V3(0.04,0.04,0.04),base,metal);
        V3 fresnel = f0 + (V3(1.0,1.0,1.0)-f0) * pow(1.0-facing,5.0);
        // Approximate specular prefilter with the same linear HDR mip chain on both APIs.
        V3 specular = env(reflected,rough*7.0) * fresnel;
        V3 diffuse = V3(0.0,0.0,0.0);
        F visibility = 0.0;
        V3 flip = V3(0.0,1.0,0.0);
        if (abs(n.y) > 0.9) { flip = V3(1.0,0.0,0.0); }
        V3 side = normalize(cross(flip,n));
        V3 axis = cross(n,side);
        for (I k = 0; k < 16; k = k + 1) {
            F radius = sqrt((F(k)+0.5)/16.0);
            F a = F(k) * 2.39996323;
            V3 d = normalize(n*sqrt(1.0-radius*radius) + radius*(side*cos(a)+axis*sin(a)));
            diffuse = diffuse + env(d,4.0);
            // Analytic soft contact visibility. The workload is shared across both shaders.
            V3 light = normalize(V3(-0.9+0.35*cos(a),1.3,0.55+0.35*sin(a)));
            V2 shadow = trace(p + n * 0.018,light);
            if (shadow.x > 30.0) { visibility = visibility + 0.0625; }
        }
        F contact = 0.55 + 0.45 * visibility;
        V3 direct = V3(1.0,0.78,0.57)*max(dot(n,normalize(V3(-0.9,1.3,0.55))),0.0) * visibility;
        radiance = base * (1.0-metal) * (diffuse * 0.0625 * contact + direct * 0.42) * ao + specular * contact;
        if (id == 13) {
            V2 bounce = trace(p+n*0.015, reflected);
            if (bounce.y >= 0.0 && bounce.y < 13.0) {
                I reflectedId = I(bounce.y);
                V3 reflectedPoint = p + n*0.015 + reflected*bounce.x;
                V3 reflectedNormal = normalize(reflectedPoint-centerAt(reflectedId));
                V2 reflectedUv = V2(ATAN2(reflectedNormal.z,reflectedNormal.x)*0.159154943+0.5+phase*0.1,
                    acos(clamp(reflectedNormal.y,-1.0,1.0))*0.318309886);
                V3 reflectedBase = pow(ALBEDO_SAMPLE(reflectedUv).rgb,V3(2.2,2.2,2.2));
                V3 reflectedLight = env(reflect(reflected,reflectedNormal),3.0)*0.28+
                    reflectedBase*env(reflectedNormal,6.0)*0.43;
                radiance = radiance + reflectedLight * 0.24 * exp(-bounce.x*0.37);
            }
        }
        radiance = mix(radiance,V3(0.014,0.020,0.027),smoothstep(10.0,25.0,hit.x));
    }
    radiance = radiance * 1.6;
    // ACES fitted curve followed by a display gamma. Both canvas formats are unorm.
    V3 filmic = (radiance*(2.51*radiance+V3(0.03,0.03,0.03))) /
        (radiance*(2.43*radiance+V3(0.59,0.59,0.59))+V3(0.14,0.14,0.14));
    return pow(clamp(filmic,V3(0.0,0.0,0.0),V3(1.0,1.0,1.0)),V3(0.454545,0.454545,0.454545));
`);

const glTypes = { F:"float", I:"int", V2:"vec2", V3:"vec3", V4:"vec4" };
const gpuTypes = { F:"f32", I:"i32", V2:"vec2f", V3:"vec3f", V4:"vec4f" };

function sharedCode(gpu) {
    const types = gpu ? gpuTypes : glTypes;
    return functions.map(({name,result,args,code}) => {
        let body = code;
        if (gpu) body = body.replace(/\b(F|I|V[234]) (\w+) =/g, "var $2: $1 =");
        body = body.replace(/\b(F|I|V[234])\b/g, type => types[type]);
        body = body.replaceAll("ATAN2",gpu ? "atan2" : "atan");
        for (const [key, map] of [["ALBEDO","albedo"],["NORMAL","normal"],["ARM","arm"]]) {
            body = body.replace(new RegExp(`${key}_SAMPLE\\((\\w+)\\)`, "g"), (_, coords) =>
                gpu ? `textureSampleLevel(${map}, materialSampler, ${coords}, 0.0)` : `textureLod(${map}, ${coords}, 0.0)`);
        }
        body = body.replaceAll("ENV_SAMPLE(uv,mip)",gpu ? "textureSampleLevel(hdr, hdrSampler, uv, mip)" : "textureLod(hdr, uv, mip)");
        const params = args.map(([arg,type]) => gpu ? `${arg}: ${types[type]}` : `${types[type]} ${arg}`).join(", ");
        return (gpu ? `fn ${name}(${params}) -> ${types[result]}` : `${types[result]} ${name}(${params})`) + ` {${body}}\n`;
    }).join("\n");
}

export const glVertex = `#version 300 es
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const glFragment = `#version 300 es
precision highp float;
uniform vec3 settings;
uniform sampler2D albedo, normal, arm, hdr;
out vec4 color;
${sharedCode(false)}
void main() { color = vec4(studio(gl_FragCoord.xy, settings.xy, settings.z), 1.0); }
`;

export const wgsl = `
@group(0) @binding(0) var<uniform> settings: vec4f;
@group(0) @binding(1) var albedo: texture_2d<f32>;
@group(0) @binding(2) var normal: texture_2d<f32>;
@group(0) @binding(3) var arm: texture_2d<f32>;
@group(0) @binding(4) var hdr: texture_2d<f32>;
@group(0) @binding(5) var materialSampler: sampler;
@group(0) @binding(6) var hdrSampler: sampler;
${sharedCode(true)}
@vertex fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn fragmentMain(@builtin(position) p: vec4f) -> @location(0) vec4f {
    return vec4f(studio(vec2f(p.x,settings.y-p.y),settings.xy,settings.z),1.0);
}
`;
