# HDR material studio

On Windows, run `pwsh -File examples/hdr-studio/fetch-assets.ps1` to download and verify the assets.
Serve the checkout on localhost and open `examples/hdr-studio/`. The demo uses local files and no
runtime packages.

- [Metal Plate 02](https://polyhaven.com/a/metal_plate_02), Rob Tuytel, CC0. 4096 × 4096 diffuse,
  OpenGL normal and packed ambient occlusion / roughness / metalness maps.
- [Studio Small 03](https://polyhaven.com/a/studio_small_03), Greg Zaal, CC0. 2048 × 1024 linear Radiance HDR.

Both paths render 1920 × 1080 using a shared GLSL/WGSL shader body that traces a central sphere,
twelve satellites and a floor. The example implements environment lighting, rough reflections with a
linear mip approximation, reflections of the spheres on the floor, soft contact shadows and filmic
tonemapping. It uses an example-specific fullscreen pass. The general mesh and material pipelines
are separate and still need a parity test.

At the initial pose the mean absolute difference was 0.043/255 per RGB channel, with 0.112% of
pixels above 3/255 and maximum single-channel difference 229/255. Readback is outside timed runs.

## Measurements

Windows and embedded Chromium, NVIDIA driver 617.42. ANGLE identifies RTX 3060 / D3D11.
WebGPU reports NVIDIA Ampere without fallback. One visible backend per run, identical resolution,
assets and animation sequence. There are 75 warm-up frames and 180 measured frame callbacks,
then 6 warm-up batches and 20 timed batches of 8 draws.

| Metric (ms per frame) | WebGL 2 p50 / p95 / p99 | WebGPU p50 / p95 / p99 |
| --- | --- | --- |
| Browser frame callback interval | 16.7 / 16.7 / 16.8 | 16.7 / 16.7 / 16.8 |
| CPU submission | 0.0 / 0.1 / 0.1 | 0.1 / 0.2 / 0.2 |
| GPU batch scope per draw | 1.869 / 1.915 / 2.012 | 1.999 / 2.040 / 2.040 |
| Batch wall time per draw | 2.400 / 2.700 / 2.875 | 2.275 / 2.350 / 2.438 |

Repeat GPU medians were 1.833 ms for WebGL and 2.007 ms for WebGPU. WebGL wraps the
batch with an elapsed query. WebGPU spans the first pass through the last. Both include
inter-draw gaps. Fence polling and promise scheduling differ, so batch wall time is diagnostic.
The browser callback interval tracks cadence and does not measure display presentation latency.
CPU values near zero reflect clock resolution.

In this workload WebGPU used about 0.13–0.17 ms more GPU time per draw at p50, with the same
visible cadence. Keep WebGL as the default pending equivalent tests of mesh materials, shadows,
instancing and texture upload in the engine.
