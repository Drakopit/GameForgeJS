# Cosmic Lab

Serve the repository on localhost and open `examples/cosmic-lab/`. No assets or runtime
packages are required. Select WebGL 2 or WebGPU in the lab. WebGL 2 is the initial backend.

- **Black hole:** a tilted, turbulent accretion disk, central shadow, asymmetric glow and bent
  background starfield. The inclination control shows the far side of the disk arc around the shadow.
- **Solar star, red giant and hot blue star:** each has a distinct color palette, photosphere,
  corona, moving plasma and prominences. The activity slider controls the strength of these effects.
- **Pause** freezes the animation. Reduced-motion preferences open the preview paused.

The black hole uses a stylized approximation to light bending. WebGL renders through
`WebGL3DRenderer.SetPostProcess`. WebGPU uses a full-screen triangle with a port of the same shader.
The [rendering handoff](RENDERING-HANDOFF.md) documents the implementation, engine gaps and
prioritized work toward a cinematic character and arena.

## Reproduction and interpretation

- `?backend=gl` and `?backend=gpu` open the preview. Add `&subject=black-hole`,
  `sun`, `red-giant` or `blue-star` to select the initial object.
- `?benchmark=gl` and `?benchmark=gpu` run all four animated subjects at a fixed 1920 × 1080,
  13° inclination and activity 1. Each subject uses 24 warm-up and 90 sampled animation frames,
  followed by 3 warm-up and 12 measured groups of 16 frames. Each group starts with eight
  additional untimed renders. Reported GPU times are percentiles of the per-frame batch averages,
  including any GPU work between the draws within a batch. Both backends advance through the same
  deterministic phases. Run one backend at a time and keep its tab visible. To rotate the
  workload order, append a subject as above.
- `?parity` reads both 1080p outputs at two phases per subject, outside timed runs. It prints
  the mean absolute 8-bit RGB difference and the fraction of pixels with any channel differing
  by more than three levels.

WebGL measures GPU elapsed time with `EXT_disjoint_timer_query_webgl2` around the renderer's
empty scene pass and post draw for each render within the batch. WebGPU uses `timestamp-query`
from the start of the first direct color pass to the end of the last. The benchmark keeps the
WebGL drawing buffer out of the compositor and uses a private texture of the preferred canvas
format for WebGPU. GPU queries exclude presentation and readback. Disjoint WebGL readings are
discarded. Without timer support, the output still includes CPU submission and browser
animation-frame intervals. rAF records callback cadence in the test page and can be throttled
independently of the GPU. CPU submission records per-frame parameter updates, encoding and
submission inside the backend.

## Visual parity

On the RTX 3060, eight 1080p captures (at 0.75 and 2.25 seconds per subject) yielded these
maxima across phases. RGB error is expressed on a 0–255 scale.

| Subject | Mean absolute RGB error | Pixels with any channel differing by more than 3 |
| --- | ---: | ---: |
| Black hole | 0.00056 | 0.00019% |
| Solar star | 0.00039 | 0.00000% |
| Red giant | 0.00055 | 0.00000% |
| Hot blue star | 0.00040 | 0.00000% |

## RTX 3060 results

Windows, NVIDIA RTX 3060 12 GB, driver 617.42, Codex embedded Chromium. WebGL ran on the
RTX 3060 through ANGLE D3D11. WebGPU reported NVIDIA Ampere. Each cell gives GPU
p50 / p95 in milliseconds per frame at 1920 × 1080.

| Animated object | WebGL 2, round 1 | WebGPU, round 1 | WebGL 2, round 2 | WebGPU, round 2 |
| --- | ---: | ---: | ---: | ---: |
| Black hole | 1.219 / 1.456 | 2.716 / 5.018 | 1.161 / 1.305 | 1.565 / 3.166 |
| Solar star | 0.814 / 1.032 | 0.737 / 0.807 | 0.572 / 0.642 | 0.688 / 0.791 |
| Red giant | 0.773 / 1.199 | 0.782 / 0.811 | 0.545 / 0.556 | 0.741 / 0.791 |
| Hot blue star | 0.583 / 0.583 | 1.380 / 3.011 | 0.583 / 0.583 | 0.729 / 1.982 |

Round 1 ran WebGPU then WebGL with the blue star first. Round 2 ran WebGL then WebGPU with
the black hole first. WebGL had lower median GPU time for the black hole in both rounds.
The solar result changed order and the size of the gaps varied across runs, so these results
describe this shader and hardware. With 12 observations, nearest-rank p95 is the largest
per-frame batch average in the run. CPU submission was at or below 0.2 ms at p95 on both
backends. Median browser callback interval was 16.7 ms throughout. Some runs had callbacks
around one second apart at p95, which limits the cadence comparison in this browser host.
[Structured results, including CPU and callback intervals](measurements.json).
