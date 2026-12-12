# HDR mesh studio

Run the [HDR studio asset fetcher](../hdr-studio/fetch-assets.ps1) and serve the repository at localhost.
Open `examples/mesh-studio/`. The controls switch scene, animate it and benchmark one backend at a time.

Both backends consume a GameForgeJS `Scene3D`, `Mesh`, `Geometry3D`, camera, `ShaderMaterial` and
`InstancedMesh`. WebGL uses the built-in renderer and its directional shadow and planar reflection
passes. The optional WebGPU adapter in this example uploads the same vertex and instance streams
and rasterizes the corresponding passes. The material uses the same GLSL/WGSL surface expressions
for 4K color, normals and packed AO/roughness/metalness, the same linear HDR environment, and the
same half-resolution planar floor reflection with a 2048² directional shadow map.

The WebGPU path targets this subset. It does not implement the full StandardMaterial feature set,
arbitrary ShaderMaterial documents, skinning or the engine's render queue and shadow scissor.
The environment reflections use the linear HDR mip chain as a roughness approximation.

The lit geometry and swarm are original exercises inspired by the categories in
[Null Graph](https://null-graph.web.app/). The studio includes steel spheres, beveled cubes and an
animated swarm of 4,096 spheres. The swarm has separate WebGPU controls for GPU frustum culling
and GPU level of detail.

## RTX 3060 measurements for the 4,096-instance swarm

Windows, NVIDIA driver 617.42, embedded Chromium, 1920 × 1080. WebGL 2 used ANGLE D3D11 on the
RTX 3060, and WebGPU reported NVIDIA Ampere. Each run used one visible backend with the same
PBR maps, HDR lighting, 2048² shadow map and half-resolution planar reflection.

| Backend and mode | GPU p50 / p95 (ms) | Browser interval p50 / p95 (ms) | CPU p50 / p95 (ms) | Draws per frame |
| --- | ---: | ---: | ---: | ---: |
| WebGL 2 baseline | 3.711 / 4.022 | 16.70 / 16.70 | 0.70 / 1.30 | 7 |
| WebGPU baseline | 3.801 / 3.878 | 16.70 / 16.80 | 0.10 / 0.30 | 7 |
| WebGPU culling | 2.217 / 2.469 | 16.70 / 16.80 | 0.20 / 0.20 | 7 |
| WebGPU LOD | 1.562 / 2.687 | 16.70 / 16.80 | 0.10 / 0.20 | 13 |
| WebGPU culling + LOD | 1.136 / 1.868 | 16.70 / 16.70 | 0.10 / 0.20 | 13 |

The combined mode reduced median GPU time by 70.1% against the WebGPU baseline. The browser
frame interval stayed near 16.7 ms. Frame intervals and CPU times use 45 warm-up and 180 sampled
frames. GPU timings use 4 warm-up and 20 sampled batches of 6 renders. The WebGL GPU query
encloses each batch. WebGPU timestamps start at the first compute or shadow pass and end at
the last color pass, so the optimized numbers include visibility and LOD work.

WGSL tests instance bounds against six frustum planes independently for each pass. The compute
shader compacts survivors and updates indirect draw arguments on the GPU. LOD selects from
32 × 24, 16 × 12 and 8 × 6 sphere meshes at distances of 11 and 24 units from the main camera.
There is no occlusion test. The WebGL baseline submits the full-resolution instanced batch.

| Pass | High | Medium | Low | Total with culling and LOD |
| --- | ---: | ---: | ---: | ---: |
| Shadow | 66 | 791 | 198 | 1,055 |
| Reflection | 6 | 616 | 1,266 | 1,888 |
| Color | 17 | 614 | 1,256 | 1,887 |

With culling alone, the counts match the totals above. At the fixed start pose, WebGL and
WebGPU with culling alone differed by a mean of 0.008 levels in 8-bit RGB. About 0.024% of
pixels differed by more than three levels. LOD deliberately changes mesh detail.

Run with `?scene=swarm&benchmark=gl` or `?scene=swarm&benchmark=gpu`. Append `&opt=cull`,
`&opt=lod` or `&opt=both` to the WebGPU URL. Run one benchmark at a time in a visible tab.
For a separate shader showcase, open the [Cosmic Lab](../cosmic-lab/).

## Previous RTX 3060 measurements for the 384-instance workload

Windows, NVIDIA driver 617.42, embedded Chromium. WebGL used ANGLE D3D11 and identified an RTX 3060.
WebGPU reported NVIDIA Ampere. Fixed 1920 × 1080 and matching effects, one backend visible per run.
45 warm-up and 180 measured frames, then four warm-up and 20 measured lots of six frames. Each scene
showed seven draw calls across its shadow, reflection and color passes on both backends.

| Scene and metric (ms per frame, p50 / p95) | WebGL 2 | WebGPU |
| --- | --- | --- |
| Spheres, browser frame interval | 16.70 / 16.70 | 16.70 / 16.80 |
| Spheres, CPU submission | 0.40 / 0.60 | 0.10 / 0.20 |
| Spheres, GPU scope | 0.444 / 1.120 | 0.666 / 0.928 |
| Swarm, browser frame interval | 16.70 / 16.70 | 16.70 / 16.80 |
| Swarm, CPU submission | 0.50 / 0.70 | 0.10 / 0.20 |
| Swarm, GPU scope | 1.111 / 1.413 | 1.081 / 1.158 |

WebGL GPU queries wrap each lot. WebGPU measures from the first shadow pass to the last color pass.
These scopes can include work between draws, and WebGL and WebGPU do not use identical culling.
Frame intervals are requestAnimationFrame cadence, not presentation timestamps. The CPU timings
include each backend's separate traversal and command encoding and should not be attributed to
the API alone.

At the fixed starting pose, mean RGB absolute difference on an 8-bit scale was 0.004 for spheres,
0.004 for cubes and 0.006 for the swarm. Pixels differing by more than three levels were 0.009%,
0.005% and 0.020%, respectively. Capture is outside the benchmark.
