# Poço Lunar — Arcanista do Highland

A 12-second original arena shot in GameForgeJS. The camera moves from the Moonwell colonnade to
a facial close-up, then returns to a wider view during a spell cast. Both backends render the same
Highland Arcanist and staff, baked albedo, skeletal poses, facial deformation, animated motes, warm
key, cool fill and rim, haze, filmic output curve and one 1024² PCF shadow map. Every viewport
renders at 1920 × 1080 and scales to fit the browser without reducing the drawing buffer.

## Run from a checkout

From the root of GameForgeJS, with Node and Git:

```sh
node examples/arcanist-arena/fetch-assets.mjs "/path/to/HighlandTactics3D"
```

Serve GameForgeJS over localhost and open `examples/arcanist-arena/`. The copy script stages four
GLBs under the ignored `assets/` directory from Git objects at the pinned revision. It uses the
existing authorization on the Highland checkout. Reproduction requires access to that checkout.
There are zero runtime dependencies or asset downloads from the public example.

| URL option | Behavior |
| --- | --- |
| `?backend=gl` / `?backend=gpu` | Run the same 12-second loop on the requested backend. |
| `?backend=gpu&time=5.47` | Jump to a paused close-up at the peak of the blink. |
| `?backend=gpu&time=6.75` | Jump to the held expression. Toggle facial animation for a neutral comparison. |
| `?benchmark=gl` / `?benchmark=gpu` | Benchmark both CPU stages, browser callbacks, draw calls and GPU times for one backend at a time. |
| `?parity` | Compare rendered pixels at the fixture's times and shots, including expression enabled/disabled. |
| `?fixture` | Run the deterministic fixture below in the page (`&backends=gl,gpu&samples=5&warmup=2`). |

In the player the backend links preserve the current time. Use the shot buttons or scrub the timeline
to pause, and use **Animar** to resume. WebGL 2 is the default.

## Deterministic fixture

[fixture.json](fixture.json) pins the Highland revision that `fetch-assets.mjs` stages, the fixed
captures (arena 0.65 s, blink 5.47 s, expression 6.75 s, cast 9.15 s and a wide arena shot from a
fixed camera at 0.65 s), the timing settings and the proposed visual tolerances.
[fixture.js](fixture.js) renders each capture on each backend and records:

- PNGs, their pixel SHA-256 and the draw calls, triangles and vertices of the color and shadow
  passes (WebGL also reflection, sky, post and grading).
- CPU pose (camera, face deltas, seek and CPU skinning) and CPU submission p50/p95, plus WebGL's
  scene/shadow/color phases. GPU time per pass, using `EXT_disjoint_timer_query_webgl2` on WebGL and
  `timestamp-query` on WebGPU when they are available. Unavailable scopes are recorded as such.
- A GPU resource ledger with buffers and textures created/deleted/live, current and peak bytes and
  upload bytes per frame. A CPU ledger records geometry streams and source images.
- Asset revision (pinned plus `assets/manifest.json` hashes), browser, GPU and driver strings
  (`WEBGL_debug_renderer_info`, WebGPU adapter info), resolution, query scopes and the sampled
  stage clock.
- Comparisons: WebGL vs WebGPU parity, face animation on vs neutral, a seek-determinism re-render
  of the first capture, and optionally a previous run as baseline.

WebGL per-pass stats, phases, GPU passes and the ledger come from the engine's opt-in
`WebGL3DRenderer.EnableProfiling` (GameForgeJS `feat/render-pass-stats`). Without it they are
reported as unavailable. Headless, with Playwright installed (resolved from `PLAYWRIGHT_MODULE`,
a local install or the global one):

```sh
node examples/arcanist-arena/run-fixture.mjs --out /tmp/arcanist-fixture [--backends gl,gpu]
    [--samples 5] [--warmup 2] [--baseline /tmp/previous-run]
```

It serves the checkout on localhost, writes `<out>/webgl/*.png`, `<out>/webgpu/*.png` and
`<out>/report.json`, and exits 1 when a comparison exceeds the tolerances. A backend that cannot
start, such as WebGPU in a browser without it, is recorded as unavailable. WebGPU renders offscreen
for parity and fixture runs. Headless Chromium can draw WebGPU there but cannot present to a WebGPU
canvas.

The tolerances are **proposed** and need agreement before any change to a renderer default. Each
uses the same measurement as the table below: mean absolute RGB error and % pixels with a channel
more than 3 levels off. Backend parity is ≤ 0.01 and ≤ 0.01%, about 10× the RTX 3060 results. A
baseline from the same backend and machine is ≤ 0.05 and ≤ 0.05%. Seek determinism must be exact.
Face animation must change ≥ 1% of pixels at blink and expression; 3.4–3.8% was measured. In
headless Chromium with SwiftShader (Vulkan) on both backends, parity measured ≤ 0.0006 and
≤ 0.0035%, face controls 3.43–3.78%, and determinism was exact.

