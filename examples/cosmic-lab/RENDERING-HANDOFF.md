# GameForgeJS rendering handoff

## 1. What it would take to approach Mortal Kombat 1 (2023)

Use the 2023 release as a visual benchmark for an original, camera-controlled character scene.
Digital Foundry's console analysis is a reference for image quality and the 60 fps gameplay target.
NetherRealm's GDC presentation confirms the move to Unreal Engine 4. The feature list below is an
engineering proposal for GameForgeJS based on the visible target and this checkout's capabilities.
[Digital Foundry analysis](https://www.youtube.com/watch?v=pDsTFWOqlrg) ·
[NetherRealm GDC presentation](https://media.gdcvault.com/gdc2025/Slides/Palmer-Campbell_Etienne_MissionKontrolRevolutionizing.pdf)

| Area | Evidence in GameForgeJS / PR #49 | Gap for the visual target |
| --- | --- | --- |
| Characters | The engine has model loading, skeletons, CPU and GPU skinning. Both skinning implementations reject morph targets. | A hero asset with production-scale topology and maps. Facial blend shapes with skinned deformation, smooth transitions, eyes and teeth shading, skin scattering and hair cards with stable silhouettes. Add cloth or secondary motion after the core asset holds up in close-ups. |
| Materials | Standard, surface and custom shader materials exist in WebGL. The [built-in direct lighting](../../src/3d/Render3D/Shader/glsl/lib/gf_lights.glsl) uses a roughness-dependent specular exponent. Mesh Studio demonstrates PBR with 4K maps, HDR environment sampling, directional shadows and planar reflection in both backends for its own scene. | Consistent color spaces, scene-linear lighting, a shared microfacet BRDF, a prefiltered HDR environment with a BRDF integration LUT, localized reflection probes and layered materials for skin, eyes, cloth and clearcoat. Verify glTF material import and tangent conventions in the target asset. |
| Lighting and stages | Directional, point, spot, ambient and hemisphere lights, environment layers, fog and grading exist. Current directional shadow implementation is demonstrated in Mesh Studio. | Stable filtered shadows across tight and wide shots, contact shadows, indirect lighting suitable for authored stages, and local lighting for a hero. A baked/light-probe path is a practical first milestone for fixed arenas. |
| Camera and post | WebGL exposes a full-screen shader with scene color and depth. Cosmic Lab proves matching procedural output from GLSL and WGSL in a full-screen pass. The engine has grading and a celestial-body material. | Explicit HDR color, depth, exposure and tone mapping across the whole frame. Add bloom and anti-aliasing first, with photographic depth of field, motion vectors and temporal stability when close-ups and camera motion justify them. |
| VFX | Particle rendering, authored effect documents and shader-driven particles exist. Cosmic Lab demonstrates procedural plasma, emission and stylized lensing. | Layered depth-aware effects, soft particles and distortion integrated with HDR. Profile overdraw. Add volumetric scattering and compute simulation when scene measurements justify their cost. |
| Performance and tools | Mesh Studio proves GPU frustum culling, indirect draws and three distance LODs for one deterministic swarm. These are example code. | Shared frame budgets, shader and pipeline caching, texture compression and streaming, memory accounting and repeatable camera tracks. Extend the Editor through existing shader, atlas and VFX tooling, so artists can save, reopen and play without patching the engine. |

The first acceptance scene should have one original rigged character, one small arena, a full-body
shot and a face close-up. Use a fixed camera track covering facial motion, silhouettes against
bright backgrounds, specular movement and transitions between play and close-up. Record 1080p
GPU p50/p95, CPU submission, frame pacing, draw count, render-target memory estimate and the
settings used. For a 60 Hz target, reserve time for simulation and presentation within 16.67 ms.
Choose a GPU budget after profiling the baseline on the target machine.

## 2. Implemented examples and their boundaries

| Example | Demonstrated | Scope |
| --- | --- | --- |
| [WebGPU pilot](../webgpu/) | Browser-native adapter, camera/depth conversion, unlit geometry, animated transforms and a benchmark. | Opt-in subset. |
| [Material Studio](../material-studio/) and [HDR Studio](../hdr-studio/) | Authored texture inputs, 4K PBR maps and linear HDR environment in demonstration scenes. | Surface and environment experiments. Keep sample tone curves and material constants scoped to their scenes. |
| [Mesh Studio](../mesh-studio/) | Same GameForge scene objects on the WebGL renderer and a WebGPU adapter subset. Main/shadow/reflection passes, instancing, GPU sphere/frustum classification, compacted instance lists, indirect draws and three LOD meshes. | Culling is per pass and LOD distance comes from the main camera. It covers a fixed spherical workload. Occlusion, LOD hysteresis, skinned instances and arbitrary material support remain outside that implementation. |
| [Cosmic Lab](./) | Full-screen procedural shaders with matching time, subject, inclination, activity, viewport and tone mapping. Includes lensing, emission and plasma animation, GPU timings and RGBA readback. | WebGL renders via the engine's post shader. WebGPU is an example-local full-screen triangle. The shader is a stylized integrator with up to 132 steps. It has no scene color/depth dependency and does not prove generic WebGPU post, volumetrics or physical relativity. |

The lab keeps two explicit shader sources, [GLSL](shader.js) and [WGSL](shader-wgsl.js).
The shared controls supply identical values. WGSL converts the top-origin fragment coordinate to
the GLSL convention. The bind group contains a 24-byte uniform block (resolution at byte 0,
time at 8, subject at 12, inclination at 16 and activity at 20). The canvas uses an opaque UNORM
format and the shader encodes the same display color on both paths. Readback flips WebGL rows and
reorders BGRA when needed. Separate animation, timestamp and capture paths keep readback outside
the timed draw. The [results and reproduction steps](README.md) record the measured scopes.

Direct browser WebGPU and hand-written WGSL preserve the zero-dependency runtime policy. They
need no external WGPU layer, GLSL compiler or runtime framework. The example explicitly reports a
missing adapter and preserves a WebGL entry point. A production backend should add capability
negotiation, shared error reporting and device-loss recovery before any default-selection change.
[W3C WebGPU specification](https://www.w3.org/TR/webgpu/) ·
[W3C WGSL specification](https://www.w3.org/TR/WGSL/)

## 3. Suggested PR order and acceptance gates

1. **P0 — Measure a representative scene.** Establish the character/arena baseline and add a
   deterministic 1080p camera path, fixed visual captures and per-pass GPU timers where supported.
   Reuse [Mesh Studio](../mesh-studio/README.md) for surface workloads and [Cosmic Lab](README.md)
   for shader parity. Accept when the report identifies backend, GPU, driver, frame settings,
   query scopes and resource budgets. Retain real GPU and CI checks as distinct evidence.
2. **P1 — Define the shared render pass and shader contract.** Start from WebGL's post domain and
   make source language, uniform alignment, depth/UV convention, color format, render target
   ownership, clear rules and shader errors explicit. Add WGSL as an optional source variant to
   the existing shader document and retain its GLSL path. Route both through one ordered
   pass description where useful; do not require a general frame graph for the first slice.
   Accept on the procedural lab plus a second test that samples actual scene color and depth,
   resizes, switches backends and releases resources. Cover lost devices and unavailable features.
3. **P1 — Establish HDR and image formation.** Add scene-linear intermediate targets and explicit
   output transform. Connect directional shadows, prefiltered IBL, exposure, bloom and a
   practical first AA pass. Carry color space metadata through textures. Accept when a material
   chart and hero close-up match across backends within documented tolerances, highlights retain
   detail, and motion stays stable along the camera path.
4. **P1 — Prove the character pipeline.** Start in a single backend with a complete glTF hero,
   facial blend shapes plus skinning, eye and skin shading, and hair cards. Align deformation
   order across main, shadow and velocity paths. Give the Editor a reusable preview for hero
   materials, blend shapes and lights. Accept on an animated face/body test, save/reopen/play
   and regression captures of an unchanged existing model. Port features individually to WebGPU.
5. **P2 — Add arena depth and VFX.** Feed scene depth and HDR emission to existing VFX tooling,
   then add contact shadows, baked indirect lighting and optional volumetrics. Port Cosmic Lab
   techniques to reusable shader functions where they have a second use. Accept on effects
   that interact with opaque geometry, match after save/reopen and stay within a measured budget.
6. **P2 — Generalize visibility after profiling.** Give instancing explicit CPU and GPU paths.
   Reuse [visibility.js](../mesh-studio/visibility.js) for buffer bookkeeping and pass-specific
   frusta. Add conservative bounds for non-spheres, deterministic fallback and LOD hysteresis
   before applying it to interactive levels. Verify shadows/reflections and preserve editable
   scene nodes. Add occlusion only with a measured need. Compare against the old renderer and
   report counts, rendered triangles and GPU p95, including compute and extra memory.
7. **P3 — Expand and choose defaults from evidence.** Test browser and GPU diversity, thermal and
   memory limits, shader caches, deployment support and device loss. Extend temporal techniques
   and larger stages only as the close-up slice matures. Revisit default backend selection after
   feature parity, stability, automatic fallback and representative performance are demonstrated.

Keep reusable rendering semantics in the runtime, preview and authoring UX in Editor plugins,
and artwork, camera tracks and quality choices for each demo in its project. Before promoting
each sample, add regression coverage for the specific layout, pass or resource lifecycle that
proved useful. Small, reviewed PRs make it possible to bisect regressions across engine and Editor.
