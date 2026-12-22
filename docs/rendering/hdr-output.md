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

## Scene settings: `settings.render`

A scene file (`.gfscene`) sets these options for the level that loads it, in `settings.render`
(SC1-02). `Level3D.BuildFromScene` reads it before it builds anything; `SceneRenderSettings`
(`gameforgejs/3d`) validates and applies it.

```json
"settings": {
    "render": { "hdr": true, "exposure": 1.2, "outputTransform": "aces-fit-srgb", "batch": true, "aa": "fxaa", "bloom": { "intensity": 0.4 } }
}
```

| Field | Values | What it does today |
| --- | --- | --- |
| `hdr` | `true`, `false` | The renderer's `hdr` option. A value different from the level's renderer recreates it on the same canvas (the old one is disposed; clear colour, pixel ratio, resize mode, assets and post process carry over). |
| `exposure` | number > 0 | Written to `renderer.exposure` (no recreate). Has an effect only while `hdrActive`. |
| `outputTransform` | `"none"`, `"aces-fit-gamma22"`, `"aces-fit-srgb"` | Written to `renderer.outputTransform` (no recreate). Has an effect only while `hdrActive`. |
| `batch` | `true`, `false`, `{ layers?: string[], chunkSize?: number }` | Passed to `SceneManifest3D.Create({ batch })`: static primitives that share a primitive and material draw as one `InstancedMesh` (see `SceneChunks` for `chunkSize`). |
| `aa` | `"msaa"`, `"none"`, `"fxaa"`, `"taa"` | Written to `renderer.aa` (H6, AAA-07 `"taa"`; no recreate; see [Anti-aliasing](#anti-aliasing-h6)). |
| `bloom` | `true`, `false`, `{ enabled?, threshold?, knee?, intensity?, radius?, levels? }` | Written to `renderer.bloom` (H5, no recreate; see [Bloom](#bloom-h5)). Without HDR active, a threshold ≥ 1 is reported as a warning (it blooms nothing). |
| `ssr` | `true`, `false`, `{ enabled?, intensity?, maxRoughness?, fadeStart?, maxDistance?, thickness?, steps?, refine?, edgeFade? }` | Written to `renderer.ssr` (G14, no recreate; see [Reflections](#reflections-g12-g14)). |
| `taa` | `true`, `false`, `{ blend?, motionBlend?, sharpness?, samples?, effects? }` | Written to `renderer.taa` (AAA-07, no recreate), used while `aa` is `"taa"`; `true` / `false` are the defaults (see [TAA](#taa-aaa-07)). |
| `localShadows` | `true`, `false`, `{ enabled?, atlasSize?, maxLights?, minResolution? }` | Written to `renderer.localShadows` (AAA-09, no recreate): the atlas and budget of point / spot light shadows; `true` (the default) lets lights with `castShadow` cast, `false` turns them all off (see [Local light shadows](#local-light-shadows-and-contact-shadows-aaa-09)). |
| `contactShadows` | `true`, `false`, `{ enabled?, length?, thickness?, steps?, intensity?, maxDistance?, localLights? }` | Written to `renderer.contactShadows` (AAA-09, no recreate): screen-space contact shadows, off by default. |
| `motionBlur` | `true`, `false`, `{ enabled?, shutterAngle?, samples?, maxBlur? }` | Written to `renderer.motionBlur` (AAA-08, no recreate): per-pixel motion blur, off by default (see [Motion blur, depth of field, lens flare](#motion-blur-depth-of-field-lens-flare-aaa-08)). |
| `dof` | `true`, `false`, `{ enabled?, focusDistance?, fStop?, focalLength?, sensorHeight?, autoFocus?, focusTarget?, shape?, rotation?, maxRadius?, quality?, tiltShift?, tiltShiftCenter?, tiltShiftWidth? }` | Written to `renderer.dof` (AAA-08, no recreate): depth of field, off by default; `focusTarget` names a node (resolved by `Level3D`). |
| `lensFlare` | `true`, `false`, `{ enabled?, intensity?, threshold?, ghosts?, ghostSpacing?, halo?, haloRadius?, chromatic?, starburst?, dirt?, dirtTexture?, sprites? }` | Written to `renderer.lensFlare` (AAA-08, no recreate): lens flare and lens dirt, off by default. |

**Schema (CAN-02):** `SceneRenderSettings.Fields()` (also `RENDER_SETTINGS_FIELDS`) lists these
fields in the `SceneComponents` field format (`key`, `type`, `min`, `step`, `options`, `default`,
`description`) for editors to build a Render section from; `SceneRenderSettings.Defaults()` is
`{ hdr: false, exposure: 1, outputTransform: "none", aa: "fxaa", batch: false, bloom: false }`, what a
renderer has when the key is left out (`aa: "fxaa"` since #113; a scene without `aa` keeps its
renderer's mode, which is FXAA for `Level3D` and `module3D()` unless the game chose another). The `bloom` field is
a `json` field whose object form has its own fields (`fields: BLOOM_FIELDS`), for an editor's
sub-group; `SceneRenderSettings.schema` is `{ label: "Render", fields }`, like the engine classes'
`static schema`. The scene's lights have the same kind of schema in `LightSchema`
(`gameforgejs/3d`): one field list per `Light.type` (`directional`, `point`, `spot`, plus `ambient`
and `hemisphere`), with the directional shadow fields (`castShadow`, `shadowMapSize`,
`shadowDistance`, `shadowBias`, `shadowStrength`, and the opt-in filter and cascades of
[Shadow filtering and cascades](#shadow-filtering-and-cascades-g4-g5-sc1-25)) and the spot cone (`innerAngle`, `outerAngle`, in
radians). Its defaults are the light classes' constructor defaults, so `LightSchema.Resolve({ type })`
builds the same light as `new XLight()` (`test/light-schema.test.mjs` checks every constructor
option has a field and that a scene written with all the defaults draws the same GL calls).
The field list ends with `post` (`path: "settings.post"`, sub-fields `POST_SETTINGS_FIELDS`): the
scene's post process belongs to the same Render node but is not a `settings.render` key (see
[Scene post process](#scene-post-process-settingspost-sc1-23)); `Defaults()` leaves it out.

- **No `render`, or `render: {}`:** nothing changes. The renderer is kept and the GL calls are the
  same as before (`test/scene-render-settings.test.mjs` compares the call log's hash).
- **A field left out** keeps what the level's renderer already has (e.g. options a game passed in code).
- **Errors** throw a `SceneRenderSettingsError` before anything is built. `error.errors` lists every
  problem with its path, e.g. `settings.render.outputTransform: expected one of "none",
  "aces-fit-gamma22", "aces-fit-srgb", got "filmic"`. Unknown keys are kept and only warned about.
- **Status:** `BuildFromScene(...).render` (also `level.renderStatus`) holds
  `{ hdr: { requested, active, reason }, exposure, outputTransform, aa: { requested, mode, canvas },
  bloom: { requested, active, hdr }, batch, recreated, warnings }`.
  With `hdr: true` and no half-float extension, `active` is false and `reason` is `"no-extension"`
  (a warning is logged too). The live state, including a fallback on the first frame, is
  `renderer.hdrStatus` (`{ active, extension, reason }`, null without `hdr`).

## Scene post process: `settings.post` (SC1-23)

A scene sets its custom post process (step 4 of the pass order below) in `settings.post`;
`BuildFromScene` applies it with `renderer.SetPostProcess` (`ScenePostSettings`, `gameforgejs/3d`).

```json
"settings": { "post": { "shader": "invert", "properties": { "uAmount": 1 } } }
```

| Key | Values | What it does |
| --- | --- | --- |
| `shader` | resources.json `shaders` name (required) | A `.gfshader` whose `domain` is `post`: a full-screen pass that reads `uSceneColor` / `uSceneDepth` and writes `outColor`. |
| `properties` | `{ name: value }` | Values for the shader's declared properties (others keep the shader's defaults). A texture property may name a resources.json image. |

- **No `post`:** the renderer's post process stays as it is (a game's own `SetPostProcess`
  included) and the frame is unchanged. `post: null` removes it.
- **Errors** throw a `SceneRenderSettingsError` (message `Invalid settings.post: …`) before anything
  is built or applied: a shape error, a shader that is not loaded or whose domain is not `post`
  (`settings.post.shader`), a value wrong for its property (`settings.post.properties.<name>`).
  A property the shader does not declare, or an unknown key, is a warning (kept, ignored).
- **Status:** `BuildFromScene(...).post` (also `level.postStatus`) is `{ shader, properties, warnings }`
  (`properties`: the names set from the scene), null without `post`.
- A renderer recreated by `settings.render.hdr` gets the scene's post process, not the old one's.
- Editors: `SceneRenderSettings.Fields()` lists `post` last with `path: "settings.post"`; its
  `shader` sub-field has `resource: "shader"`, `domain: "post"` and `required: true` (a picker lists
  only `post` shaders; clearing it clears `settings.post`).

## Pass order

0. Reflection probes (G12, scenes with `ReflectionProbe`s and an EnvironmentLight) that need a
   capture: the scene 6× into each probe's RGBA16F cube, then its GGX prefilter (profiler scope
   `probes`, after the shadow pass and the local-light shadow tiles of AAA-09, scope `localShadows`). Ambient occlusion (G7, opt-in `ao`), before the scene: a half-resolution normal/depth pre-pass of
   the opaque meshes, GTAO and a denoise (profiler scope `ao`). The opaque lit programs of step 1
   multiply their ambient, hemisphere and image-based light by it (direct light is not occluded).
   Decals (AAA-06, scenes with `Decal3D`s in view): a full-resolution pre-pass of the meshes that
   receive them, then one box per decal into the decal buffer (profiler scope `decals`, see
   [Decals](#decals-aaa-06)), read before lighting by the opaque lit programs of the SSR pre-pass
   and of step 1. Contact shadows (AAA-09, opt-in `contactShadows`): a full-resolution depth
   pre-pass of the opaque meshes and the mask march (profiler scope `contact`), read by the opaque
   lit programs of step 1. Screen-space reflections (G14, opt-in `ssr`): a half-resolution normal/roughness/depth pre-pass,
   the trace over the previous frame's colour and a resolve (profiler scope `ssr`), read by the
   opaque GF_IBL programs of step 1.
1. Scene into RGBA16F (linear): opaque meshes, sky, then (G15, opt-in `volumetric`) the volumetric
   fog: a depth blit, the half-resolution march through the sun's shadow map, two bilateral blurs and
   the composite `colour · transmittance + scatter` into the scene target (profiler scope
   `volumetric`), then (G16, when a transparent mesh reads the scene) the colour/depth copy, then the
   transparent meshes. With `aa: "msaa"` this pass draws into
   a 4× multisampled twin, resolved (colour and depth) right after it. With `aa: "taa"` (AAA-07)
   it is drawn single-sampled with the frame's sub-pixel jitter, then resolved into the TAA history
   (velocity, resolve, output; profiler scope `taa`, see [TAA](#taa-aaa-07)). With `ssr`, the
   resolved colour is then copied (half resolution, mip chain) for the next frame's reflections.
2. Depth of field, then motion blur (AAA-08, opt-in), in scene-linear HDR, each from a copy of the
   frame back into the scene target (profiler scopes `dof`, `motionBlur`).
3. Bloom (H5, opt-in), in scene-linear HDR, additively into the scene target (with AAA-08 lens
   dirt, through the dirt texture), then the lens flare (AAA-08, opt-in, scope `lensFlare`).
4. Resolve: exposure, curve, encode (or the clamp in container mode).
5. `post` shader, if any (display-referred, reads an RGBA8 `ldr` target as before).
6. `ColorGrading`, unchanged, after the tone map (owner decision; Highland's grading values keep their meaning).
7. FXAA (H6, `aa: "fxaa"`), over the finished display-referred frame, to the canvas. Not with `"taa"`.

Why this order: bloom is light scattering, so it belongs to scene-linear radiance before the curve
(after the transparents, so glowing particles and spell effects bloom; after the G16 copy, so
refraction does not see bloom twice). Particles reach it with `emissive` > 1 (G17, SC1-26: the colour
times `emissive` is linear HDR; in the LDR path the 8-bit target clamps it to 1 per channel), and
`soft` particles read the same G16 depth copy, taken before the transparents. FXAA needs perceptual (encoded) luma and must see every edge
on screen, including the ones a `post` shader draws from depth (outlines), so it runs last. Grading
is per pixel, so running it before FXAA changes nothing but the edge detection's input, which is
the graded image the player sees.

With a transform, grading on and no post shader, steps 2 and 4 are **one pass**: the grading
shader reads the HDR texel through the transform (`GradingFragment({ input })`) and writes the
canvas, so no RGBA8 grade target is allocated and the frame is not rounded to 8 bits between the
curve and the grade. The pass is counted in the profiler's `grading` scope. With a post shader the
passes stay separate, in the order above, and grading uses the unchanged LDR grading program. In
container mode (no transform) the #60 passes are kept as they were.

## Bloom (H5)

`new WebGL3DRenderer(canvas, { bloom })` or the writable `renderer.bloom` (`settings.render.bloom`):
`true` for the defaults, an object to override them, `false` / null for off. Off (the default):
nothing is allocated and the GL calls are the same as before.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | `false` keeps the values without drawing (an editor toggle). |
| `threshold` | `1` | Exposed scene-linear brightness (brightest channel) where bloom starts; divided by `exposure`, so 1 means "brighter than display white before the curve" at any exposure. |
| `knee` | `0.5` | Width of the quadratic transition around the threshold (0: a hard cut). |
| `intensity` | `0.3` | Share of the thresholded light spread over the frame. |
| `radius` | `1` | Tent radius of the upsamples, in texels of each level. |
| `levels` | `6` | Mip levels (half resolution first, none under 2 px); each doubles the reach. |

The chain (`Post/Bloom.js`) is the dual filter of Jimenez 2014 (*Call of Duty: Advanced Warfare*): a
13-tap prefilter to half resolution with Karis-averaged 2×2 groups (no single-texel flicker) and the
soft threshold, 13-tap downsamples, 3×3 tent upsamples added level by level, then
`scene += intensity · level0 / levels` with additive blending (alpha kept). Dividing by the number of
levels makes the result an average of the levels' blurs, a wide point-spread function with a long
tail, so `intensity` does not change with `levels`. Levels are RGBA16F; the scene target is read
through a linear sampler object, so the targets' own texture state is untouched.

**LDR fallback:** without HDR (`hdr` off, or the half-float fallback) the same chain runs over the
8-bit display-referred frame, drawn offscreen for it (with the canvas's MSAA, resolved once). Nothing
there exceeds 1, so the default threshold blooms nothing: use a lower one (e.g. `0.8`, knee `0.2`)
for a display-referred glow, as Highland's self-tone-mapped materials need. The levels are RGBA16F
when a half-float colour-buffer extension exists, RGBA8 otherwise. `SceneRenderSettings` warns about
`threshold ≥ 1` without HDR.

`stats.bloom` is the number of levels drawn (present only when `bloom` is set); the profiler counts
the passes in its `bloom` pass and GPU scope; the ledger lists the `bloom` target (levels and bytes).

## Anti-aliasing (H6)

`new WebGL3DRenderer(canvas, { aa })` or the writable `renderer.aa` (`settings.render.aa`):

| `aa` | Frame |
| --- | --- |
| `"fxaa"` (default, #113) | See below. |
| `null` (only when given) | As before H6: the canvas's multisampling (`antialias`, a context attribute); HDR and `post` frames are drawn single-sampled (the AA they lose). |
| `"msaa"` | Every main-pass target is multisampled 4× (or `MAX_SAMPLES`): the canvas, or the HDR / post / grade targets through a multisampled twin resolved (colour and depth) after the main pass. **This is the fix for the AA lost with `post`** (and with `hdr`). On a context created without antialias the frame is drawn into a multisampled offscreen target and shown. On an antialiased canvas without post or HDR it is call-for-call the default. |
| `"fxaa"` | Single-sampled scene, then FXAA 3.11 quality (`Post/Fxaa.js`: 12 search steps, preset-39 step lengths, subpix 0.75, edge threshold 0.166, minimum 0.0833) over the finished LDR frame, as the last pass to the canvas. A frame that would end in a resolve, `post` or grading pass writes an RGBA8 `fxaa` target instead. |
| `"none"` | Single-sampled everywhere (an antialiased canvas is bypassed with an offscreen frame). |
| `"taa"` | AAA-07: single-sampled with a sub-pixel jitter, accumulated in a history before bloom and the tone map (see [TAA](#taa-aaa-07)). Replaces FXAA and MSAA. Without `EXT_color_buffer_float` it draws as `"fxaa"` (`stats.aa`). |

A new renderer asks the context for `antialias` only with `"msaa"` (or `aa: null`); an existing
context keeps its attributes. An RGBA16F twin needs a GPU that multisamples half floats; when the
framebuffer is incomplete the target stays single-sampled with one warning. A multisampled HDR
target resolves scene-linear values before the curve, so an edge between a value far above 1 and a
dark one stays harder than an LDR resolve would make it; FXAA after the curve has no such case.

**Default (#113, the owner's "FXAA by default" of AAA-GAP H6).** What "default" means in each path:

- **`new WebGL3DRenderer(canvas, options)`**: `aa` left out (undefined) is `"fxaa"`. One exception
  keeps an explicit request: `antialias: false` without `aa` is `"none"` (no anti-aliasing, the same
  frame and GL calls as before, minus `stats.aa`), so a caller that turned AA off (fixtures, the
  WebGL / WebGPU comparisons, pixel references) still gets none. `antialias: true` (the old default)
  no longer asks for a multisampled canvas. An explicit `aa` ("msaa", "none", "fxaa") behaves as
  before; `aa: null` (constructor or setter) is the pre-H6 path, for a game that needs the old frame.
- **`Level3D`, `module3D()`** create their renderer without `aa`, so games draw with FXAA.
- **`settings.render.aa` left out** in a `.gfscene`: the renderer keeps its mode, so FXAA for a
  `Level3D`; `SceneRenderSettings.Defaults().aa` (the schema default) is `"fxaa"`, and a scene that
  writes every default draws the same calls as one that writes none.
- **Editors** creating their own viewport renderer get FXAA unless they pass `aa`.
- **WebGPU** (`WebGPU3DRenderer`) has no `aa` yet (H6 parity pending): its frames are unchanged.

FXAA costs one RGBA8 target (`fxaa` in the ledger, or the offscreen frame) and one full-screen pass,
and saves the multisampled canvas. It changes only edge pixels; frames that compared the default
renderer to a stored image were re-measured in #113 (see the PR).

## TAA (AAA-07)

`aa: "taa"` (constructor, `renderer.aa`, `settings.render.aa`) with the writable `renderer.taa`
settings (`settings.render.taa`, `TAA_FIELDS`; `Post/Taa.js`):

| Setting | Default | Meaning |
| --- | ---: | --- |
| `blend` | 0.1 | Weight of the new frame where the image is still. |
| `motionBlend` | 0.5 | Weight of the new frame where the image moves 4 px a frame or more (velocity-weighted blending, linear in between). |
| `sharpness` | 0.25 | Contrast-adaptive sharpening of the output (a CAS-like 5-tap filter, 0 = none); the history itself is not sharpened. |
| `samples` | 8 | Length of the Halton(2, 3) jitter sequence (2–32). |
| `effects` | true | GTAO, SSR and volumetric fog rotate their per-pixel noise every frame, for the history to average. |

**Frame.** The main view and its pre-passes (G7 AO, G14 SSR) draw with the projection offset by the
frame's Halton(2, 3) sample (`stats.taa.jitter`, pixels); the shadow, probe and planar-reflection
passes, culling, the grass LOD and the camera object after `Render` keep the plain projection.
After the transparent meshes:

1. **Depth**: one blit into the G16 copy target (every main-pass target has a DEPTH_COMPONENT24 buffer).
2. **Velocity** (RGBA16F, `taaVelocity` in the ledger): rg = current − previous position (UV,
   without the jitter), b = the view depth the surface had in the previous frame. A full-screen pass
   reprojects every pixel's depth with the previous camera; then only the meshes that **moved** are
   drawn again: a changed world matrix, a GPU skin whose pose changed (the previous palette is kept
   per skin), CPU-deformed geometry whose positions were uploaded again (`MarkUpdated`: CPU skinning,
   morph targets; the positions being replaced are copied on the GPU first), an `InstancedMesh`
   whose instance matrices were (likewise copied), and wind (`wind`, `FoliageMaterial`, `Grass3D`) with the previous
   frame's wind clock. Their program is the standard vertex stage with its variant (skin, instancing,
   foliage, grass, alpha test) run twice, previous state then current (`VelocityVertex`); a fragment
   is kept only on the frame's visible surface (its view depth within 1% of the depth copy), so no
   depth buffer is filled again. `stats.taa.moving` counts them.
3. **Resolve** (into one of two RGBA16F histories, `taaHistory`): the current frame at the pixel's
   centre (its 3×3 jittered samples weighted by a Blackman-Harris-like kernel), the history read
   with a 5-tap Catmull-Rom filter at the position the velocity of the nearest surface of the 3×3
   neighbourhood points to, clipped in YCoCg to the neighbourhood (Salvi's variance clip inside the
   min / max box; the clip tightens from 1.25 σ to 0.75 σ with the motion), HDR colours weighted
   1 / (1 + luma). A disocclusion (all 4 history texels more than 3–8% nearer than the surface was)
   or a history off screen takes the current frame. The history keeps the view depth in alpha.
4. **Output**: the history back into the scene target, sharpened, before bloom and the tone map
   (scene-linear in HDR; the 8-bit frame in LDR, drawn offscreen for it).

**Why a separate velocity pass and not MRT.** MRT would make every program of the main pass (each
variant, ShaderMaterials, water, the sky, particles) write a second full-resolution target every
frame, and a `ShaderMaterial` has no velocity to write. The camera's motion of everything static
comes from the depth for one full-screen pass; only what moved is drawn again, so a static scene
pays a blit and three full-screen passes, and a windy meadow pays a second vertex pass of its
grass and foliage (the same work the G7 pre-pass does).

**Interactions.** `aa` is one mode: TAA replaces FXAA (no FXAA pass) and MSAA (the frame is
single-sampled; `FoliageMaterial` cut-outs use hashed alpha, which the jitter averages into
coverage instead of alpha-to-coverage). `post` shaders and grading read the resolved frame. The
history restarts (`stats.taa.reset`) on the first frame, when the camera object, the canvas size or
the HDR state changes, and on `renderer.ResetTaaHistory()` (camera cuts). One camera per renderer:
alternating cameras restart the history every frame.

**Effects.** With `effects`, the GTAO slice / step rotations, the SSR march jitter and the
volumetric march jitter are rotated by the frame's golden-ratio step (`TaaNoiseFragment`, a
`uTaaNoise` uniform in a `:taa` copy of the program); without TAA their programs are the ones they
were.

**Limits.** Transparent meshes (particles included) get the motion of what is behind them and can
smear while they move fast; a `ShaderMaterial` with its own vertex displacement moves with its world
matrix only; instance matrices of a culling / LOD `InstancedMesh` (`cullInstances`, `lod`) are taken
as unchanged (the mesh's world matrix and the wind still move it); `Grass3D` interaction spheres and
LOD widths have no previous state. **WebGPU parity pending** (the backend has no HDR or post).

Off (`aa` other than `"taa"`): no program, target or GL call changes; the `taa` settings change
nothing (`test/taa.test.mjs`); frames are byte-identical to the engine before AAA-07
(`scripts/taa-check.mjs --baseline`).

## Motion blur, depth of field, lens flare (AAA-08)

Three opt-in effects in the scene's colour space (scene-linear with `hdr`), after the TAA resolve:
depth of field, then motion blur, then (after bloom) the lens flare. Each has writable renderer
settings (`renderer.motionBlur`, `renderer.dof`, `renderer.lensFlare`, read every frame), a
constructor option and a `settings.render` key with its field list (`MOTION_BLUR_FIELDS`,
`DOF_FIELDS`, `LENS_FLARE_FIELDS`) for editors. WebGL only; motion blur and depth of field need a
renderable half float (`EXT_color_buffer_float`), and draw nothing without it. Uniforms are
`uMb*`, `uDof*`, `uFlare*` (gf_lights unchanged).

### Motion blur (`Post/MotionBlur.js`)

| Setting | Default | Meaning |
| --- | ---: | --- |
| `shutterAngle` | 180 | Share of the frame the shutter is open (film shutter angle): the blur is the motion over the frame × angle / 360, centred on the frame's time. |
| `samples` | 12 | Taps along the motion per pixel (4–32). |
| `maxBlur` | 24 | Longest blur in pixels each side of a pixel (1–64), also the tile size. |

- **Velocity**: the AAA-07 velocity target (camera motion from the reprojected depth; the meshes
  that moved drawn again with their previous state: world matrices, GPU skins, CPU skinning and
  morphs, instances, wind; PHY-01 cloth uploads its positions like CPU skinning). With
  `aa: "taa"` the TAA frame's own; otherwise the same pass runs for motion blur alone, without the
  jitter and without the resolve (no history is allocated, the effects' noise is not rotated).
- **Tile max / neighbour max** (McGuire et al. 2012): the longest blur vector of each `maxBlur`
  tile (two separable passes), then of its 3×3 tiles (a diagonal one only when it moves towards
  the tile).
- **Reconstruction** (full resolution): `samples` taps along the neighbourhood's vector with a
  per-pixel jitter, weighted by McGuire's cases with a soft depth compare (2% of the depth): a
  blurred foreground over a still background and the other way round. A tile without motion
  returns the pixel unchanged, so a still camera over a still scene draws exactly the frame
  without motion blur.
- A camera cut (`ResetTaaHistory()`, another camera object, another size) and a frame after
  frames without TAA or motion blur start the velocity over (no motion on that frame).

### Depth of field (`Post/DepthOfField.js`)

| Setting | Default | Meaning |
| --- | ---: | --- |
| `focusDistance` | 10 m | Distance in focus (`autoFocus: "off"`). |
| `fStop` | 2.8 | Aperture f-number. |
| `focalLength` | 0 mm | Focal length; 0 takes the one a `sensorHeight` sensor needs for the camera's field of view. |
| `sensorHeight` | 24 mm | Converts the CoC on the sensor to pixels. |
| `autoFocus` | `"off"` | `"center"`: the mean depth of 5 taps at the middle of the screen (a 1×1 GPU pass, no read-back); `"target"`: the view distance of `focusTarget`. |
| `focusTarget` | null | A world point, an object with a transform / position, or (scenes) a node id that `Level3D` resolves. |
| `shape`, `rotation` | `"circle"`, 0° | Bokeh: a round aperture or six blades, turned. |
| `maxRadius` | 16 px | Largest CoC radius (cost grows with it). |
| `quality` | `"medium"` | Gather taps at half resolution: 25 / 49 / 81. |
| `tiltShift`, `tiltShiftCenter`, `tiltShiftWidth` | 0, 0.5, 0.15 | Tilt-shift: the CoC follows the screen height (a sharp band) instead of the depth. |

- **CoC** (thin lens, signed): `c = A · f / (S − f) · (z − S) / z` with `A = f / fStop`, radius in
  pixels `c / 2 / sensorHeight × height`, clamped to `maxRadius` (`DofCircleOfConfusion`).
- **Prepare** (half resolution): colour and CoC of each 2×2 block, one side of a depth edge only
  (the texels in front of the focus when there are any, else the farthest ones).
- **Tiles**: largest near / far CoC per tile (two passes) and the near one dilated over 3×3 tiles.
- **Gather** (half resolution, two outputs): rings of taps (turned per pixel) over the largest
  radius that can reach the pixel, a circle or a hexagon. Scatter as gather: a tap counts where
  its own disc covers the pixel, divided by the disc's area. *Far field*: the tap's CoC is limited
  by the pixel's own (no halo either way). *Near field*: taps in front of the focus, their coverage
  summed into an alpha (the blurred foreground spreads over what is behind it).
- **Fill**: a 3×3 tent over both fields (the far one weighted by CoC).
- **Composite** (full resolution): the far field upsampled with weights on the CoC (no bleeding
  across depth edges) from 1 px of CoC, then the near field over it.
- Orthographic cameras: no depth of field (tilt-shift still).

### Lens flare and lens dirt (`Post/LensFlare.js`)

| Setting | Default | Meaning |
| --- | ---: | --- |
| `intensity` | 0.5 | Strength of the screen-space flare. |
| `threshold` | 1 | Exposed brightness that flares (LDR frames need < 1). |
| `ghosts`, `ghostSpacing` | 4, 0.3 | Ghosts mirrored through the centre (`FlareGhostPositions`). |
| `halo`, `haloRadius` | 0.25, 0.45 | The halo ring. |
| `chromatic` | 0.006 | Chromatic aberration of ghosts and halo. |
| `starburst` | 0.5 | Radial streaks over the flare, turning with the camera. |
| `dirt`, `dirtTexture` | 0, `""` | Lens dirt over bloom and flare (`bloom · (1 + dirt · texture)`); `""`: a generated texture. |
| `sprites` | false | Sprite flares on lights with a `flare` value. |

- **Screen-space flare** (Chapman 2013): a bright pass at half resolution (a plain 2×2 mean and the
  bloom's soft threshold: no Karis weighting, which would remove the small bright points flares come
  from), downsampled to a quarter, ghosts and halo there, a tent, and an additive composite with the
  starburst and the dirt.
- **Lens dirt**: with `dirt` > 0 the bloom composite gets the dirt program (bloom unchanged otherwise).
- **Sprite flares**: `DirectionalLight` / `PointLight` / `SpotLight` (and `LightSchema`) `flare`
  (0 by default): a glow with rays at the light, discs, a hexagon and a ring along the line through
  the centre (`FlareSpritePositions`). Visibility is a **depth test in the vertex stage** (16 taps of
  the frame's depth around the light; the sun shows where the sky does; a point light is tested a
  little in front of itself, so its own bulb mesh does not hide it), so occluders hide them without a
  query read-back; they fade at the screen edges. At most 8 lights.

### Per-camera overrides and sequences

`PerspectiveCamera.dof` / `.motionBlur` (constructor options too): partial settings over the
renderer's for frames drawn with that camera, read every frame and never validated (invalid values
are ignored), so they can be animated; `{ enabled: true, … }` turns the effect on for that camera
alone, `{ enabled: false }` off. In scenes, the `CameraLens` component of a `Camera3D` node
(`NODE_COMPONENT_SCHEMAS.CameraLens`: `dof` / `motionBlur` `"scene" | "on" | "off"`,
`focusDistance`, `fStop`, `focalLength`, `autoFocus`, `focusTarget`, `shutterAngle`) is applied to
the level's camera while a sequence's camera shot looks through that node (`Level3D.FollowShot`),
and sequences key it with property tracks (`CameraLens.focusDistance`, `CameraLens.fStop`, …).

### Stats, profiler, ledger

`stats.motionBlur` (1 / 0), `stats.dof` (`{ drawn, focus, focalLength }`; focus −1 with
auto-focus on the GPU), `stats.lensFlare` (`{ drawn, sprites }`), present while the effect is set.
Profiler scopes `dof`, `motionBlur` (after `taa`) and `lensFlare` (after `bloom`). Ledger targets
`postCopy` (the frame copy each effect reads), `dof*`, `motionBlurTiles*`, `flare*`.

### Measured

`scripts/aaa08-check.mjs` (SwiftShader, 1280×720 unless noted):

- **Off = identical**: hashes equal to the master engine (`--baseline`, 640×360) in LDR + FXAA,
  HDR + bloom + FXAA, MSAA, HDR + TAA, HDR + SSR + volumetric + AO + local shadows + decals, and
  HDR + TAA + water. Each was checked with the effects left out, `false` / `null`,
  `{ enabled: false }`, a camera override `{ enabled: false }` and lights with `flare: 0` (24 / 24).
- **Motion blur against the analytic motion**:
  - A quad moving (24, 12) px a frame, shutter 360°: smear direction 24.8° against 26.6°. Half-length
    12.1 px against 13.4 px, and 11.2 px with TAA.
  - A camera turning 0.03 rad a frame (f = 772 px, shutter 180°: ±5.8 px): edge ramp (10–90%)
    8 px, against 8.5 px for the reconstruction's kernel at that length, with and without TAA.
  - A still street under a still camera: the frame is byte-identical to the one without motion blur
    (FXAA and TAA).
- **Depth of field**:
  - CoC against the thin lens (edge ramp on planes at 2 / 3 / 6 / 12 / 60 m, focus 4 m, f/1.2,
    85 mm): measured radius 24.4 / 8.1 / 8.1 / 16.2 / 23.2 px against 23.1 / 7.7 / 7.7 / 15.4 /
    21.5 px (+5–8%, the fill tent). A plane in focus: 0 px change.
  - Foreground bleed: a box at 1 m over a wall in focus spreads 29 px past its silhouette (CoC
    clamped to `maxRadius` 32).
  - No halo: a box in focus over a wall blurred 44 px. The box's colour in the wall around it is
    0.0000 (0.00% of pixels > 0.05), and the box itself changes by 0.0000.
  - `autoFocus: "center"` focuses the box.
- **Lens flare**: ghost centroids 0.4–0.8 px from `FlareGhostPositions`, sprite centroids 0.5–1.6 px
  from `FlareSpritePositions`. A wall in front of the sun hides the sprites completely (energy 0.0
  against 7144).
- **Cost** (SwiftShader, relative only; street HDR + bloom + FXAA, camera walking; 453 ms off, ±5%
  run to run):
  - motion blur +38%
  - DOF medium +31%, DOF high hexagon +27%
  - lens flare with dirt and sprites +34%
  - all three +59%, all three + TAA +72%

  In software the full-resolution reconstruction and composite passes dominate.

**Limits.** Transparent meshes carry the motion of what is behind them (as TAA); motion blur
reads the colour after depth of field, so a blurred foreground is smeared with its own motion only
where the velocity covers it; the near field is a half-resolution layer (thin foreground objects
lose detail as they blur, as in every gather DOF); the sprite flares' depth test samples a 4×4
footprint around the light (a thin occluder hides part of the flare); the dirt texture is not
corrected for the screen aspect. **p95 on the RTX 3060 pending** (owner measurement). **WebGPU
parity pending.**

Off (left out, `false` / `null`, `{ enabled: false }`, a camera override `{ enabled: false }`,
lights with `flare: 0`): no program, target or GL call changes (`test/aaa08.test.mjs`); frames are
byte-identical to the engine before AAA-08 (`scripts/aaa08-check.mjs --baseline`).

## Shadow filtering and cascades (G4, G5, SC1-25)

The shadow-casting `DirectionalLight` (and the scene `Light` component, through `LightSchema`) has
opt-in fields. Their defaults draw byte-identical frames: the default lit programs and their GLSL
are unchanged, and no new GL call is made.

| Field | Default | Meaning |
| --- | --- | --- |
| `shadowFilter` | `"pcf3x3"` | `"pcf3x3"`: the original 3×3 PCF. `"poisson"`: 16 Poisson taps rotated per pixel, radius `shadowRadius`. `"pcss"`: a 16-tap blocker search, then Poisson taps over a penumbra of (receiver − blocker distance) × tan(`shadowLightAngle` / 2), both capped at 32 texels. |
| `shadowRadius` | `1.5` | Poisson radius in texels of the first cascade (the same world radius in every cascade, at least one texel). |
| `shadowLightAngle` | `0.02` | PCSS: the light's angular diameter in radians (the sun is about 0.0093). |
| `shadowCascades` | `1` | 1: the single map fitted to the view, as before. 2–4: cascaded shadow maps over the view depth from the near plane to `shadowDistance`, each `shadowMapSize`² (one layer of a `DEPTH_COMPONENT24` texture array, listed as `shadowCascades` in the ledger). |
| `shadowCascadeSplit` | `0.75` | Split lambda between uniform (0) and logarithmic (1) splits. |
| `shadowCascadeBlend` | `0.1` | Share of each cascade cross-faded into the next; the last one fades out to lit. |
| `shadowCascadeFit` | `"sphere"` | `"sphere"`: splits from the camera's near plane, each cascade boxed around its slice's bounding sphere. `"visible"` (#84): the split range is the view depth the visible meshes cover (`RenderQueue3D.DepthRange`: their bounds clipped to the frustum, per frame, rounded to 1/8 octave), and each cascade is a square box around the visible part of its slice (frustum slice ∩ the visible meshes' height band and bounds, plus the previous cascade's blend band and the filter's reach), sized in steps of 1/64 of the sphere's box and never larger. Use λ ≥ 0.9 with it. |

The filters and cascades are variants of the lit programs (`GF_SHADOW_POISSON`, `GF_SHADOW_PCSS`,
`GF_SHADOW_CSM`): `ShadowVariant.js` swaps gf_lights' `readShadow()` for `gf_shadow.glsl`'s, in the
built-in lit program and in ShaderMaterials that include `gf_lights`. They compare depths by hand
(no comparison sampler yet, H4) with a receiver-plane depth bias, so `shadowBias` keeps its size in
texels in every cascade. Each cascade is a light-space box around the bounding sphere of its slice,
computed from the camera's parameters only, with its origin snapped to whole texels: it neither
shimmers nor changes size as the camera moves or turns. With `shadowCascadeFit: "visible"` the box
is tighter and its origin is snapped the same way, so the grid stays fixed in the world while the
camera moves; the boxes resize (all at once, not sub-texel shimmer) only when the nearest visible
surface moves by more than 1/8 octave or the view direction / visible bounds change a box by a step.
`renderer.shadowCascades` reports the splits, radii, texel sizes, bytes, the fit and (for
`"visible"`) the visible depth range of the last frame. A ShaderMaterial with its own `sampler2D uShadowMap`
(not gf_lights) reads no shadow while cascades are on. The shadow pass, every cascade included, runs
before step 1 of the pass order, as before; WebGPU does not have these options yet.

## Many local lights (SC2-09)

gf_lights shades a surface with at most 4 point and 2 spot lights (its uniform arrays are
unchanged). A scene with more (a night road: street lamps and headlights) used to light every mesh
with the first 4 + 2 of the scene's list. With `lightSelection: "auto"` (the renderer's default;
`renderer.lightSelection` is writable) each lit mesh drawn gets its own 4 + 2, chosen on the CPU per
frame from its world bounding sphere (`Light/LightAssignment.js`, `renderer.lightAssigner`):

- score = intensity × luminance(colour) × gf_lights' `(1 − d / range)²` at the sphere's nearest
  point × (spots) the cone smoothstep at the sphere's nearest direction; equal lamps rank by distance;
- hysteresis: a light keeps its slot until another scores more than 1.1× the weakest member; the
  score ignores the camera, so camera moves never change a set;
- fade: with more relevant lights than slots, each assigned light's intensity is scaled by
  `clamp((s − 1.1 T) / (0.5 T), 0, 1)` (T = the 5th / 3rd best score), so a light enters or leaves a
  set at weight 0 (no pop). With 4 / 2 or fewer relevant lights every weight is 1.

The mesh's arrays are uploaded whole (`uniform3fv` / `uniform1fv` on slot 0), each only when it
differs from what the program holds. It runs inside step 1 (no new pass). Scenes with ≤ 4 point and
≤ 2 spot lights draw byte-identical frames (the once-per-frame upload of before); `lightSelection:
"scene"` restores the first-4 + 2 rule. `stats.lights` (only in per-mesh frames) reports the
counts, set changes and CPU ms. Point and spot shadows are AAA-09's (next section). Split big meshes
(a whole road as one mesh is lit by its own 4 lamps only). WebGPU does not have it yet.

## Local light shadows and contact shadows (AAA-09)

**Point and spot shadows** (`Light/LocalShadows.js`). Opt-in per light: `castShadow: true` on a
`PointLight` / `SpotLight` (or the scene `Light` component; `LightSchema` lists the fields, so the
editor's inspector shows them). A scene without one draws byte-identical frames: no target, no pass,
no program change. The renderer's `localShadows` (`settings.render.localShadows`) sizes the atlas
and the budget; `false` turns every local shadow off.

| Light field | Default | Meaning |
| --- | --- | --- |
| `castShadow` | `false` | Draw a shadow map for this light (within the budget). |
| `shadowMapSize` | `512` | Largest tile side (a point light has six, one per cube face); rounded up to a power of two. |
| `shadowBias` | `0.5` | Depth bias in texels of the map at the receiver. |
| `shadowNormalBias` | `0.5` | Receiver offset along its geometric normal, in texels of the map. |
| `shadowStrength` | `1` | Share of the light a shadow removes. |
| `shadowNear` | `0.1` | Near plane of the map: casters closer to the light (the lamp's own head) do not cast. |
| `shadowFilter` | `"pcf"` | `"pcf"`: a 3×3 box of bilinear depth tests (16 texel reads, stable under TAA). `"pcss"`: PCSS-lite, a 16-tap blocker search then a 16-tap rotated Poisson filter whose radius is `shadowLightSize · (receiver − blocker) / blocker / 2` (≤ 16 texels; ≤ the guard band on cube faces). |
| `shadowLightSize` | `0.1` | PCSS: the emitter's world size. |
| `shadowPriority` | `1` | Multiplies the light's screen-size priority. |
| `shadowUpdate` | `"auto"` | `"auto"`: the tiles are drawn again only when needed (below); `"always"`: every frame. |
| `contactShadows` | `false` | Contact shadows for this light too (up to three local lights; `DirectionalLight.contactShadows` defaults to `true`). |

| `localShadows` field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | false: no local shadows (the values are kept). |
| `atlasSize` | `2048` | Side of the one `DEPTH_COMPONENT24` atlas every light's tiles share (16 MiB; ledger target `localShadowAtlas`). |
| `maxLights` | `8` | Lights with a shadow record per frame at most. |
| `minResolution` | `64` | Smallest tile. |

- **Atlas, not cube maps.** One sampler for every local light: WebGL2 guarantees 16 fragment
  samplers and the layered terrain programs already use them all, so a cube map or a texture per
  light was not possible. A spot light takes one square tile (a perspective map over its cone, at
  most ~80° half-angle); a **point light takes six tiles, one per cube face** (90° plus a guard band of
  2 texels, 6 with PCSS, so the filter never leaves the face; no seamless-cube support needed, and the
  same filter code as a spot). Dual-paraboloid maps were rejected: their projection is not linear, so
  casters would need tessellation and the seam still shows. Tiles are powers of two packed largest
  first along a Z-order curve (no gaps: a set fits exactly when its area does).
- **Budget and priority.** Every frame the lights with `castShadow` whose range sphere touches the
  view are ranked by `range / distance × shadowPriority` (screen size); the first `maxLights` get a
  record. A tile's size follows the light's diameter on screen (with ±0.75-octave hysteresis), capped
  by `shadowMapSize`; when the tiles do not fit, the least important lights are halved, then dropped.
  A light past the budget lights its surfaces unshadowed (also in the per-object selection of SC2-09:
  each light slot uploads its record or −1). `renderer.localShadowLayout` lists the records.
- **Cache.** The atlas persists. A tile is drawn again only when its light changed (position,
  direction, range, cone, near plane, size, place), the atlas layout changed, or a caster inside its
  frustum appeared, disappeared, moved (world matrix, geometry or instance version) or animates
  (GPU / CPU skinning, `wind`, FoliageMaterial and Grass3D, a ShaderMaterial vertex stage, per-instance
  LOD). Static lamps over a static street are drawn once; a car passing redraws only the faces it is in.
- **Depth test.** Depths are compared as linear distances along the tile's axis. The receiver plane
  (Isidoro 2006) comes from the geometric normal (screen derivatives): over a plane, 1 / z of a
  perspective map is affine in its texel position, so every tap of the kernel compares the texel's
  stored depth with the receiver's own depth along that texel's ray. That removes acne from wide
  kernels and grazing light without a large constant bias (gradient capped at ¼ of 1 / z per texel).
  `shadowBias` and `shadowNormalBias` are in texels at the receiver, so they keep their meaning at any
  range or tile size.
- **Where.** GF_LOCAL_SHADOWS, a variant of every lit program of a frame that has a record (built-in
  and ShaderMaterials with gf_lights; legacy, `ggx`, IBL, wet, splat, layered terrain, foliage),
  multiplies each point / spot term of gfLighting() / gfLightingPbr() by its light's visibility; meshes
  with `receiveShadow: false` skip it. Casters are drawn with the directional shadow's depth programs
  (skinning, instancing, wind, foliage / grass cut-outs). With `volumetric.localLights`, the shafts of
  local lights with a map are shadowed too (one depth test per march step). A program past the GPU's
  sampler limit drops contact shadows, then local shadows (warned once).
- `stats.localShadows` (`lights`, `candidates`, `views`, `rendered`, `cached`, `casters`, `texels`,
  `atlasSize`, `ms`) while the scene has such a light; profiler scope `localShadows` (draws counted per
  pass). Uniforms `uLocalShadow*` (gf_lights unchanged).

**Contact shadows** (`Post/ContactShadows.js`, `contactShadows`: `length` 0.3, `thickness` 0.15,
`steps` 12, `intensity` 1, `maxDistance` 40, `localLights` true). A full-resolution depth pre-pass of
the opaque meshes (`DEPTH_COMPONENT32F`, the casters' depth programs, the main view's projection
with TAA's jitter), then a full-screen march: from each pixel `steps` samples over `length` towards
the light (jittered per pixel, rotated per frame under TAA), occluded where the ray passes behind a
surface within `thickness`; faded at the screen edges and towards `maxDistance`. The RGBA8 mask holds
the first directional light (r, when its `contactShadows` is true) and up to three local lights with
`contactShadows` (g, b, a: the most important records; a light without `castShadow` gets a
contact-only record). GF_CONTACT_SHADOWS multiplies the directional term (and `gfKeyLightColor`) of
the opaque lit meshes of the main pass by r; the local lights read their channel. Ambient, hemisphere
and IBL are not touched; transparent meshes do not read it. `stats.contactShadows` (`drawn`, `casters`,
`lights`); profiler scope `contact`; ledger target `contactShadows` (8 B per pixel). Uniforms `uContact*`.

Limits: a spot's cone is shadowed up to ~80° half-angle (wider cones are unshadowed past it); lights past
`maxLights` and lights a mesh gets past the budget are unshadowed; the cache treats every animated
caster as moving (a Grass3D field under a lamp redraws its tiles every frame); contact shadows only see
what is on screen and treat everything as `thickness` thick; the WebGPU backend has neither.

## Reflections (G12, G14)

Both are opt-in and live in the GF_IBL path of `brdf: "ggx"` materials (a scene needs an
`EnvironmentLight`; the probes and the rays replace its specular radiance before the split-sum, so
each material's own Fresnel and BRDF apply). Without them no program, target or GL call changes.

- **Reflection probes** (`ReflectionProbe`, `Light/ReflectionProbe.js`; the `ReflectionProbe` node
  component in `NODE_COMPONENT_SCHEMAS`): a cube captured at the node's position (opaque and
  transparent meshes, sky; `mesh.reflect = false` leaves a mesh out), GGX-prefiltered with the M4
  program, optional SH9 irradiance (`irradiance`). Influence box `size` / `center` with
  `blendDistance`; `boxProjection` (parallax correction); `mode` `"once"`, `"onChange"`,
  `"realtime"` (within `renderer.probeBudget` steps per frame, 12 per update).
  `renderer.BakeReflectionProbes(scene)` captures every probe now (an editor's "Bake"). Each mesh
  takes the 2 probes that weigh most at its bounding sphere; per pixel the smaller box covers its
  weight, the other the rest and the environment what remains (no pop across boxes).
- **SSR** (`ssr`, `Post/Ssr.js`): half resolution, linear march with binary refinement (Hi-Z needs
  a min-depth pyramid WebGL2 can only build with log2(size) extra passes per frame), cone by
  roughness through the previous colour's mips, fades (roughness, screen edge, distance, rays towards
  the camera, thickness), the probe / IBL where a ray misses. `stats.ssr` is 1 in frames that traced
  (the first frame has no previous colour yet). Wet surfaces (GF_WET) take it like any ggx surface:
  their puddles (roughness 0) and wet film reflect the street.

`npm run check:reflections` measures them (see Checks).

## Decals (AAA-06)

Projected box decals (`Decal3D`, `Decal/Decal3D.js`; the `Decal` node component in
`NODE_COMPONENT_SCHEMAS`, so the editor's inspector lists its fields; `Decal3D.Fields()`): puddles,
wet patches, cracks, graffiti, blood, road markings. `scene.Add(decal)` keeps it in `scene.decals`;
a `SceneDocument` node with a `Decal` component becomes a manifest `decals` entry (its world matrix;
with `transforms` the decal follows its node). Opt-in: without a decal that draws (enabled, in view,
some mesh in its layers) no pass, program, target or GL call changes.

- **Box**: the node's transform times `size` (width X, projection depth Y, length Z). It projects
  along the box's −Y: u along +X, v along −Z. A wall decal is a box rotated so its −Y points into the
  wall (`rotation: [π/2, 0, 0]` for a wall facing +Z).
- **Decal buffer** (as UE4's DBuffer decals, before lighting, so decals are lit, shadowed,
  reflected and tone mapped like the surface, in LDR and HDR): a pre-pass of the opaque meshes that
  share a layer with a decal in view (depth `DEPTH_COMPONENT32F`, RGBA8 geometric normal + decal
  layers, with the main view's projection, TAA jitter included), then the back faces of every decal
  box (the camera may be inside; no depth test): each pixel reconstructs its world position from the
  depth, keeps the points inside the box and blends three RGBA8 layers of one 2D array texture
  (albedo; world normal; roughness, metallic, emissive ÷ 16) "over", premultiplied, alpha = what is
  left of the surface. Texture gradients come from the neighbour pixel on the same surface (nearer
  depth), so the mip level does not jump at depth edges.
- **Receiving**: GF_DECALS, a variant of the built-in lit program (legacy, `ggx`, IBL, wet, splat and
  layered terrain), composites the surface's albedo, normal, roughness and metallic under the three
  layers at its pixel after its own surface code (normal / ORM maps, SurfaceMaterial, terrain layers)
  and before the wet film, the lighting and the SSR pre-pass (puddle decals reflect through SSR),
  and adds the emissive glow. Only meshes of the pre-pass read it: `mesh.decalLayers` (bits;
  default "auto": 1 for opaque lit meshes, 0 for skinned ones) against the decal's `layerMask`.
  FoliageMaterial, WaterMaterial, transparent, unlit and ShaderMaterial surfaces receive none.
- **Fades**: `angleFade` [start, end] degrees between the surface's geometric normal and the
  projection axis (default [40, 60]: nothing past 60°, so a decal across a kerb does not stretch down
  its side, at most 2×), `edgeFade` (side faces), `depthFade` (top and bottom faces).
- **Channels**: `albedoBlend`, `normalBlend` (with a `normalMap`; without one `flatten` pulls the
  surface's normal map towards its geometric normal, for puddles), `surfaceBlend` (`roughness` ×
  ORM G, `metallic` × ORM B, `emissive` × the decal colour). `order` sorts the blend; `uvOffset` /
  `uvScale` pick an atlas tile.
- `stats.decals` (`decals`, `visible`, `receivers`, `ms`: CPU of the pass) while the scene has
  decals; ledger target `decals` (20 B per pixel). Uniforms `uDecal*`.

Limits: one decal buffer sample per pixel (with `aa: "msaa"` the edges of a decal inside a surface
are per pixel, not per sample); the decal's emissive multiplies the blended decal colour (overlapping
emissive decals mix); the normal is the geometric normal bent by the decal's map (a receiver's own
normal map shows only through `normalBlend` < 1); the WebGPU backend has no decals.

## Water 3: flow maps, rivers, waterfalls, wet banks (AAA-10)

All opt-in: a `WaterMaterial` without a `flowMap` or `vertexFlow`, and a terrain without a wet band
(or with one but no water to follow), draw exactly the programs and GL calls they drew before.

- **Flow** (GF_FLOW, `Shader/FlowVariant.js`; a variant of the GF_WATER program, after
  GF_SCENE_COPY). The flow comes from a `flowMap` (linear texture over the surface UV: rg = flow,
  0.5 still, times `speed`; b = painted foam) or from the geometry's COLOR_0 (`vertexFlow`: rg = flow
  in pattern units per second, b = speed change along the flow in 1/s, a = width across in metres,
  which River3D and Waterfall3D write). `flowSpace: "world"` patterns in world x/z; `"uv"` in the
  strip's own space (x = (u − 0.5) × width, y = v = arc length), so a curving river streams along its
  banks. The ripple, tone and foam noise are advected in **two phases** half a `flowPhase` apart,
  cross-faded with weights that reach 0 when a phase restarts, so the pattern never stretches more
  than one period of travel; `flowEnergy` (default on) divides the blend's deviations by
  √(w0² + w1²) so its variance stays that of one sample (the linear blend loses half of it mid-way:
  pulsing). `FlowPhases` / `FlowBlend` in `Water/WaterFlow.js` are the CPU twins.
- **Foam**: bank band (UV, or the scene depth with absorption), speed change × `foamAcceleration`
  (vertex: the CPU's |dv/ds|; map: the screen-space gradient of the speed along the flow), the
  map's painted foam, steep water (1 − |n.y| × `foamSteep`: a falling sheet) and, with the scene
  copy, water shallower than `foamDepth` (shores, rocks).
- **River** (`River3D`: the `River` component on a `Path3D` node, or a `River3D` node with `Path` +
  `River`). The Path's points (`[x, y, z]` or `{ position, width }`) are the centre line, the water
  level and the width; `depth` / `depths` (per point) the channel. Rings every `step` metres (chunk
  seams shared bit for bit), level across, `overlap` metres into each bank (the edge is where the
  water meets the ground). Speed: `speed` scaled by continuity (width × depth), raised by the slope
  (`slopeSpeed`, up to `maxSpeed`): a steep stretch is a fast, foaming sheet. A terrain modifier
  `{ type: "carveRiver", path }` cuts the bed (level − depth × (1 − (d/h)²), exactly the level at the
  water's edge, a rising bank blended back over `bank`; square ends). With `lowerOnly` (opt-in) the
  bed and the bank only lower the terrain, so a pond or slough lower than the bank stays open to the
  river instead of being raised into a levee along its edge. An editor path gizmo for the
  points is planned (today: the Path's `points` list in the inspector).
- **Waterfall** (`Waterfall3D` node, `Waterfall` component): a two-sided sheet along the ballistic arc
  from the lip (`width`, `height`, `lipSpeed`), its flow the fall speed (× `speed`), a pool around
  the impact (radial flow and foam, absorption / refraction / depth foam), `mistSettings` (soft G17
  particles that `Level3D` emits at `impact` when `mist` > 0) and the `spray` hook (impact point,
  speed, rate) for a game's own effects.
- **Wet band** (GF_WET_BAND, `Shader/WetBandVariant.js`; vertex attribute 13). `Terrain`'s `wetBand`
  (width, m), `wetBandHeight`, `wetDarken`, `wetRoughness`, `wetBreakup`, `wetSources` (ids; empty:
  all water). `Terrain3D.SetWetBand(sources)` (the scene calls it after the modifiers) bakes per
  vertex the larger of the distance outside the water's edge and the height above its level × width
  / height; the shader darkens the albedo and lowers the roughness by `1 − smoothstep(0, width, d)`
  after the splat / terrain layers and before decals (a puddle decal composes over it), the wet film
  and lighting. `Terrain` also exposes `wetness`, `puddleMask`, `puddleScale` (the TerrainMaterial's
  GF_WET film and puddles).
- **Interplay**: the water's geometry is still, so its TAA velocity is the camera's (from depth);
  the pattern moving over it is marked **reactive**: a flowing surface writes `1 + flowReactive` into
  the velocity alpha, and the resolve weighs the new frame by at least that (`FlowResolveFragment`;
  only while flowing water is in view). Water takes no probes or SSR (as before); volumetric fog and
  local / contact shadows apply as to any lit water. Uniforms `uFlow*`, `uWetBand`.

Limits: the flow map is sampled over the mesh UV (no world-space flow textures); flow from the map
derives its foam from screen-space derivatives (noisy on distant, small surfaces); the river is level
across (no superelevation on bends) and rides the path's y (no automatic level from the terrain); a
river's banks use the path's width (no separate bank profile); the waterfall pool is a rectangle; the
wet band is baked per terrain vertex (its edge is as sharp as the grid, softened by the breakup
noise) and is not in the SSR pre-pass (wet banks do not sharpen SSR); no WebGPU parity.

## Fallback

The transform needs `hdrActive`. When the GPU cannot render to half floats, `exposure` and
`outputTransform` are ignored and the frame is exactly the LDR path's: applying a curve to an
already clamped 8-bit frame cannot recover highlights. Check `renderer.hdrActive` to choose
display-referred materials (the default) on that path.

## Checks

- `npm run check:water3` (Playwright, `--baseline <dir>` adds the byte comparison with another
  engine checkout; `--assets` takes Poly Haven CC0 maps for the screenshots): AAA-10 off = identical
  frames (LDR + FXAA, HDR + bloom + FXAA, MSAA, HDR + TAA, SSR + volumetric + AO + decal + spot
  shadow; flow options without a map, a band without water), the pattern's motion against the
  spline's tangent and a vortex flow map (block matching), the phase blend's energy over two periods
  (energy blend vs linear), the river mesh (seams, watertightness, bank conform after `carveRiver`),
  the wet band's width against its CPU twin (1 / 2 / 4 m, layered terrain, puddle decal), TAA smear
  with and without the reactive mark, everything together without GL errors, costs and screenshots.
  `test/water3.test.mjs` pins the GL hashes against master and covers the GLSL edits, CPU twins,
  River3D, carveRiver, the wet band, Waterfall3D and the scene pipeline.
- `npm run check:local-shadows` (Playwright, `--baseline <dir>` adds the byte comparison with
  another engine checkout): AAA-09 off = identical frames (LDR + FXAA, HDR + bloom + FXAA, MSAA, AO,
  TAA, SSR + volumetric local lights + AO + decals; no `castShadow` light, `localShadows: false`,
  contact shadows off), a box's shadow from a spot and from a point light against the analytic shadow
  (IoU, edge error in px and in shadow-map texels), acne and peter-panning across the bias at steep
  and grazing light, the cache (static, a caster moving in / out of range, the light moving,
  `"always"`), the budget and tile sizes, TAA / fog / decals / terrain / grass, contact shadows (rocks,
  false positives on a flat plane, TAA stability), costs and screenshots. `test/local-shadows.test.mjs`
  pins the GL hashes against master and covers the settings, schema, packing, priority, face matrices,
  GLSL edits, cache, budget and contact passes.

- `npm run check:aaa08` (Playwright, `--baseline <dir>` adds the byte comparison with another engine
  checkout; `--out <dir>` writes screenshots at twice the size): AAA-08 off = identical frames (LDR +
  FXAA, HDR + bloom + FXAA, MSAA, HDR + TAA, SSR + volumetric + AO + local shadows + decals, water),
  motion blur direction and length against the analytic motion (a moving quad, a turning camera),
  no blur on a still scene, the DOF CoC against the thin lens, foreground bleed and no halo, flare
  ghost and sprite positions and their occlusion, costs, and the DOF portrait / race motion blur /
  sunset flare screenshots. `test/aaa08.test.mjs` covers the settings, CPU references, camera
  overrides, `CameraLens`, the passes and the off frames call for call.

- `npm run check:taa` (Playwright, `--baseline <dir>` adds the byte comparison with another engine
  checkout): AAA-07 off = identical frames (LDR + FXAA, HDR + bloom + FXAA, MSAA, AO, SSR +
  volumetric), still image and variants without GL errors, grass against the sky (the AAA-04
  shimmer measurement, FXAA vs TAA), ghosting on a camera track with wind against 16× SSAA, trails
  of a stopping object (world matrix, instance, CPU-deformed), effect accumulation (SSR, GTAO,
  volumetric), costs and screenshots. `test/taa.test.mjs` covers the settings, jitter, the velocity
  stage, the passes, previous-frame state and the FXAA fallback.

- `npm run check:decals` (Playwright, `--baseline <dir>` adds the byte comparison with another
  engine checkout): AAA-06 off = identical frames (LDR + FXAA, HDR + bloom + FXAA, MSAA, AO, TAA,
  SSR + volumetric; a disabled decal, one out of view, one without receivers), the projection of a
  UV-coded decal on a plane, a slope and a cylinder against the analytic surface, no decal pixels on
  meshes outside the layer mask, the angle fade against its CPU twin, TAA / HDR / MSAA / SSR /
  layered terrain without GL errors, costs and screenshots. `test/decals.test.mjs` pins the GL
  hashes against master and covers the schema, CPU twins, GLSL edits, passes and manifest.
- `npm run check:reflections` (Playwright, `--baseline <dir>` adds the byte comparison with another
  engine checkout): G12 / G14 off = identical frames (LDR, HDR + bloom + FXAA, MSAA, AO,
  volumetric) and on without GL errors, SSR against the planar reflection on a flooded floor, box
  projection against the planar reflection in a room (block-matching misalignment), no pop across
  probe volumes, the wet night street screenshots and the costs. `test/reflections.test.mjs` pins
  the GL hashes against master and covers the variants, passes, budget and schema.
- `npm test`: `test/hdr-target.test.mjs` (container, fallback, ledger),
  `test/scene-render-settings.test.mjs` (`settings.render`: validation paths, recreate, status) and
  `test/output-transform.test.mjs` (defaults identical, defines per transform, fused or separate
  passes, CPU references of the ACES fit and the sRGB OETF).
- `npm run check:hdr-parity`: container mode against HDR off, ≤ 0.01 / 0.01%.
- `npm run check:bloom-fxaa` (Playwright, headless Chromium): bloom off = byte-identical, bloom
  against a CPU reference of the chain (HDR and LDR), `aa: "msaa"` with post / HDR against the
  antialiased canvas frame, FXAA edge error against supersampling, and per-frame costs. See
  `test/bloom-fxaa.test.mjs` for the pass order, targets and lifecycle.
- `npm run check:post-settings` (Playwright): `settings.post` through `BuildFromScene`. A scene
  without `post` is byte-identical to the same scene built without it (with and without
  `settings.render`); an inversion `post` gives 255 minus the frame without it within ±1 (measured:
  0 differing pixels at 1280×720, LDR and HDR ACES sRGB, `aa: "none"` and `"msaa"`); `uAmount: 0` gives
  the plain frame. `test/scene-render-settings.test.mjs` covers validation paths, the property
  values, the recreated renderer and the GL-call hash without `post`.
- `npm run check:shadows` (Playwright; `--base <dir>` adds a byte comparison with another engine
  checkout): defaults byte-identical, PCSS penumbra width against blocker height (±10%), acne and
  peter-panning, cascade seams, density, still-frame stability, memory and per-option cost.
  `test/shadow-filter-cascades.test.mjs` covers the variant source, uniforms, texture array, ledger
  and texel snapping.
- `npm run check:night-lights` (Playwright; `--base <dir>`): SC2-09 on the night-road fixture
  (`test/fixtures/night-road.mjs`): identity within the limits (and with the base engine), per-mesh
  light counts, road lit per segment, camera dolly without set changes, per-frame pop while
  driving (frozen against new assignment), assignment cost for 500 meshes × 64 lights, frame cost.
  `test/light-assignment.test.mjs` pins the GL hashes against master and covers selection,
  hysteresis and fade.
- `npm run check:output-transform`: a material chart (lit spheres and flat squares, intensities
  0.25–8) with the engine transform against the in-material curve, ≤ 0.05 mean RGB and ≤ 0.05% of
  pixels above 3 levels, flat squares within 1 level of the CPU reference, and the share of
  channels at 255 against the pilot and the plain clamp. Both scripts skip without Playwright.

AgX (AAA-GAP G1) is not included: its acceptance (a generated 3D LUT, hue-shift limits measured in
OkLab) is a separate item.
