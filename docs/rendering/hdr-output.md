# HDR target, exposure and output transform (opt-in)

`WebGL3DRenderer` draws straight to 8-bit targets by default. Three options turn on the HDR path
(NEXT-STAGES §2, items H2 and H3). Leave them unset and nothing changes: no extension is probed, no
target is allocated and the GL calls are the same as before.

| Option | Values | Effect |
| --- | --- | --- |
| `hdr` | `false` (default), `true` | Renders the scene into an RGBA16F target and resolves it to the output in one full-screen pass. Needs `EXT_color_buffer_float` or `EXT_color_buffer_half_float`; without them the renderer silently keeps the LDR path (`hdrActive` false, `stats.hdr` `"unavailable"`). |
| `exposure` | number, default `1` | Scene-linear multiplier applied in the resolve, before the curve. Also a writable `renderer.exposure`, read every frame. `ColorGrading.exposure` keeps its display-referred meaning. |
| `outputTransform` | `"none"` (default), `"aces-fit-gamma22"`, `"aces-fit-srgb"` | Tone curve and display encode of the resolve. Also a writable `renderer.outputTransform` (an unknown name throws a `TypeError`). |

| `outputTransform` | Curve | Encode | Use |
| --- | --- | --- | --- |
| `"none"` | none | none (clamp to [0, 1]) | HDR-container mode: with exposure 1 the output is byte-identical to `hdr: true` without the option. |
| `"aces-fit-gamma22"` | Narkowicz ACES fit, the #49 / Arcanist in-material constants: `x(2.51x+0.03) / (x(2.43x+0.59)+0.14)` | `pow(c, 1/2.2)` | Pixel continuity with the pilot captures. |
| `"aces-fit-srgb"` | the same | exact piecewise sRGB OETF | Correct for an sRGB display; pair it with `"srgb"` colour textures (`docs/texture-color-space.md`). |

```js
const renderer = new WebGL3DRenderer(canvas, { hdr: true, outputTransform: "aces-fit-srgb", exposure: 1.2 });
renderer.exposure = 0.8; // e.g. driven by the environment profile
```

Under a transform, everything drawn into the HDR target is scene-linear and goes through the
curve: lit materials, the sky and the clear colour (`scene.backgroundColor`). Materials that tone
map themselves (as the #49 demos do) should return linear radiance instead.

## Pass order

1. Scene into RGBA16F (linear).
2. Resolve: exposure, curve, encode (or the clamp in container mode).
3. `post` shader, if any (display-referred, reads an RGBA8 `ldr` target as before).
4. `ColorGrading`, unchanged, after the tone map (owner decision; Highland's grading values keep their meaning).

With a transform, grading on and no post shader, steps 2 and 4 are **one pass**: the grading
shader reads the HDR texel through the transform (`GradingFragment({ input })`) and writes the
canvas, so no RGBA8 grade target is allocated and the frame is not rounded to 8 bits between the
curve and the grade. The pass is counted in the profiler's `grading` scope. With a post shader the
passes stay separate, in the order above, and grading uses the unchanged LDR grading program. In
container mode (no transform) the #60 passes are kept as they were.

## Fallback

The transform needs `hdrActive`. When the GPU cannot render to half floats, `exposure` and
`outputTransform` are ignored and the frame is exactly the LDR path's: applying a curve to an
already clamped 8-bit frame cannot recover highlights. Check `renderer.hdrActive` to choose
display-referred materials (the default) on that path.

## Checks

- `npm test`: `test/hdr-target.test.mjs` (container, fallback, ledger) and
  `test/output-transform.test.mjs` (defaults identical, defines per transform, fused or separate
  passes, CPU references of the ACES fit and the sRGB OETF).
- `npm run check:hdr-parity`: container mode against HDR off, ≤ 0.01 / 0.01%.
- `npm run check:output-transform`: a material chart (lit spheres and flat squares, intensities
  0.25–8) with the engine transform against the in-material curve, ≤ 0.05 mean RGB and ≤ 0.05% of
  pixels above 3 levels, flat squares within 1 level of the CPU reference, and the share of
  channels at 255 against the pilot and the plain clamp. Both scripts skip without Playwright.

AgX (AAA-GAP G1) is not included: its acceptance (a generated 3D LUT, hue-shift limits measured in
OkLab) is a separate item.
