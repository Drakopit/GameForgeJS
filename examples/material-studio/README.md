# Rendering baseline and material studio

## Native GPU baseline

Windows, NVIDIA driver 617.42. The OS and WebGL ANGLE/D3D11 identify an RTX 3060 12 GB. WebGPU reports NVIDIA Ampere, non-fallback. The embedded Chromium browser anonymizes its exact model. Tested the same 43-draw unlit scene, camera and animation sequence with one renderer per run, at 1920 × 1080, 120 warm-up frames and 360 samples. The canvas is hidden to preserve a fixed buffer and measure renderer work without final canvas compositing. The requestAnimationFrame interval reflects browser scheduling, not presentation latency.

| Timing in ms | WebGL p50 / p95 / p99 | WebGPU p50 / p95 / p99 |
| --- | --- | --- |
| Browser frame callback interval | 16.7 / 16.8 / 16.8 | 16.7 / 16.8 / 16.8 |
| CPU Render call | 0.2 / 0.2 / 0.3 | 0.1 / 0.2 / 0.3 |
| Instrumented GPU scope | 16.649 / 19.202 / 22.413 | 0.131 / 0.131 / 2.884 |

The GPU scopes differ. WebGL wraps the entire Render call with an ANGLE elapsed query. WebGPU timestamps the single render pass and can quantize timestamps. The WebGL p50 tracks the 60 Hz cadence suspiciously closely. Treat the GPU results as diagnostic evidence and avoid using their ratio for a speedup claim. An initial run without GPU queries showed the same roughly 16.7 ms cadence. The CPU median difference is one reported 0.1 ms step, with equal p95 in the instrumented run.

Keep WebGL as default until matched-feature workloads show a repeatable win. Compare equivalent materials, lighting, shadow passes, textures, triangles, and draws. Measure the GPU scope and displayed frame time under load, alternate run order, repeat, and verify image parity and initialization fallback. A heavy scene or draw-count sweep is the next discriminating workload.

## Visual prototype and work estimate

The studio uses the engine's existing sphere geometry, normal and roughness maps, metallic material parameters, direct lighting, shadow map and antialiasing. The example supplies scene composition, three finishes, procedural 1K maps and local file selection for HD albedo, normal and roughness. Local files remain on the device. WebGPU still covers the simple comparison scene.

| Step | Scope and acceptance | Indicative effort |
| --- | --- | --- |
| Material reference | Choose one coherent set of 2K/4K PBR maps with provenance. Match a reference shot with fixed lighting, close-ups, shadows and consistent roughness response. | 1–2 days |
| Showcase quality | Add HDR environment lighting with prefiltered specular and diffuse irradiance, filmic tonemapping, and contact treatment as needed. Prototype missing features in the demo and compare each one with baseline captures. | 3–7 days |
| WebGPU parity | Port texture upload and mipmaps, tangents and material/lighting pipeline, shadows and applicable post-processing. Compare the same inputs and readable captures. | 1–3 weeks |
| Scene scale | Add an authored environment, higher prop and material variety, LOD and streaming instrumentation. Validate multiple viewpoints and frame budgets. | Separate art and engineering scope |

Estimates assume one developer and a single material showcase. A dense environment adds content, production tooling and a different performance workload.