## Implementation notes

- [stage.js](stage.js) uses GameForgeJS scene, meshes, camera, GLB loader and CPU skinning. The
  body and staff are separate assets. The staff follows `handslot.r`. The scene instantiates
  the compatible `Idle_A` and `Ranged_Magic_Spellcasting` clips. Camera and facial channels
  derive from time, which makes a seek independent of playback history.
- [face.js](face.js) caches sparse bind-pose expression deltas for the pinned mesh. Blink compresses
  the eye regions; brow and mouth deltas drive the expression. Spatial falloff is applied across
  material boundaries. Deltas are applied to each deformer’s private position stream **before**
  CPU skinning. Its normals and tangents still come from the base mesh and the skeletal pose.
  The source asset has a baked face and no morph targets or separate eyelids. The result is
  intentionally a proof of localized facial deformation, with the projected facial texture and
  low-detail mesh still apparent in the close-up.
- [material.js](material.js) shares the lighting and tone curve between GLSL and WGSL. It treats the
  imported albedo as display-encoded, converts it approximately to linear before shading, then
  applies the same filmic curve. This is a tuned display pass, with no HDR intermediate or bloom.
  Key, fill and rim are studio controls in the shader. The shadow map represents the key light.
- [webgl.js](webgl.js) uses the existing engine renderer and shader asset. [webgpu.js](webgpu.js)
  is an example-local adapter with a depth pass, color pass, shared color-pass CPU frustum
  culling, versioned position and normal streams and static UV/index streams. Its shadow pass
  submits all eligible casters. WebGL also scissors its fitted shadow map and culls casters.
  The GPU path converts clip-space depth from OpenGL [-1, 1] to [0, 1] and flips the PCF sample
  coordinate vertically. Both output to 8-bit UNORM targets.

## Browser validation at 1080p

The test captured the same times on both backends. Values are mean absolute RGB error on a
0–255 scale and the percentage of pixels with any RGB channel differing by more than three.

| Shot | Time | Mean RGB error | Pixels >3 levels |
| --- | ---: | ---: | ---: |
| Arena | 0.65 s | 0.0002 | 0.0007% |
| Blink | 5.47 s | 0.0002 | 0.0004% |
| Expression | 6.75 s | 0.0003 | 0.0010% |
| Cast | 9.15 s | 0.0002 | 0.0008% |

The facial channel updates 278 vertex entries across material splits. At the blink, 3.7758% of
pixels changed by more than three levels with animation enabled versus neutral in either backend.
At the held expression, the same test changed 3.4291% in WebGL and 3.4292% in WebGPU. Measurements
cover the whole frame. The controls compare from the same pose, camera and light state.

## Timing methodology

Windows, NVIDIA GeForce RTX 3060 12 GB, driver 617.42, embedded Chromium. WebGL 2 identified the RTX
3060 through ANGLE D3D11, and WebGPU identified NVIDIA Ampere. Each run samples 120 animated poses
with one visible backend after 24 warm-up frames. GPU collection uses 3 warm-up groups and 12
measured groups of 8 draws of the scene, with 4 untimed renders before each. Times are normalized
per frame and p95 is the largest of the 12 batch averages. WebGL scopes the query around the
renderer’s work. WebGPU scopes its timestamps from the first shadow pass to the final color
pass. Times can include idle gaps inside the batch while the CPU supplies the next pose. CPU
pose and submission are sampled separately. The GPU runs use offscreen draw buffers to exclude
browser presentation, so browser requestAnimationFrame cadence is diagnostic rather than a
presentation FPS measurement.

## RTX 3060 results

Single run per backend on the animated camera path. Values are p50 / p95 in ms unless stated.

| Metric | WebGL 2 | WebGPU |
| --- | ---: | ---: |
| GPU batch average per frame | 3.524 / 3.878 | 3.580 / 3.695 |
| CPU pose and skinning | 3.8 / 4.0 | 3.7 / 3.9 |
| CPU render submission | 0.6 / 0.8 | 0.5 / 0.6 |
| Browser callback interval | 16.7 / 16.8 | 16.7 / 16.8 |
| Draw calls per frame | 154 / 191 | 155 / 191 |

The GPU medians differ by 0.056 ms. WebGPU had a lower p95 in this run. These observations
give no basis to select a default renderer. Pose preparation dominates CPU submission in the
sample and is shared by both backends. [Structured browser results](measurements.json).
The [implementation handoff](IMPLEMENTATION.md) maps the next steps to engine, art and Editor.
