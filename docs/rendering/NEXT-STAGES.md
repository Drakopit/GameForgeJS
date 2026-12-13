# Rendering next stages: evaluation and plan

This document evaluates the next rendering stages after the WebGPU pilot (#49), the glTF morph
CPU reference (#50), per-pass profiling (#51) and the deterministic Arcanist fixture (#52). It is
a plan only. It changes no engine code.

The examples it cites have moved from this repository's `examples/` to
[GameForgeJS.Demos](https://github.com/Drakopit/GameForgeJS.Demos/tree/master/examples): `examples/<name>` is now `examples/<name>-3d` there,
and the WebGPU pilot page is `webgpu-compare-3d`. The cited line numbers still hold.

The main stages are GPU deformation (P1 engine), HDR (P2 engine) and Editor authoring (P2 Editor).
The owner's follow-up added four more: PBR materials, instancing with culling and LOD, post-process
parity, and a cross-cutting map of the gaps in `RENDERING-HANDOFF.md`. Each section covers these
points:

- the current state, with file:line references;
- what the examples prove, with their numbers;
- the gaps;
- options with trade-offs, and a recommendation;
- a PR breakdown with effort, dependencies and acceptance tests;
- the risks to the production/default path;
- the #51/#52 measurements that gate each decision.

An ordered roadmap and the owner's open decisions close the document.

## Ground rules (owner constraints)

- **WebGL 2 stays the default backend.** Nothing here changes the default selection. WebGPU stays
  opt-in, either in `src/webgpu` (#49) or in example adapters.
- **Opt-in and default-identical.** The game-sync workflow publishes GameForgeJS master `src` into
  Highland's `/play`. Highland pins master `feda9dd` (`HT3D engine.lock.json`). Every PR below
  must render pixel-identically, upload the same bytes and allocate the same resources when its
  new option is off. The #52 fixture's same-machine baseline tolerance (≤ 0.05 mean RGB, ≤ 0.05%
  of pixels) is the check. For changes that touch shared shader source, the check is exact pixel
  hashes.
- **No assets in the engine.** Highland GLBs, textures and HDRIs stay in the authorized Highland
  checkout or the example fetch scripts' ignored folders. Tests use generated fixtures (such as
  #50's `test/fixtures/morph-fixture.mjs`) or in-memory data.
- **Representative workload.** The Arcanist in the Poço Lunar arena is the close-up workload: 1080p,
  12 s, with the fixed captures in #52 [`GameForgeJS.Demos/examples/arcanist-arena-3d/fixture.json`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/arcanist-arena-3d/fixture.json) (arena 0.65 s,
  blink 5.47 s, expression 6.75 s, cast 9.15 s, and a wide shot).

### Reference notation

| Prefix | Revision |
| --- | --- |
| *(none)* | GameForgeJS `master` `feda9dd` |
| `#49` | `codex/webgpu-pilot` `13d93d7` |
| `#50` | `feat/gltf-morph-cpu` `e35365d` |
| `#51` | `feat/render-pass-stats` `d7b51c4` |
| `#52` | `feat/arcanist-fixture` `e41644b` (#49 plus the fixture) |
| `Editor` | GameForgeJsEditor `main` `ba9782a` |
| `HT3D` | HighlandTactics3D `b632fcd` (the revision the fixture pins) |

**Effort:** S is up to 2 days, M is 3–5 days, L is 1–2 weeks, for one developer including tests.

---

## 0. Baseline evidence and its limits

### What #49 measured

These numbers come from an RTX 3060 with driver 617.42 at 1080p (#49
[`GameForgeJS.Demos/examples/arcanist-arena-3d/README.md`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/arcanist-arena-3d/README.md) and `measurements.json`):

| Metric (p50 / p95 ms) | WebGL 2 | WebGPU |
| --- | ---: | ---: |
| GPU per frame | 3.524 / 3.878 | 3.580 / 3.695 |
| CPU pose + CPU skinning | 3.8 / 4.0 | 3.7 / 3.9 |
| CPU submission | 0.6 / 0.8 | 0.5 / 0.6 |
| Draws | 154 / 191 | 155 / 191 |

**CPU pose and skinning is the largest cost.** It takes about 23% of a 16.67 ms frame for one
actor, and it is shared by both backends. This motivates stage 1.

### What #52's sample report shows

The sample report is `report.json` from a SwiftShader run.

**Upload per frame.** WebGL uploads 721,056 B per frame, and WebGPU uploads 381,792 B.

- The pinned `ht_arcanist_f.glb` has 15,022 vertices, 23 joints and no morph targets.
- 15,022 × 48 B = 721,056 B exactly. WebGL re-uploads all four streams of a changed geometry:
  position 12 B, normal 12 B, UV 8 B and tangent 16 B (`WebGL3DRenderer.js:1815-1823`). The UVs
  never change.
- The #49 adapter writes only positions and normals, 24 B per vertex (#49
  [`GameForgeJS.Demos/examples/arcanist-arena-3d/webgpu.js:144-147`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/arcanist-arena-3d/webgpu.js#L144-L147)), plus uniforms.
- With GPU skinning, the per-frame upload of this actor would be the joint palette:
  23 × 64 B = 1,472 B.

**The WebGL ledger misses resources.** It reports 3 textures totalling exactly 11,184,810 B. That
is one 2048×1024 RGBA8 texture with mips. The 1024² shadow-map depth texture
(`WebGL3DRenderer.js:1783`, 4 MiB) and the default framebuffer are missing. The ledger only sees
resources created after `EnableProfiling` (#51 `RenderProfiler.js:244` onward). It cannot see the
canvas.

**GPU timings are not usable from this run.** The WebGL GPU scopes are `unavailable` because
SwiftShader has no `EXT_disjoint_timer_query_webgl2`. WebGPU's color-pass p50 of 183 ms is
software rasterization. Every decision below needs a real-GPU run (the RTX 3060 at minimum, plus
one integrated GPU).

### Prerequisites for all stages (P0)

- Merge #51 and #52.
- In #52, attach the ledger before the first render, so shadow and post targets are counted. Add
  the canvas's estimated default-framebuffer bytes (antialias × RGBA8 + depth) as a separate,
  explicitly estimated line.
- Run the fixture on the RTX 3060 and one integrated GPU. Store each `report.json` as the baseline
  (`--baseline`).

---

## 1. GPU deformation (P1 engine)

### 1.1 Current state

**GPU skinning (production path in Highland).**

- `GpuSkin` computes the joint palette on the CPU, inv(mesh world) × joint world × inverse bind
  (`src/3d/Animation/GpuSkin.js:44-56`).
- It keeps the geometry shared. It attaches `skinJoints` and `skinWeights` once per geometry
  (`GpuSkin.js:21-31`) and pads cull bounds by 0.5 (`GpuSkin.js:39`).
- It rejects morph targets (`GpuSkin.js:14`).
- The renderer uploads the palette as an RGBA32F texture, 4 × joints, on unit 15, once per pose
  version (`WebGL3DRenderer.js:1029-1057`, `JOINT_UNIT` at `:96`).
- The vertex shader blends four influences from `texelFetch` (`Shader/glsl/lib/gf_deform.glsl:6-15`,
  `:51-60`). `gfEmitVertex` applies it (`gf_vertex.glsl:25-33`).
- Skinning is a program variant (`VARIANT.skinned`, `WebGL3DRenderer.js:33-39`). It is applied in
  the shadow pass too (`SHADOW_FLAGS`, `:40`; `:1621`).
- Highland uses this path in production: `SkeletalAnimator(..., { skinning: 'gpu' })` in
  `HT3D src/components/UnitVisual.js:144` and `src/rendering/AmbientLife.js:102`.

**CPU skinning.**

- `CpuSkinDeformer` copies the geometry privately (`src/3d/Animation/CpuSkinDeformer.js:14-24`).
- It blends a matrix and inverts it per vertex per frame (`:38-71`), then calls `MarkUpdated`
  (`:70`), which bumps the single `Geometry3D.version` (`src/3d/Render3D/Mesh/Geometry3D.js:30-35`).
- The renderer then re-uploads every stream of that geometry, including UVs, into `STATIC_DRAW`
  buffers (`WebGL3DRenderer.js:1815-1823`, `:1892-1899`).
- The Arcanist example uses this path (#49 [`GameForgeJS.Demos/examples/arcanist-arena-3d/stage.js:173`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/arcanist-arena-3d/stage.js#L173)) because its
  face deltas are written into the deformer's private positions (#49 `face.js:17-53`).

**Morph targets (#50).**

- `ModelLoader` parses dense and sparse POSITION/NORMAL deltas, `mesh.weights` and
  `extras.targetNames` (#50 `src/3d/Assets/ModelLoader.js:191-232`).
- `MorphTargets.Blend` implements the morph-before-skin contract in bind space (#50
  `src/3d/Animation/MorphTargets.js:4-13`, `:52-89`).
- `CpuSkinDeformer` morphs, then skins (#50 `CpuSkinDeformer.js:48`, `:64`).
- `SkeletalAnimator` routes every part that has targets to the CPU, even with `skinning: "gpu"`
  (#50 `SkeletalAnimator.js:44-47`).
- Weights are deterministic on seek (#50 `:158-160`) and settable (`SetMorphWeight`, `:177`).
- `docs/morph-targets.md:65-75` states the gate: GPU morph+skin must be proven in color and depth
  before morphed meshes leave the CPU.

**Depth conventions.** Engine cameras produce OpenGL clip depth [-w, w].

- The #49 WebGPU code remaps it in the vertex shader: `(z + w) * 0.5` in #49
  `src/webgpu/index.js:12-13` and in #49 [`GameForgeJS.Demos/examples/arcanist-arena-3d/material.js:113-115`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/arcanist-arena-3d/material.js#L113-L115).
- The Arcanist WGSL `readShadow` maps to texture space with `* 0.5 + 0.5` and flips V,
  `vec2f(p.x, 1.0 - p.y)` (#49 `material.js:125`, `:128`). Mesh Studio repeats the flip (#49
  [`GameForgeJS.Demos/examples/mesh-studio-3d/material.js:146`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/mesh-studio-3d/material.js#L146)).
- The flip is in the shared material file, not in `webgpu.js`.
- WebGL's `readShadow` uses `texture()` on a depth texture with nine taps, without a comparison
  sampler (`gf_lights.glsl:39-65`). WGSL uses `textureLoad` with a manual compare.
- The light projection is written twice: `WebGL3DRenderer.js:1657-1706` and #49
  `arcanist-arena/webgpu.js:12-26`.

**WebGPU stream updates.**

- The engine pilot re-creates the vertex and index buffers whenever `geometry.version` changes. It
  destroys them and uploads again (#49 `src/webgpu/index.js:81-93`). That is an allocation per
  frame for any deformed mesh.
- The Arcanist adapter instead reuses buffers and calls `writeBuffer` (#49
  `arcanist-arena/webgpu.js:144-147`).

**Device loss.**

- The engine has no `webglcontextlost` / `webglcontextrestored` handling. The only reference is
  `isContextLost` in `src/3d/Window/Screen3D.js:125`.
- The WebGPU pilot exposes `device.lost` (#49 `src/webgpu/index.js:61`) but never recovers.

### 1.2 Options

#### A. Morph deltas: attributes or textures

**WebGL 2 limits.**

- `MAX_VERTEX_ATTRIBS` is at least 16. The renderer already uses locations 0–11 (`ATTRIBUTE`,
  `WebGL3DRenderer.js:12-24`), so only 12–15 are free.
- `MAX_VERTEX_TEXTURE_IMAGE_UNITS` is at least 16. The vertex stage uses one unit today, the
  palette.
- `MAX_COMBINED_TEXTURE_IMAGE_UNITS` is at least 32. Units 0–15 are taken by fragment properties,
  the shadow map and the palette (`:92-96`), so a morph texture can use unit 16 or higher.
- `MAX_TEXTURE_SIZE` is at least 2048, and `MAX_ARRAY_TEXTURE_LAYERS` is at least 256.

| Option | How | Limits | Trade-offs |
| --- | --- | --- | --- |
| A1. Attributes | Bind the K strongest active targets' ΔP (and ΔN) as attributes per draw | 4 free locations: 4 position-only targets, or 2 with normals | Fast and simple. Re-binds VAO pointers when the active set changes. Cannot hold a facial rig (blink L/R, brows, mouth, more than 4 at once). Can pop when the set changes. |
| A2. Delta texture (recommended for WebGL 2) | ΔP/ΔN in an RGBA16F (or RGBA32F) 2D array, layer = target, texel = vertex (`gl_VertexID`). Uniform list of up to N active (index, weight) pairs; the shader loops over them | One extra vertex texture unit. N is bounded by uniforms (16 pairs is trivial) | Any target count. Shared per geometry like `skinJoints`. Memory below. Per-vertex cost is O(active targets). |
| A3. Pre-pass (transform feedback on WebGL 2, compute on WebGPU) | Morph and skin once into an output stream, then every pass draws a plain stream | TF needs `RASTERIZER_DISCARD` and a buffer per instance. WebGL 2 has no indirect draws | Deforms once per frame instead of once per pass (shadow + color + reflection). Shadow/color identity is structural. Most complex, and adds state to lose on context loss. |

Memory for A2, using the Arcanist's 15,022 vertices:

| Targets | Streams | Format | Bytes |
| ---: | --- | --- | ---: |
| 16 | ΔP + ΔN | RGBA16F | 15,022 × 16 × 2 × 8 B = 3.67 MiB |
| 16 | ΔP + ΔN | RGBA32F | 7.33 MiB |
| 52 (ARKit-sized) | ΔP + ΔN | RGBA16F | 11.9 MiB |
| 52 | ΔP + ΔN | RGBA16F, compacted to the about 2,000 face vertices with an index remap | ≈ 1.6 MiB |

Half floats are precise enough for facial deltas. The ULP is about 6×10⁻⁵ m at 0.1 m.

#### B. Joint palette: uniform or texture

| Option | Capacity on WebGL 2 | Notes |
| --- | --- | --- |
| Uniform array | `MAX_VERTEX_UNIFORM_VECTORS` ≥ 256, so about 60 joints after other uniforms | Highland's Rig_Medium has 23 joints and fits. Many generic glTF rigs (60+ joints) do not. |
| UBO | `MAX_UNIFORM_BLOCK_SIZE` ≥ 16 KiB: 256 mat4, or 341 mat3x4 | Needs `std140` and UBO plumbing that the renderer does not have yet. It maps one-to-one to a WebGPU uniform buffer. |
| Texture (today) | 4 × joints texels, any count | Already works and is proven in production. Several actors' palettes can be rows of one texture, which makes skinned instancing possible later (§5). |

On WebGPU, use a `read-only-storage` buffer in the vertex stage, with one region per actor
(dynamic offset). That buffer is also the future skinned-instancing palette.

#### C. Clip depth convention

| Option | Notes |
| --- | --- |
| C1. Remap in every WGSL vertex shader (today) | Easy to forget. Every new WGSL vertex stage must repeat it. |
| C2. Projections built per backend (zero-to-one variants of `Mat4.perspective` / `orthographic`), and a shared `gfShadowUv()` helper that owns the V flip | One place for the convention. Allows reversed-Z later for precision. Shadow matrices come from one shared function instead of two copies. |

### 1.3 Recommendation

1. **Fix streams first.** Give `Geometry3D` per-stream dirty versions. WebGL then uploads only
   the streams that changed (positions and normals for skinning, plus tangents only when they
   are deformed). Make the WebGPU pilot reuse buffers, as the Arcanist adapter does. This is
   backend-neutral and changes nothing when unused.
2. **Generalize `GpuSkin` behind a palette provider.** It produces `{ palette, jointCount,
   version }` exactly as today. Keep the texture palette on WebGL 2 and use a storage buffer on
   WebGPU. Static meshes stay shared, as they are now: palettes live per skin instance, geometry
   attributes per geometry.
3. **Add GPU morph as a new, independent variant (`GF_MORPH`, option A2).** It applies
   `gfMorph(position, normal)` before `gfSkinMatrix()` inside `gfEmitVertex`, matching #50's
   contract. Delta textures are shared per geometry. The active target list (index, weight) is
   per instance. Opt in with `SkeletalAnimator(model, { skinning: "gpu", morph: "gpu" })`. The
   default `morph: "cpu"` keeps #50's routing.
4. **Defer A3 (deform once per frame).** Adopt it only if the #51 per-pass GPU times show that
   vertex deformation repeated across shadow, reflection and color is a meaningful share of GPU
   time with two or more actors.
5. **Adopt C2** for the WebGPU backend only. Leave WebGL matrices untouched.
6. **Add device-loss recovery as its own PR**, before any discussion of defaults.

### 1.4 PR breakdown

| PR | Scope | Effort | Depends on | Acceptance |
| --- | --- | :---: | --- | --- |
| D1 Geometry streams | Per-stream versions on `Geometry3D` (`MarkUpdated(streams?)`; no argument = all, as today). WebGL uploads only dirty streams. The `#49 src/webgpu` geometry cache reuses buffers with `writeBuffer` | S | #51 | Arcanist upload per frame drops from 721,056 B to ≤ 15,022 × 40 B (positions, normals, tangents). Pixel hash identical on all #52 captures. Ledger `peakBytes` unchanged on WebGL. No `createBuffer` per frame on WebGPU (ledger `buffers.created` flat after warm-up). |
| D2 Clip and shadow conventions (WebGPU only) | Zero-to-one projection helpers and one shared light-projection function. Use them in `src/webgpu` and the Arcanist adapter. One documented `gfShadowUv` in GLSL and WGSL | S | — | #52 parity unchanged (≤ 0.01 / 0.01%). WebGL shader sources byte-identical (string compare in a test). |
| D3 Palette provider | `GpuSkin` produces the palette through a provider; WebGL keeps the RGBA32F texture. A multi-row palette texture for N instances is available but unused by default | M | D1 | Highland's GPU-skinned units are pixel-identical (a HT3D capture via `tools/perf/capture-world.cjs` before and after). Generated skinned-shader source byte-identical. Second-actor test: two Arcanists, different clips, palettes independent, upload = 2 × 1,472 B. |
| D4 GPU morph (WebGL 2) | `GF_MORPH` variant in `gf_deform` / `gf_vertex`. RGBA16F delta array texture per geometry. Active-target uniforms. Applied in the shadow pass too (`SHADOW_FLAGS`). Opt-in `morph: "gpu"` | M/L | D3, #50 | Reuse #50's test list on the GPU: two targets blended at (0.5, 0.25); zero weights bitwise-equal to the unmorphed GPU skin; inverse binds after morph; normals renormalized; seek/reset determinism. Readback compared to the CPU reference within 1 level. Depth-pass check: the shadow map from GPU morph equals the CPU-morph shadow map within depth ε. Arcanist with face deltas converted in memory to `part.morphTargets` (no asset commit): `facialControl` ≥ 1% and parity with the CPU pilot ≤ 0.05 / 0.05%. |
| D5 WebGPU skin + morph | Storage-buffer palette and delta texture in WGSL, in the opt-in WebGPU backend and the Arcanist adapter | M | D2, D3, D4 | #52 parity GL GPU vs GPU GPU ≤ 0.01 / 0.01% on all five captures. Pose CPU, upload bytes, peak allocations, GPU shadow and color recorded for both backends against the CPU pilot run. |
| D6 Device loss | WebGL: listen for lost/restored, drop the GL-side caches (`geometryCache`, `skinTextures`, programs via `ContextPrograms`), rebuild on restore. WebGPU: on `device.lost`, re-request the device and rebuild pipelines and buffers from scene data | M | D3 | Fixture step using `WEBGL_lose_context.loseContext()` / `restoreContext()` and `device.destroy()` mid-run. The next capture is hash-identical to a capture without loss. No leaked resources (ledger live counts return to the pre-loss level). |
| D7 (conditional) Deform-once pre-pass | Transform feedback (WebGL 2) and compute (WebGPU) output streams | L | D4, D5 | Only if gated in (§1.6). Same tests as D4/D5, plus GPU time at least 15% lower with 2+ actors. |

### 1.5 Risks to the production/default path

- **`gf_deform.glsl`, `gf_vertex.glsl` and `#bindSkin` are live in Highland** through
  `skinning: 'gpu'`. A change to the `GF_SKINNED` code path reaches `/play` on the next sync.
  - Mitigation: `GF_MORPH` is a separate define, so `GF_SKINNED`-only programs compile from
    byte-identical source. Add a unit test that snapshots the generated skinned-variant source.
- **Program variants multiply** (skinned × instanced × morph × wind …). Shader compile time on
  first use is visible as a hitch. Count variants per scene in the fixture, and pre-warm morph
  programs only when a morph mesh exists.
- **Texture unit 16+.** Units above 15 are legal in WebGL 2 (combined ≥ 32), but this is the first
  use of one, so test ANGLE D3D11, Metal and mobile.
- **Cull padding.** Morph and skin push vertices beyond bind bounds. Keep `cullPadding`
  (`GpuSkin.js:39`) and add the per-target max-delta length.
- **Default selection.** `SkeletalAnimator.defaultSkinning` and the morph default stay
  unchanged. Changing them is a separate owner decision, taken after D5 and D6.

### 1.6 Measurements that gate the decisions (#51/#52)

These come from the RTX 3060 plus one integrated GPU, using `run-fixture.mjs --baseline`.

| Decision | Measurement |
| --- | --- |
| D1 done | `ledger.lastFrameUploadBytes` per capture, and `cpuMs.pose` p50/p95 |
| D4 vs D7 | #51 GPU `shadow` and `color` scopes with 1 and 2 actors, CPU morph vs GPU morph. If the deformation share across shadow + color exceeds about 15% of GPU p95 with 2 actors, schedule D7. |
| Morph format (RGBA16F vs 32F) | Mean RGB error of GPU vs CPU morph at blink and expression. If it stays ≤ 0.05 on 16F, keep 16F. |
| Default change (later) | All of D3–D6 green, CPU `pose` p95 reduced, peak allocations not worse, and parity within the agreed tolerances on both backends |

---

## 2. HDR (P2 engine)

### 2.1 Current state

**Display-referred shading.**

- Built-in shaders write lit color straight to an 8-bit target, with no exposure, tone map or
  encode: `standard.fs.glsl:235` and `gf_surface.glsl:78` (`outColor = gfFog(...)`).
- Textures upload as `RGBA` / `UNSIGNED_BYTE` with no sRGB decode (`Texture.js:108`), so albedo
  is effectively treated as linear.
- Light intensity is unitless (`Light.js:9-16`; the directional default is 1.8,
  `DirectionalLight.js:16`).
- The BRDF is Lambert plus Blinn-Phong, with a roughness-mapped exponent
  (`gf_lights.glsl:68-84`, `:78`).

**Targets.**

- The post target is single-sample RGBA8 plus a depth texture (`WebGL3DRenderer.js:1224-1258`).
  Enabling a post shader therefore drops antialiasing.
- The grading target is RGBA8. It is 4× MSAA (`renderbufferStorageMultisample`, RGBA8) when the
  canvas is antialiased and the scene draws straight into it (`:1296-1348`).
- The half-resolution planar reflection is RGBA8 (`:529-560`).
- The canvas itself is created with `antialias` (`:156`). When grading is on, the canvas's own
  multisampled buffer is presumably unused, since the frame is drawn offscreen and then graded
  with one triangle.

**Grading.** `ColorGrading` is an opt-in final pass (`Grading/ColorGrading.js:1-15`).

- It applies, in order: exposure × tint, lift/gain, gamma, saturation, contrast, vignette, a
  clamp to [0, 1] (`:61`), then the LUT.
- It assumes display-referred input.
- Highland turns grading on in every environment profile at `minQuality: 1`, with mild settings
  (for example `HT3D environments/hearthvale.gfenv.json`: contrast 1.06, saturation 1.12,
  lift 0.015, gamma 1.02, vignette 0.12).
- Highland uses no post shader.
- The profiler pass list therefore shows `grading: 1` and `post: 0` (#51 `RenderProfiler.js:20`).

**The #49 tone curve.**

- Every #49 example ends with the fitted ACES curve (Narkowicz:
  `x(2.51x+0.03)/(x(2.43x+0.59)+0.14)`), then `pow(1/2.2)`. It is applied in the material, not
  in a pass:
  - #49 `arcanist-arena/material.js:33-35`;
  - #49 `hdr-studio/shaders.js:119-122`;
  - #49 `mesh-studio/material.js:15-17`.
- Albedo is decoded with `pow(2.2)` (#49 `arcanist-arena/material.js:57`, `:140`).
- The output stays RGBA8 / `rgba8unorm` on both backends.

### 2.2 What #49's hdr-studio proves (and what it does not)

**Proven:**

- Parsing a Radiance RGBE HDRI (#49 `hdr-studio/assets.js:12-15`).
- A linear HDR mip chain sampled as RGBA16F / `HALF_FLOAT` on WebGL 2 (#49 `renderers.js:40`)
  and as `rgba16float` on WebGPU (`:125-129`). Sampling half-float textures is core WebGL 2 with
  no extension.
- The same ACES-fit curve in GLSL and WGSL.
- Parity: 0.043/255 mean error and 0.112% of pixels above 3 levels. The maximum single-channel
  difference is 229/255, so there are isolated outliers, presumably at sampling and derivative
  edges.
- GPU p50 of 1.869 ms (WebGL) and 1.999 ms (WebGPU) per draw at 1080p.

**Not proven:**

- Rendering *into* a float target (that needs `EXT_color_buffer_float` on WebGL 2).
- MSAA on float targets.
- Exposure control, bloom, or a separate tone-map pass.
- Integration with the engine's mesh/material pipeline. Its own README says the general mesh and
  material pipelines "still need a parity test".

Mesh Studio does use the engine renderer for 4K PBR with the HDR environment. However, it uploads
its textures with raw GL calls outside `Texture`, and tone maps inside its `ShaderMaterial`
(#49 `mesh-studio/studio.js:69-90`).

### 2.3 Options

#### Intermediate format

| Option | WebGL 2 | WebGPU | Bytes/px | Notes |
| --- | --- | --- | ---: | --- |
| RGBA16F (recommended) | Renderable only with `EXT_color_buffer_float`. Some mobile WebGL 2 implementations expose `EXT_color_buffer_half_float` instead, which also makes RGBA16F renderable. Blending of 16F is allowed with either. | Core, renderable, blendable, multisample | 8 | Alpha is kept for transparents and VFX. Check MSAA sample counts with `getInternalformatParameter(RENDERBUFFER, RGBA16F, SAMPLES)`. |
| R11F_G11F_B10F | Renderable only with `EXT_color_buffer_float` | Needs the `rg11b10ufloat-renderable` feature | 4 | Half the bandwidth, no alpha, lower blue precision. A later optimization once measured. |
| RGBA8 plus in-material tone map (today's #49 approach) | Core | Core | 4 | No bloom from values above 1. Grading after a curve. This is the fallback. |
| RGBM / LogLuv in RGBA8 | Core | Core | 4 | Breaks hardware blending (transparents, particles). Rejected. |

**Fallback.** When neither extension is present, `hdr: true` silently resolves to the current
LDR path. It reports `stats.hdr = "unavailable"` and a one-time warning. It never fails a frame.

#### Output transform

| Option | Notes |
| --- | --- |
| `"aces-fit-gamma22"` (recommended first) | The exact #49 curve and `pow(1/2.2)`. Pixel continuity with the pilot captures, so the Arcanist baseline stays comparable. |
| `"aces-fit-srgb"` | The same curve with the piecewise sRGB OETF. Correct for an sRGB display. Shifts dark tones slightly against the pilot. Offer it after the baseline is re-captured. |
| `"none"` | Clamp. Used by HDR-container mode (below). |

**Exposure.** In HDR mode, exposure is a scalar applied in scene-linear space before the curve:
`renderer.exposure`, or `scene.exposure` driven by the environment profile. `ColorGrading.exposure`
keeps its current display-referred meaning.

#### Antialiasing with HDR

- **WebGL 2 cannot sample a multisampled renderbuffer.** MSAA resolves only through
  `blitFramebuffer`, so a tone-map-aware resolve is impossible there. Bright edges alias after the
  curve.
- **WebGPU can** (`texture_multisampled_2d`).

| Option | Memory at 1080p | Notes |
| --- | --- | --- |
| 4× MSAA on RGBA16F, blit resolve (recommended default when HDR is on) | 63.3 MiB color + 31.6 MiB depth | Matches today's edge quality on geometry. Some high-contrast edge artifacts on WebGL 2. |
| FXAA on the LDR output | +7.9 MiB (one LDR target) | One pass, about 0.2–0.5 ms at 1080p (estimate; measure). Softens textures. Good for low presets, and as the fallback when float MSAA samples are 0. |
| SMAA | +7.9 MiB plus area/search lookup tables | Three passes, better edges. Its lookup tables must ship as data or be generated in code to stay zero-dependency. Only if FXAA fails the silhouette test. |
| TAA | History buffer plus motion vectors | Deferred (owner constraint). |

### 2.4 Memory and bandwidth at 1080p

A 1920 × 1080 frame is 2,073,600 px. Byte sizes are exact. Bandwidth is upper-bound arithmetic
(one write per pixel, no overdraw, before framebuffer compression). The fixture must replace the
estimates with measurements.

| Target | Size |
| --- | ---: |
| RGBA8 / DEPTH24 (4 B) | 7.91 MiB |
| RGBA16F | 15.82 MiB |
| 4× MSAA RGBA8, or 4× DEPTH24 | 31.64 MiB |
| 4× MSAA RGBA16F | 63.28 MiB |
| Bloom chain, RGBA16F from half resolution (960×540 × 4/3) | 5.27 MiB |

| Configuration | Offscreen target memory | Color traffic per frame | At 60 Hz |
| --- | ---: | ---: | ---: |
| Today, graded and antialiased (Highland): 4× RGBA8 + 4× depth + RGBA8 resolve | 71.2 MiB | ≈ 87 MiB | ≈ 5.1 GiB/s |
| HDR + 4× MSAA + bloom + LDR target | 124.0 MiB (+52.7) | ≈ 212 MiB | ≈ 12.4 GiB/s |
| HDR without MSAA + FXAA + bloom, tone map and grading fused in one pass | 36.9 MiB (−34.3) | ≈ 90 MiB | ≈ 5.3 GiB/s |

The extra traffic in the MSAA configuration is about 3.5% of an RTX 3060's 360 GB/s. It could
be about 15–25% of an integrated GPU's bandwidth, so HDR should be off by default at low quality.

### 2.5 How Highland's post and grading map onto HDR

Today the order is: scene → (`post` shader) → `grading` → canvas (`WebGL3DRenderer.js:320-321`).

With HDR on, the order becomes:

1. Scene, linear, RGBA16F (MSAA).
2. Resolve.
3. `post` shaders that declare `input: "linear"` (new).
4. Bloom.
5. Output transform (exposure, curve, encode).
6. `post` shaders without the declaration (display-referred, as today).
7. `ColorGrading`, unchanged: still display-referred, still clamped and LUT-ed.
8. Canvas.

Grading stays after the curve, so Highland's `gfenv` grading values keep their meaning.

**Keeping today's look identical with HDR off.** `hdr` is false by default. With it off, no new
targets are allocated and no new passes run. Shader sources are unchanged, and the grade and post
targets keep their exact formats and sample counts. The fixture checks this: pixel hash per
capture, ledger bytes, and #51 pass counts identical to the pre-PR baseline.

**HDR on is not look-preserving by design.** Linear shading needs sRGB-decoded albedo and
recalibrated light intensities. To separate "new container" from "new look", the first HDR PR
ships **HDR-container mode**:

- RGBA16F target, existing shaders unchanged, output transform `"none"`;
- the result equals today within 8-bit rounding (expected parity ≤ 0.01 mean against HDR off);
- it already enables bloom from emissive values above 1.

The linear workflow (sRGB textures and a tone curve) is a separate opt-in per material, model or
scene (§4).

### 2.6 Shadow parity, contact shadows and silhouettes

- **Shadows.** Share one PCF definition in GLSL and WGSL: comparison samplers
  (`sampler2DShadow` / `sampler_comparison`), the same 3×3 kernel, bias and texel-snapped fitted
  projection (`WebGL3DRenderer.js:1657-1706`), through the D2 helper.
- **Contact shadows.** The engine has none. The shadow map's fit gives contact only at near
  range. hdr-studio's "soft contact shadows" are traced in its example shader. Offer an optional
  screen-space contact-shadow pass that reads the depth texture the post target already has
  (`:1246`). It needs measurement before any preset enables it.
- **Stable silhouettes.** These depend on AA (above) and on deterministic shadow fitting.
  Both are covered by the fixture's seek-determinism check.

### 2.7 PR breakdown

| PR | Scope | Effort | Depends on | Acceptance |
| --- | --- | :---: | --- | --- |
| H1 Typed lights and target descriptors | Document intensity semantics (`unit: "legacy"`, default, vs `"linear"`). A render-target descriptor `{ format, samples, scale, colorSpace }` used by post, grade and reflection. No behaviour change | S/M | #51 | Hash-identical captures, ledger and pass counts with defaults. Unit tests for descriptors. |
| H2 HDR container | `WebGL3DRenderer({ hdr: true })`: extension probe, RGBA16F (MSAA) scene target, resolve, output transform `"none"`, LDR fallback, `stats.hdr`. Same in the opt-in WebGPU backend | M | H1 | HDR off: identical. HDR on in container mode: ≤ 0.01 / 0.01% against HDR off on all captures. Fallback path tested by stubbing `getExtension` to null. Ledger shows exactly the planned targets. |
| H3 Exposure and output transform | `exposure`, `outputTransform: "aces-fit-gamma22" \| "aces-fit-srgb" \| "none"`; tone map fused with grading when both are on | M | H2, M1 | Material chart plus two Arcanist frames: ≤ 0.05 / 0.05% against the #49 in-material curve (same constants), on both backends. Highlight detail: the share of channels at 255 in the cast frame does not exceed the pilot's. |
| H4 Shadow parity | Shared PCF and comparison samplers, one fitted light projection | M | D2 | #52 parity on all captures ≤ 0.01 / 0.01%. Wide shot included. |
| H5 Bloom | Dual-filter mip chain on RGBA16F; threshold and intensity | M | H2 | GPU p95 cost recorded. Off = identical. A cast frame with emissive motes shows the expected bloom on both backends within parity tolerance. |
| H6 AA options | `aa: "msaa" \| "fxaa" \| "none"` in HDR mode; FXAA as an LDR pass | S/M | H2 | Silhouette stability: the wide and cast frames pass parity. Pixels above 3 at edges reported. |
| H7 (optional) Contact shadows | Screen-space short ray against depth | M | H2, H4 | Contact visible at the Arcanist's feet and staff. GPU p95 cost ≤ the agreed budget. |

DoF, motion vectors, TAA and volumetrics stay deferred, as the owner asked.

### 2.8 Risks to the production/default path

- **Reaching `/play` by accident.** Highland gets the new code on sync, but only `hdr: true`
  activates it. Highland does not construct the renderer with new options.
- **Fused tone map and grading pass.** This must not replace the existing grading program when
  HDR is off. Keep `#gradingProgram` (`:1390`) untouched in that path.
- **Extension probing.** Calling `getExtension("EXT_color_buffer_float")` is harmless, but only
  probe when `hdr` is requested, so that the GL state of default users is unchanged.
- **Memory on low-end devices.** The MSAA configuration adds 52.7 MiB. Tie it to quality presets
  in the game, never to engine defaults.

### 2.9 Measurements that gate the decisions (#51/#52)

| Decision | Measurement |
| --- | --- |
| RGBA16F vs R11G11B10F | #51 GPU `color` + `post` + `grading` p95 with each format on the integrated GPU, and ledger bytes |
| MSAA vs FXAA default when HDR is on | Parity on the wide shot (edges), GPU p95, and ledger target bytes |
| Bloom cost and budget | #51 `post` scope p95 at 1080p on the RTX 3060 and the integrated GPU |
| Whether HDR is offered at all on low quality | Upload, peak allocation and GPU p95 deltas on the integrated GPU |

The handoff asks for target memory. It comes from the ledger: H1 must register named targets,
so the report can list `targets: { sceneHdr, resolve, bloom, ldr }` with their bytes.

---

## 3. Editor authoring (P2 Editor)

### 3.1 Current state (GameForgeJsEditor `main`)

**Plugin API "1"** (`Editor src/editor/plugins/plugin-api.js:1-32`):

- panels, commands, inspector and scene sections;
- files: read; `write(path, text)` takes **text only** (`:203-214`);
- validation, events and documents (`:305-328`);
- `api.scene` with previews, gizmos and tools (`:263-298`);
- capability flags `documents, assetUrl, moduleUrl, documentDraft, sceneSections, imageNames,
  environmentPreview, gizmos, contentValidators` (`:356`; `docs/PLUGINS.md:108`).

**Document kinds.** `DOCUMENT_KINDS` covers `ui-theme`, `texture-atlas`, `environment` and `vfx`
(`Editor src/editor/core/asset-documents.js:24-29`). Kinds are recognised by their `schema`
(`:46-54`). Validators come from the engine (decision D1, `:87-120`). An unknown major version
opens read-only (D3).

**Patchers.**

- `patchJsonText` keeps unknown keys, key order, number literals and layout
  (`Editor src/editor/core/json-document.js:1-17`).
- `patchJsExport` does the same for JS data modules (`js-literal.js:313`).
- Scene and JSON saves go through it (`desktop-bridge.js:133-151`; `editor3d.js:3785-3787`).
- The scene format keeps what the editor does not show: layers, settings, node extras and key
  order (`scene-format.js:285`).

**Preview hosts.** There are four separate implementations:

- `api.ui.createPreview`, which is `PreviewViewport`. It has its own WebGL context
  (`Editor src/editor/3d/preview-viewport.js:35`) and fixed preview lights (`:5-9`, `:52`). The
  camera is **orbit only**: each frame overwrites position and target (`:95-99`). There is no
  access to actors, animators or morph weights.
- Scene previews (`api.scene.registerPreview`) give actors with skeletal clips
  (`preview-actors.js:7-16`) but no morph weights.
- The VFX editor's own WebGL view has its own transport: play, pause, scrub, deterministic seek
  (`Editor src/plugins/vfx-editor/preview.js:1-5`, `:187-189`; `index.js:314-316`).
- Highland Characters runs the game's `UnitVisual` in a frame with the game's import map
  (`Editor src/plugins/highland-characters/preview.js:1-9`).
- The Environment editor has a 2D preview and drives the viewport's time scrubber through
  `api.scene.environment` (`environment-editor/index.js:150`).

**Gaps found earlier, confirmed:**

- **No shared undo.** `SceneHistory` covers only the 3D view's scripted edits (terrain, grid)
  (`Editor src/editor/3d/scene-history.js:1-6`). Inspector edits are not undo steps
  (`docs/acceptance-desktop-checklist.md:71`). Plugins roll their own, for example the atlas
  editor (`atlas-editor/index.js:167-186`).
- **No shared timeline core.** VFX has its own scrub. `AnimationPlayer` previews play clips
  (`systems-preview.js:240`) but cannot scrub.
- **No binary writes from plugins.** The desktop bridge has `writeBinary` (`desktop-bridge.js:186`),
  but the plugin API exposes only text.

**Camera.** The scene camera is `settings.camera` (`scene-format.js:233`; `editor3d.js:780-850`).
There is no notion of named camera marks.

**Engine animation.**

- `AnimationPlayer` clips have tracks with `[[time, value]]` keys, linear/smooth/step
  interpolation, events, and `clip` tracks that start skeletal clips
  (`src/core/Animation/AnimationPlayer.js:6-20`, `:206-214`).
- Targets bind position, rotation, scale, color, opacity or any field
  (`src/core/Scene/Targets.js:51-78`).
- There is no morph, camera-lens or light binding.
- There is no `gameforge.anim/1` reader yet.

**Play.** "Play this scene" builds the game URL from `playScene` (`Editor src/editor/core/play-scene.js:1-14`).

### 3.2 Data format options

The owner's decision: dense clips stay in GLB (glTF `weights` channels, read by #50), and JSON
`gameforge.anim/1` holds adjustments and events on top.

| Option | For | Against |
| --- | --- | --- |
| F1. Extend gfscene `AnimationPlayer` clips with new properties | No new file kind. Plays through `SceneSystems` today | Clips live inside a scene node's component as a `json` field. Shots are not reusable across scenes, and big curves bloat scene diffs. Puts Poço Lunar choreography inside scene documents. |
| F2. `gameforge.anim/1` documents (recommended) referenced by `AnimationPlayer` | A reusable, reviewable file with a `schema` (fits `DOCUMENT_KINDS` and engine-side validation per D1). The same key and interpolation semantics as `AnimationPlayer`, so the player can run it | One more document family, and a reference field in `AnimationPlayer` (additive). |
| F3. A separate `gameforge.sequence/1` shot document composing several anim docs, scenes and cameras | Good for multi-shot cutscenes | Premature for one shot. Design it after a second shot exists. |

Recommended `gameforge.anim/1` shape. It is additive, and unknown fields are preserved by
`patchJsonText`.

```json
{
  "schema": "gameforge.anim/1",
  "name": "poco-lunar-closeup",
  "duration": 12,
  "bindings": {
    "hero": { "node": "arcanist" },
    "cam":  { "camera": "main" },
    "key":  { "node": "key_light" }
  },
  "marks": {
    "colonnade": { "eye": [0, 1.6, 9], "aim": [0, 1.2, 0], "fov": 38 },
    "face":      { "eye": [0.3, 1.62, 0.9], "aim": [0, 1.58, 0], "fov": 24 }
  },
  "tracks": [
    { "target": "cam",  "property": "mark", "interpolation": "smooth", "keys": [[0, "colonnade"], [4.8, "face"]] },
    { "target": "hero", "property": "morph.Blink", "mode": "add", "interpolation": "smooth", "keys": [[5.3, 0], [5.47, 1], [5.62, 0]] },
    { "target": "key",  "property": "intensity", "keys": [[0, 2.2], [9.15, 3.0]] }
  ],
  "clips":  [{ "target": "hero", "at": 0, "model": "Rig_Medium_CombatRanged", "clip": "Ranged_Magic_Spellcasting" }],
  "events": [{ "at": 9.15, "name": "cast" }]
}
```

- **Facial channels.**
  - Dense facial animation stays in the GLB as glTF `weights` channels. #50 plays it, with clip
    precedence (#50 `docs/morph-targets.md:59-63`).
  - `anim/1` `morph.<target>` tracks are adjustments with `mode: "add"` (offset on top of the
    clip, the default) or `"override"`.
  - They are applied after the GLB sample, through `SetMorphWeight`-like plumbing, at the same
    point in `Seek`, so seeking stays deterministic.
- **Camera marks** are named `{ eye, aim, fov }` entries. The camera track interpolates between
  them. This mirrors #49 `arcanist-arena/stage.js:135-150`, but as data.
- **Lights and materials** bind to existing scene nodes (`components.Light`, `components.Material`).
  Their static values are still edited in the inspector, and the anim document only animates them.
- **Location.** The Poço Lunar shot lives in Highland data, for example
  `HT3D shots/poco-lunar.anim.json`, registered in `resources.json`. The engine and the Editor
  ship only the reader and the generic plugin.

### 3.3 Mapping onto the plugin API

| Need | Today | Proposal |
| --- | --- | --- |
| Edit the anim doc as a document (dirty, save, draft) | `api.documents.register` (`plugin-api.js:305-328`) | Use it as is. Add an `anim` entry to `DOCUMENT_KINDS` with the engine's `AnimDocument.Validate` (D1). |
| Preview the exact shot | `createPreview` is orbit-only, without animators | **Preview host v2** (capability `previewShot`): `setCamera({eye, aim, fov})` and `camera: "fixed"`; `lights` passthrough (`SetDocument` already accepts `lights`, `:52`); `actor(id)` returns `{ seek(t), setMorphWeight(name, w), play(clip) }` backed by the engine `SkeletalAnimator`. A shared host for VFX, environment and character previews to adopt later. |
| Scrub and play | VFX-private scrub | **Timeline core** (`api.timeline.create({ duration, onSeek, markers })`), a reusable transport with deterministic seek, extracted from the VFX editor. Capability `timeline`. |
| Undo across inspector, plugin and anim edits | 3D scripted edits only | **Shared history** (`api.history.record({ label, undo, redo, merge })`, generalizing `SceneHistory`). Plugins' private stacks migrate later. Capability `history`. |
| Binary writes | Text only | **Not needed for this stage.** Facial adjustments are JSON, and GLB clips are authored in Blender. Defer `api.files.writeBinary` until a binary format must be written. |
| Validation | Content validators | An anim doc's bindings must resolve to scene nodes and model targets. A warning for unknown morph names (via `GetMorphTargets`, #50 `docs/morph-targets.md:51`). |
| Play in the game | `playScene` URL template | Add a `{shot}` placeholder (additive). Highland reads `?shot=` in dev mode. |

### 3.4 PR breakdown

| PR | Repo | Scope | Effort | Depends on | Acceptance |
| --- | --- | --- | :---: | --- | --- |
| EN1 `gameforge.anim/1` runtime | Engine | `AnimDocument` (Validate, Load), `AnimationPlayer` `clips: [{ ref }]` (additive), bindings `morph.*`, `mark`, light `intensity`/`color`, material properties | M | #50 | Deterministic seek: the same t gives the same weights, camera and lights regardless of history. Unknown fields ignored. Existing `AnimationPlayer` scenes unchanged (SceneDocument round-trip test). |
| E1 `anim` document kind | Editor | `DOCUMENT_KINDS.anim` and validator wiring | S | EN1 | Unknown-major files open read-only. Unknown keys survive save byte-for-byte (`patchJsonText` test). |
| E2 Preview host v2 | Editor | Fixed camera, lights, actor handles with seek and morph, capability flag | M | EN1 | Existing `createPreview` callers (Spell Studio, Map Templates) behave identically (snapshot tests). A new test previews a generated morph fixture at fixed t. |
| E3 Timeline core | Editor | Shared transport component; VFX editor migrated to it | M | — | VFX smoke (`scripts/smoke-vfx.mjs`) unchanged, and the scrub is deterministic. |
| E4 Shared history | Editor | `api.history` and inspector edits as steps | M | — | Undo and redo across an inspector edit and a plugin edit. A stale history is dropped as today (`scene-history.js:1-6`). |
| E5 Shot authoring plugin | Editor | A generic built-in plugin: camera marks (capture from the viewport), facial channel curves (morph names from the model), light and material tracks, timeline, preview | M/L | E1–E4 | **Handoff acceptance:** author an expression, adjust a key light, save, close, reopen and play the exact shot in the desktop Editor and in the game. The fixture compares the game capture with the Editor preview capture at 5.47 s and 6.75 s (≤ 0.05 / 0.05% on the same backend). |
| E6 Round-trip guard | Editor | Tests that open, save and diff every HT3D scene and gfenv/vfx document untouched | S | — | Byte-identical files. The anim doc with unknown fields keeps them. |

### 3.5 Risks to the production/default path

- **Engine `AnimationPlayer` changes ship to `/play`.** The `ref` field and new bindings must be
  additive, and scenes without them must take the exact current code path.
  `SceneComponents.AnimationPlayer` defaults are unchanged (`src/core/Scene/SceneComponents.js:119-130`).
- **Editor-only changes do not reach `/play`.** They can still corrupt scene files, which E6
  guards against.
- **Preview contexts.** Each preview owns a WebGL context, and contexts are released on dispose
  (`preview-viewport.js:130-137`). A timeline that keeps several previews alive must stay under
  the browser's limit of about 16 contexts.

### 3.6 Measurements that gate the decisions (#51/#52)

- Run the fixture's `facialControl` and determinism checks against the **game** build and the
  **Editor preview** for the authored shot. Both must pass before E5 is called done.
- Preview CPU pose time with GPU morph (D4) against CPU morph. This decides whether the Editor
  preview uses `morph: "gpu"`.

---

## 4. PBR materials

### 4.1 Current state

**`StandardMaterial`** (`src/3d/Render3D/Material/StandardMaterial.js:47-65`):

- albedo, normal, roughness, AO, packed ORM, height and emissive maps;
- roughness, metallic, UV scale, vertex colors, alpha test and wind.

**BRDF.** Lambert plus Blinn-Phong with a roughness-mapped exponent and F0 = 0.04
(`gf_lights.glsl:68-84`). There is no image-based lighting in the standard material.

**glTF import.**

- Metallic-roughness, normal, occlusion and emissive textures are read
  (`src/3d/Assets/ModelLoader.js:254-259`).
- They map to `ormMap` when occlusion and metallic-roughness share the same image
  (`src/3d/Model/ModelMeshFactory.js:73-97`).
- Textures are created with glTF sampler settings and no color-space information (`:103-119`).

**Textures.**

- Upload is RGBA8 with no sRGB internal format (`Texture.js:108`).
- `generateMipmap` is used (`:114-115`) and anisotropy is configurable (`:7-27`).
- There are no explicit mip uploads and no compressed formats.

**Shader assets.** `gameforge.shader/1` has domains `surface`, `unlit` and `post`, and GLSL only
(`src/3d/Render3D/Shader/ShaderAsset.js:6-11`, `:25`, `:61-71`).

### 4.2 What Mesh Studio proves (#49, RTX 3060, 1080p)

**Workload:**

- 4K albedo, normal and packed AO/roughness/metallic maps (Poly Haven Metal Plate 02, CC0);
- a 2048×1024 HDR environment as a linear RGBA16F mip chain;
- a 2048² shadow map, half-resolution planar reflection and instancing;
- engine objects (`Scene3D`, `ShaderMaterial` of domain `surface`, `InstancedMesh`) on WebGL, and
  an example WebGPU adapter.

**Results:**

- Parity at the fixed pose: 0.004 (spheres), 0.004 (cubes) and 0.006 (swarm) mean RGB error, and
  0.009%, 0.005% and 0.020% of pixels above 3 levels.
- Seven draws per scene on both backends.
- 384-instance swarm GPU p50/p95: 1.111 / 1.413 ms on WebGL, 1.081 / 1.158 ms on WebGPU.

**Workarounds:** textures go in as raw GL textures with explicit mip levels
(#49 `mesh-studio/studio.js:69-90`). The BRDF, environment sampling and tone curve are local to
the example (#49 `mesh-studio/material.js`). Its README lists what remains: the full
StandardMaterial on WebGPU, arbitrary ShaderMaterials, skinning, and the render queue.

material-studio's README estimates 1–2 days for a material reference, 3–7 days for showcase
quality (prefiltered IBL, filmic) and 1–3 weeks for WebGPU parity.

### 4.3 Gaps

- A microfacet BRDF (GGX, Smith, Schlick) shared by GLSL and WGSL.
- Color-space metadata on `Texture`: sRGB for base color and emissive, linear for data maps.
- Prefiltered specular, diffuse irradiance and a BRDF integration LUT. Today rough reflections
  use a plain mip chain as an approximation.
- Explicit mip upload, and compressed textures.
- glTF tangent and normal-map conventions verified on the target asset. The handoff lists this
  under Materials.

### 4.4 Texture budgets at 4K

| Format | 4096² level 0 | With mips | Mesh Studio set (3 maps) |
| --- | ---: | ---: | ---: |
| RGBA8 / SRGB8_ALPHA8 | 64 MiB | 85.3 MiB | 256 MiB |
| BC7 / ASTC 4×4 (1 B/texel) | 16 MiB | 21.3 MiB | 64 MiB |
| BC1 / ETC2 RGB (0.5 B/texel) | 8 MiB | 10.7 MiB | — |
| HDR environment 2048×1024 RGBA16F | 16 MiB | 21.3 MiB | — |

For comparison, the Arcanist uses one 2048×1024 albedo, 10.7 MiB with mips (#52 ledger).
Highland characters use palette materials whose texels are grey shading
(`HT3D art-src/characters/PIPELINE.md:65-81`).

**Compressed textures and the zero-dependency rule.**

- KTX2 with Basis supercompression needs the Basis transcoder (WASM/JS). That is a runtime
  dependency.
- Options:
  - (a) KTX2 containers with **no supercompression**, holding per-format payloads (BC7, ASTC,
    ETC2). The loader is a small pure-JS parser. Formats are chosen by
    `WEBGL_compressed_texture_*` support, with a PNG fallback. Multiple variants cost disk space,
    not runtime code.
  - (b) An optional `src/addons/basis` that vendors the transcoder. Opt-in, and outside core.
  - (c) Stay with PNG/JPEG and cap sizes.
- **Recommendation:** (c) now, with 2K maximum for characters and 4K only for hero close-up
  maps. Then (a) when the ledger shows texture memory above the agreed budget.

### 4.5 Options and recommendation

| Option | Notes |
| --- | --- |
| P1. `StandardMaterial({ brdf: "ggx" })` plus a `GF_PBR` variant (recommended) | Default `brdf: "legacy"` keeps the current program. glTF import opts in with `ModelLoader.Load(path, { materials: "pbr" })`. |
| P2. A new `PbrMaterial` type | Cleaner API, but duplicates the queue, shadow, instancing and skin variants. |
| P3. `gf_brdf.glsl` include for gfshader assets only | Needed anyway for custom shaders. On its own it leaves glTF import legacy. |

**Recommendation:** P3 as the base include, and P1 on top of it. sRGB uses `SRGB8_ALPHA8`, which
is filterable and supports `generateMipmap` in WebGL 2, through `Texture({ colorSpace: "srgb" })`.
The default leaves `colorSpace` unset, which keeps today's upload. Prefiltered IBL builds on
hdr-studio's RGBE loader.

### 4.6 PR breakdown

| PR | Scope | Effort | Depends on | Acceptance |
| --- | --- | :---: | --- | --- |
| M1 Texture color space and mips | `colorSpace`, `SRGB8_ALPHA8` upload, explicit mip levels, ledger-visible | S | #51 | Defaults identical (hash and ledger). An sRGB ramp test texture decodes within 1 level of the analytic value. |
| M2 `gf_brdf` and `brdf: "ggx"` | GGX/Smith/Schlick in GLSL (and WGSL in the WebGPU backend); `GF_PBR` variant | M | M1, H3 | Material chart (generated spheres, roughness × metallic grid) matches Mesh Studio's surface expression within 0.05 / 0.05% (same maps, same lights). Legacy materials identical. |
| M3 glTF PBR import opt-in | `materials: "pbr"` sets color spaces and `brdf` | S | M2 | A generated glTF with known factors renders the expected chart. The default import is unchanged. |
| M4 Prefiltered IBL | RGBE loader, specular prefilter, irradiance, BRDF LUT (generated in code) | M/L | M2, H2 | hdr-studio scene re-rendered through the engine within its documented parity (≤ 0.05 mean; the 229-level outliers explained or removed). |
| M5 KTX2 (no supercompression) | Pure-JS container parser and per-format selection | M | M1 | Generated KTX2 fixtures for BC7, ASTC and ETC2 decode on supporting devices, with PNG fallback elsewhere. |

### 4.7 Risks and gating measurements

- **Risks.** Default material programs and the upload path are shared by all of Highland. Every
  new path is keyed on an explicit option, and the generated legacy program source is
  snapshot-tested.
- **Gates.**
  - Ledger texture bytes and upload bytes per asset set.
  - #51 `color` GPU p95 for `legacy` vs `ggx` on the Arcanist frames.
  - Parity of the material chart on both backends.

---

## 5. Instancing, GPU frustum culling and LOD

### 5.1 Current state

**`InstancedMesh`** (`src/3d/Render3D/Mesh/InstancedMesh.js:22-31`, `:41`, `:49-55`, `:88-91`):

- per-instance matrix and color, `count` of `capacity`, grows by doubling;
- `MarkUpdated` bumps `version`.

**Upload.** The renderer uploads both instance streams as `DYNAMIC_DRAW`, with `bufferSubData`
for the first `count` on each version change (`WebGL3DRenderer.js:1058-1112`).

**Culling** is per batch. A whole `InstancedMesh` is tested with the AABB of all its instances
(`RenderQueue3D.js:53-56`). There is no per-instance culling, no LOD, and no instanced skinning.
Highland's batchers explicitly skip skinned meshes (`HT3D src/rendering/DressingBatches.js:175`).

**Highland already batches in the game, not the engine:**

- `MergeStaticDressing`, `MergeModelInstances` and `MergeNodeParts`
  (`HT3D src/rendering/DressingBatches.js:202-249`);
- portal parts (`PortalBatches.js:72`);
- flower beds (`FlowerBeds.js:113`);
- the terrain overlay (`TerrainView.js:52-72`);
- a townsperson's parts merged into one skinned mesh (commit `13a3660`).

**Highland scenes.**

- 39 scenes. The largest, `hearthvale.gfscene.json`, has 1,060 nodes: 713 tiles,
  159 structures, 147 dressing, 14 flower beds, 5 portals, 5 NPCs and 2 vendors.
- About 69 of its nodes are `forest-tree-*` models.
- No draw counts are recorded in the repository. `HT3D tools/perf/profile-draws.cjs` produces them
  per pass and per source.
- The character-select proposal budgets 12 draws or fewer per hero, and 40 or fewer in total
  (`HT3D docs/proposals/CHARACTER-SELECT.md:280`).

### 5.2 What the swarm proves (#49 Mesh Studio, 4,096 instances, RTX 3060)

| Mode | GPU p50 / p95 ms | Draws |
| --- | ---: | ---: |
| WebGL 2 baseline | 3.711 / 4.022 | 7 |
| WebGPU baseline | 3.801 / 3.878 | 7 |
| WebGPU culling | 2.217 / 2.469 | 7 |
| WebGPU LOD | 1.562 / 2.687 | 13 |
| WebGPU culling + LOD | 1.136 / 1.868 | 13 |

- Culling plus LOD cut WebGPU median GPU time by 70.1%.
- Compute classification: six inward planes per pass, then compaction to three LOD bins through
  `atomicAdd`, then `drawIndexedIndirect` (#49 `mesh-studio/visibility.js:26-50`;
  `webgpu.js:199-206`).
- LOD switches at fixed distances of 11 and 24 from the **main** camera, for every pass.
- The swarm uses sphere bounds only. There is no occlusion and no hysteresis.
- Parity with culling alone: 0.008 mean RGB error and 0.024% of pixels above 3 levels.
- `atomicAdd` compaction makes instance order nondeterministic. That is harmless for opaque
  geometry, but it rules the path out for sorted transparents.

### 5.3 Options

**Culling on WebGL 2**, which has no compute and no indirect draws:

| Option | Notes |
| --- | --- |
| CPU per-instance culling and compaction into the dynamic buffer (recommended) | Sphere tests per instance, ideally hierarchical by spatial cell. JS cost for 4,096 instances is roughly 0.05–0.1 ms (estimate). Upload is only the survivors. Deterministic order. |
| Transform feedback culling | Writes the survivors, but the count needs a query read back (a stall or a frame of latency) because WebGL 2 has no indirect draws. Not worth it. |
| Occlusion queries (`ANY_SAMPLES_PASSED_CONSERVATIVE`) | Asynchronous with a frame of latency. Only useful for large occluders such as buildings and walls. Add it only with a measured need (handoff, point 6). |

**Culling on WebGPU:** promote `visibility.js` behind `cull: "gpu"`, with conservative bounds for
non-spheres and per-pass frusta.

**LOD:**

- Selection by projected screen size (rather than raw distance) from the main camera, with
  hysteresis.
- Shadow and reflection passes use the main camera's selection, so shadows match what is seen.

**API sketch** (additive; defaults reproduce today):

```js
new InstancedMesh({
  geometry, material, capacity,
  usage: "dynamic",                    // "static": STATIC_DRAW, uploaded once
  cull: "batch",                       // "batch" (today) | "cpu" | "gpu" (WebGPU only)
  lods: null,                          // [{ geometry, screenSize }] (null = one level)
  attributes: { /* name: size */ },    // extra per-instance streams (e.g. wind phase, variant)
});
```

### 5.4 PR breakdown

| PR | Scope | Effort | Depends on | Acceptance |
| --- | --- | :---: | --- | --- |
| I1 Static usage and per-instance attributes | `usage`, custom per-instance streams (within the free attribute locations, which D4 does not need) | S | — | Defaults identical. Ledger shows `STATIC_DRAW` buffers uploaded once. |
| I2 CPU per-instance culling | `cull: "cpu"` with compaction, per-pass frusta | M | I1 | Generated 4,096-sphere scene: rendered counts match the #49 WebGPU culling totals within ±1% for the same camera. Pixel parity with `cull: "batch"` ≤ 0.01 / 0.01%. CPU p95 cost recorded. |
| I3 LOD | `lods` with screen-size selection and hysteresis; main-camera selection reused by all passes | M | I2 | No popping in a deterministic camera sweep (bounded per-frame LOD changes). Shadow/color consistency. GPU p95 recorded. |
| I4 WebGPU compute culling | `cull: "gpu"` in the opt-in backend, from `visibility.js` | M | I2, D2 | Mesh Studio numbers reproduced through the engine API. |
| I5 Skinned instancing (crowds) | Per-instance palette rows (D3) plus instanced skinned variant | L | D3, I1 | Two or more townsfolk in one draw. Pixel parity with separate draws. |

### 5.5 Risks and gating measurements

- **Risks.**
  - `InstancedMesh` is used throughout Highland's batching. `cull: "batch"` and
    `usage: "dynamic"` must keep today's exact behavior.
  - CPU culling must never reorder instances when it is off.
  - Highland's batches mix instance colors and wind phases, so custom attributes must not move
    existing locations.
- **Gates.**
  - Highland's real draws by pass from `profile-draws.cjs` (presets `high` and `verylow`) and
    #51 `stats.passes` in hearthvale and a battle arena. Instancing work is justified only where
    the counts show many small batches or off-screen instances.
  - #51 GPU `color`/`shadow` p95 before and after I2 on the same captures.

---

## 6. Post-process parity

### 6.1 Current state

**Post.** `SetPostProcess` takes one `ShaderMaterial` of domain `post`
(`WebGL3DRenderer.js:364-375`). It reads `uSceneColor` and `uSceneDepth` on units 0 and 1
(`:1279-1280`), draws a full-screen triangle, and blits the frame unprocessed when the shader
fails (`:1261-1291`).

**Grading** is a built-in program (`:1351-1398`). The order is post, then grading (`:320-321`).

**Shader assets are GLSL only** (`ShaderAsset.js:61-71`).

**What Cosmic Lab proves.**

- It renders through the engine's post path on WebGL (#49 `cosmic-lab/webgl.js:26`) and through
  a WGSL port on WebGPU.
- Uniforms go in a 24-byte block.
- The WGSL side converts the fragment coordinate to the GLSL origin
  (`shader-wgsl.js:149`: `u.resolution.y - pixel.y`).
- Readback flips WebGL rows (`webgl.js:64-67`) and swizzles BGRA (`webgpu.js:118`).
- Parity across four animated subjects at two phases: at most 0.00056 mean RGB error and at most
  0.00019% of pixels above 3 levels.
- GPU p50 at 1080p ranged from 0.545 to 1.565 ms, and the order between backends changed across
  rounds.

### 6.2 Proposal: shared post-stack contract

- **Shader document.** `gameforge.shader/1` gains an optional `wgsl: { fragment }` next to `glsl`.
  It is additive, the version stays 1, and GLSL remains required.
- **Stack.** An ordered list of `{ id, shader, input: "linear" | "display", scale, format }`. The
  renderer owns the targets (H1 descriptors).
  - Built-in stages: `bloom` (linear), `outputTransform`, `fxaa` (display) and `grading`
    (display).
  - The existing `SetPostProcess(material)` becomes a one-entry stack with `input: "display"`
    in the current position, so behavior is identical.
- **Conventions**, documented once and implemented by helpers in both languages:
  - UV origin bottom-left (the GL convention). WGSL gets `gfUv()`.
  - Sampled depth is in [0, 1] on both APIs. Linearization differs: NDC z = 2d − 1 on GL and
    z = d on WebGPU. Ship `gfLinearDepth(d)` per backend.
  - Uniform layout follows std140/WGSL alignment: a `GfPost` block with time, resolution and
    camera near/far, then material properties.
  - Color format and encoding per stage are declared by `input`.
- **Errors.** A WGSL compile error reports and falls back the same way GLSL does: the pass is
  skipped and the frame is shown unprocessed.

### 6.3 Parity harness

- Reuse #52's `difference()` and `within()` (#52 [`GameForgeJS.Demos/examples/arcanist-arena-3d/fixture.js:30-42`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/arcanist-arena-3d/fixture.js#L30-L42)) and
  the tolerance block in `fixture.json`.
- Add a `post` suite that runs every stack entry on both backends with two kinds of input:
  - fixed synthetic inputs generated in code: a gradient, an HDR ramp from 0 to 16, a depth ramp,
    and a checkerboard for AA;
  - the Arcanist captures.
- Report each pass separately (per-pass parity, plus #51 `post` GPU p95).
- In CI, SwiftShader runs check correctness and parity. Real-GPU runs provide timings. Keep them
  as separate evidence, as the handoff asks.

### 6.4 PR breakdown

| PR | Scope | Effort | Depends on | Acceptance |
| --- | --- | :---: | --- | --- |
| P1 WGSL source variant | `ShaderAsset` `wgsl.fragment`, validation, serialization round-trip | S | — | GLSL-only assets unchanged (round-trip test). |
| P2 Post-stack contract | Stack, conventions and helpers; `SetPostProcess` mapped onto it | M | P1, H1 | Identical captures with one post shader and with grading (Highland path). Cosmic Lab moved onto the contract, with its parity still ≤ 0.001 / 0.001%. |
| P3 Parity harness | Fixture `post` suite and synthetic inputs | S/M | P2, #52 | Fails on a deliberately broken WGSL port (for example a missing Y flip). |

**Risk.** Grading and post are live in Highland: grading in every environment at quality ≥ 1. P2
must produce byte-identical GLSL for grading and the same target formats.

---

## 7. Cross-cutting: handoff gaps mapped to PRs

The table maps the `RENDERING-HANDOFF.md` gap list (#49 [`GameForgeJS.Demos/examples/cosmic-lab-3d/RENDERING-HANDOFF.md:12-19`](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/cosmic-lab-3d/RENDERING-HANDOFF.md#L12-L19))
and its suggested order (`:52-89`) to the PRs above.

| Handoff gap | PR(s) | Stage |
| --- | --- | --- |
| Characters: facial blend shapes with skinning | #50, D3, D4, D5 | 1 |
| Characters: eyes, teeth, skin scattering, hair cards | Art P1 (Highland), then M2 variants | Art + 4 |
| Characters: cloth and secondary motion | Deferred | — |
| Materials: color spaces, scene-linear, shared microfacet BRDF | M1, M2, H3 | 4, 2 |
| Materials: prefiltered HDR environment, BRDF LUT, reflection probes | M4 (probes deferred) | 4 |
| Materials: glTF import and tangent conventions | M3 (+ tangent check) | 4 |
| Lighting: stable filtered shadows across tight and wide shots | H4, D2 | 2, 1 |
| Lighting: contact shadows | H7 | 2 |
| Lighting: baked or probe indirect light for fixed arenas | Deferred (after HDR) | — |
| Camera and post: HDR color, depth, exposure, tone map | H2, H3, P2 | 2, 6 |
| Camera and post: bloom and AA first | H5, H6 | 2 |
| Camera and post: DoF, motion vectors, temporal | Deferred | — |
| VFX: depth-aware and soft particles, HDR emission | After H2 and P2 (VFX reads scene depth and linear color) | Later |
| VFX: volumetrics and compute simulation | Deferred | — |
| Performance: frame budgets, memory accounting, repeatable camera tracks | #51, #52 (P0) | 0 |
| Performance: shader and pipeline caching | D4 risk item (variant count); later PR | Later |
| Performance: texture compression and streaming | M5 | 4 |
| Performance: visibility (instancing, culling, LOD) | I1–I5 | 5 |
| Tools: save, reopen and play in the Editor | EN1, E1–E6 | 3 |
| Order 2: shared pass and shader contract (WGSL variant, depth/UV conventions, targets, device loss) | P1, P2, H1, D2, D6 | 6, 2, 1 |
| Order 7: default backend selection | Not in this plan. Revisit only after D6, H2, P2 and parity on diverse GPUs | — |

---

## 8. Ordered roadmap

The order puts measurement first. Production-path-adjacent work follows, with hash-identical
gates. Then come the character close-up (deformation), image formation (HDR), and authoring.
Materials, post and visibility follow where they depend on those.

| # | Item | Track | Effort | Depends on | Gate to start / finish |
| ---: | --- | --- | :---: | --- | --- |
| 1 | Merge #51 profiler and ledger; ledger attached before first render | Engine P0 | S | — | Defaults unchanged (its own tests) |
| 2 | Merge #52 fixture; real-GPU baselines (RTX 3060 and one integrated GPU) | Engine P0 | S | 1 | Agree on the proposed tolerances |
| 3 | Merge #50 morph CPU reference | Engine P1 | — | — | Its test list; no-morph regression |
| 4 | **Art P1: eyelids, eyes, morph targets on editable face geometry; fix seams and the projected face texture; skin, eye and hair materials** (owner and Codex art track; `HT3D art-src/characters/PIPELINE.md` §3 finishing and §4 validation, which have no morph or eyelid step yet; `HT3D docs/CHARACTER-ASSEMBLY.md` sockets `handslot.r`/`.l` and hair on `head`) | Art P1 | L | 3 | Neutral, blink, expression and raised staff captures, front and three-quarter. Color customization and clips unchanged. GLB release path kept. Morph names exported as glTF `extras.targetNames` (read by #50 `ModelLoader.js:216-218`). |
| 5 | D1 Geometry stream updates | Engine P1 | S | 1 | Upload 721,056 B → ≤ 600,880 B; hashes identical |
| 6 | D2 Clip and shadow conventions (WebGPU) | Engine P1 | S | — | Parity unchanged; WebGL sources byte-identical |
| 7 | D3 Palette provider and second actor | Engine P1 | M | 5 | Highland units identical; 2-actor test |
| 8 | D4 GPU morph (WebGL 2), opt-in | Engine P1 | M/L | 3, 7 | Color and depth equal the CPU reference |
| 9 | D5 WebGPU skin + morph | Engine P1 | M | 6, 8 | Parity on both backends; full handoff metrics |
| 10 | D6 Device-loss recovery | Engine P1 | M | 7 | Loss mid-run gives an identical next capture |
| 11 | Apply GPU morph to the pinned Highland shot | Engine + Art | S | 4, 9 | Fixture with the authored asset revision |
| 12 | H1 Typed lights and target descriptors | Engine P2 | S/M | 1 | Identical defaults |
| 13 | P1 WGSL source variant in `gameforge.shader/1` | Engine P2 | S | — | GLSL-only round-trip identical |
| 14 | H2 HDR container (RGBA16F, fallback) | Engine P2 | M | 12 | Off identical; container ≤ 0.01 against off |
| 15 | M1 Texture color space and mips | Engine P2 | S | 1 | Identical defaults |
| 16 | H3 Exposure and output transform (#49 curve) | Engine P2 | M | 14, 15 | Chart and two Arcanist frames against the pilot curve |
| 17 | H4 Shadow parity | Engine P2 | M | 6 | Parity on all captures, wide shot included |
| 18 | P2 Post-stack contract; P3 parity harness | Engine P2 | M + S/M | 13, 12 | Highland grading identical; Cosmic Lab parity kept |
| 19 | H5 Bloom; H6 AA options | Engine P2 | M + S/M | 14 | GPU p95 and target memory recorded |
| 20 | EN1 `gameforge.anim/1` runtime | Engine P2 | M | 3 | Seek determinism; scenes unchanged |
| 21 | E1 anim kind; E3 timeline; E4 history; E2 preview host v2 | Editor P2 | S + M + M + M | 20 | Existing plugins unchanged |
| 22 | E5 Shot authoring plugin; E6 round-trip guard | Editor P2 | M/L + S | 21, 11 | **Handoff acceptance:** expression, key light, save, close, reopen, play in the Editor and the game |
| 23 | M2 GGX; M3 glTF PBR import opt-in | Engine P2 | M + S | 15, 16 | Material chart against Mesh Studio |
| 24 | I1 Instancing usage/attributes; I2 CPU culling; I3 LOD | Engine P2 | S + M + M | 1 | Highland draw profile justifies it |
| 25 | M4 Prefiltered IBL | Engine P2 | M/L | 23, 14 | hdr-studio through the engine |
| 26 | H7 Contact shadows (optional) | Engine P2 | M | 17 | Budget agreed |
| 27 | I4 WebGPU compute culling; I5 skinned crowds | Engine P3 | M + L | 24, 7 | Mesh Studio numbers through the engine API |
| 28 | M5 KTX2 without supercompression | Engine P3 | M | 15 | Ledger shows texture memory over budget |
| 29 | D7 Deform-once pre-pass | Engine P3 | L | 9 | Only if the §1.6 gate trips |
| — | Deferred: DoF, motion vectors, TAA, volumetrics, occlusion culling, baked GI and probes, cloth | — | — | — | Scene-level budget first |

Items 4 (art) and 12–19 (HDR) can run in parallel with 5–10 (deformation). They touch different
files, and each has its own identity gate.

---

## 9. Open decisions for the owner

1. **Tolerances.** Accept the proposed fixture tolerances in #52 `fixture.json`:
   - parity ≤ 0.01 mean and 0.01% of pixels;
   - same-machine baseline ≤ 0.05 and 0.05%;
   - exact determinism;
   - facial control ≥ 1%.

   Also decide whether changes that touch Highland's shared shaders require exact hashes.
2. **GPU morph technique.** Delta textures (recommended) or attributes. The maximum number of
   active targets per draw (proposed: 16). RGBA16F deltas by default.
3. **Joint palette.** Keep the texture palette on WebGL 2 (recommended), and whether to pack
   mat3x4 (25% smaller).
4. **Deform once per frame.** Defer transform feedback/compute until the gate in §1.6 trips?
5. **HDR fallback.** When `EXT_color_buffer_float` / `EXT_color_buffer_half_float` are missing:
   a silent LDR fallback with a reported status (recommended), or a hard error.
6. **Output transform.** Keep #49's ACES-fit + `pow(1/2.2)` first for continuity (recommended),
   and when to move to the exact sRGB OETF.
7. **Grading in HDR mode.** Stays after the output transform, display-referred (recommended).
   This keeps every `gfenv` grade's meaning.
8. **Linear workflow for Highland.** Whether, and per which scope (scene, environment profile or
   model), Highland opts in. It requires an art pass to recalibrate lights.
9. **AA default with HDR.** 4× MSAA (+52.7 MiB at 1080p) or FXAA (−34.3 MiB). Which quality
   presets allow HDR at all.
10. **`gameforge.anim/1` details.**
    - `schema` key (the asset-document convention) rather than `format` (the scene convention).
    - `add` as the default mode for morph adjustments.
    - Camera marks inside the anim document (recommended) or in a separate marks file.
    - When a `gameforge.sequence/1` is warranted.
11. **Editor core APIs.** Whether shared history, timeline and preview host v2 become API "1"
    capabilities (recommended), and whether binary plugin writes stay deferred (recommended).
12. **Compressed textures.** Allow an optional vendored Basis transcoder as an addon, or only
    uncompressed-supercompression KTX2. The texture size caps (proposed: 2K characters, 4K hero
    close-up only).
13. **WebGPU code location.** Keep the opt-in backend in `src/webgpu` and grow it, or keep
    features in example adapters until parity.
14. **Ownership of real-GPU baseline runs.** Who runs the fixture and Highland's
    `profile-draws.cjs` on the RTX 3060 and an integrated GPU, and where the reports are stored.
