// Rain ripples on puddles (DEM-02): the GF_PUDDLE_RIPPLES variant of a GF_WET program, drawn when a
// `brdf: "ggx"` StandardMaterial with a puddle mask has `puddleRipples` above 0. Only that variant
// includes this chunk, so still puddles compile exactly the GF_WET program they did before.
//
// Each cell of two offset world-space grids (`puddleRippleScale` cells per metre) drops one ring
// per cycle at a random point and phase; the ring expands over the standing water and fades. The
// rings bend the puddle's (flat) normal, so the reflections (IBL, planar, SSR) wobble with them.
// Upward-facing puddles only. The lit program declares vWorldPosition and vNormal before it.

uniform vec3 uPuddleRipples;    // x: strength 0..1 (also how many cells rain), y: cells per metre, z: time (s)

vec3 gfRippleHash(vec2 cell) {
    return fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
}

// The water surface's slope (d height / d x, d height / d z) at a world position.
vec2 gfPuddleRippleSlope(vec2 world) {
    vec2 slope = vec2(0.0);
    for (int layer = 0; layer < 2; layer++) {
        vec2 q = world * uPuddleRipples.y * (layer == 0 ? 1.0 : 1.41) + float(layer) * vec2(17.31, 5.73);
        vec2 base = floor(q);
        for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
                vec2 cell = base + vec2(float(i), float(j));
                vec3 h = gfRippleHash(cell + float(layer) * 31.7);
                // Lighter rain: fewer cells drop.
                if (h.z > uPuddleRipples.x * 1.25) continue;
                float age = fract(uPuddleRipples.z * (0.75 + 0.5 * h.x) + h.y);
                vec2 delta = q - (cell + 0.2 + 0.6 * h.xy);
                float r = length(delta);
                // The ring front at 0.85 * age cells, with a few decaying waves behind it.
                float x = (r - 0.85 * age) * 24.0;
                float wave = cos(x) * exp(-x * x * 0.08) * (1.0 - age) * (1.0 - age);
                slope += delta / max(r, 1e-3) * wave * step(x, 6.0) * smoothstep(0.0, 0.05, r);
            }
        }
    }
    return slope * 0.18 * min(uPuddleRipples.x * 2.0, 1.0);
}

// Bends the lit normal by the ripples where there is standing water (puddle coverage 0..1).
void gfPuddleRipples(inout vec3 normal, float puddle) {
    if (puddle <= 0.0 || uPuddleRipples.x <= 0.0) return;
    vec2 slope = gfPuddleRippleSlope(vWorldPosition.xz) * puddle * smoothstep(0.6, 0.9, normalize(vNormal).y);
    normal = normalize(normal - vec3(slope.x, 0.0, slope.y));
}
