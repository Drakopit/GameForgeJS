# PBR materials (opt-in): `brdf: "ggx"`

`StandardMaterial` lights surfaces with Lambert diffuse and a Blinn-Phong highlight. `brdf: "ggx"`
switches one material to a microfacet model. Leave it unset (or `"legacy"`) and nothing changes:
the shader sources, the GL calls, the pixels and the `ResourceLedger` numbers stay the same.

## The recommended combination

Use all four options together. Each one fixes a different part of the chain.

| Option | Where | What it does |
| --- | --- | --- |
| `hdr: true` | `WebGL3DRenderer` | Renders into RGBA16F, so highlights above 1 survive. It falls back to LDR silently. |
| `outputTransform: "aces-fit-srgb"` | `WebGL3DRenderer` | Applies the ACES fit tone map and the sRGB encode (`docs/rendering/hdr-output.md`). |
| `colorSpace: "srgb"` / `"linear"` | `Texture` | Decodes base colour and emissive maps to linear. Data maps stay linear (`docs/texture-color-space.md`). |
| `brdf: "ggx"` | `StandardMaterial` | Selects the microfacet BRDF, through the `GF_PBR` program variant. |

```js
import { WebGL3DRenderer, StandardMaterial, Texture, ModelMeshFactory } from "gameforgejs/3d";

const renderer = new WebGL3DRenderer(canvas, { hdr: true, outputTransform: "aces-fit-srgb" });

const brass = new StandardMaterial({
    brdf: "ggx",
    albedoColor: [0.95, 0.75, 0.4, 1],
    albedoMap: Texture.Load("brass_albedo.png", { colorSpace: "srgb" }),
    ormMap: Texture.Load("brass_orm.png", { colorSpace: "linear" }),   // R occlusion, G roughness, B metallic
    normalMap: Texture.Load("brass_normal.png", { colorSpace: "linear" }),
    roughness: 1,   // multiplies ORM.g
    metallic: 1,    // multiplies ORM.b (glTF semantics, see below)
});

// glTF: pbrMetallicRoughness → brdf "ggx" materials, colour spaces included.
const hero = ModelMeshFactory.FromAsset("hero", { materials: "pbr" });
```

## The model

The model lives in the shared include `gf_brdf` (`src/3d/Render3D/Shader/glsl/lib/gf_brdf.glsl`).
`gf_pbr` adds `gfLightingPbr()`, which runs the scene lights through it. Custom shaders can include
either one.

- **Specular:** the GGX distribution (alpha = roughness², with roughness at least 0.045), Smith
  height-correlated visibility and Schlick Fresnel, as in UE4 and Filament.
- **F0:** `mix(0.04, albedo, metallic)`.
- **Diffuse:** Lambert × `(1 - metallic)`. This matches Mesh Studio's surface expression
  (`GameForgeJS.Demos/examples/mesh-studio-3d/material.js`), with the same F0, the same Schlick
  power and the same ACES fit constants.
- **Light units:** these are the engine's, so a white Lambert surface returns
  `colour × intensity × N·L`, the same as `"legacy"`. The specular lobe is scaled by π to match.
  Dielectric diffuse therefore stays as bright as before, and only the highlights change.
- **Ambient:** `AmbientLight` and `HemisphereLight` are treated as diffuse irradiance:
  `irradiance × albedo × (1 - metallic) × ao`. This is the same weighting as the direct diffuse
  term, so the result is energy-consistent: a metal takes no diffuse light. Without an
  `EnvironmentLight` (below), a fully metallic surface is lit only by direct lights.
  `SurfaceMaterial`'s analytic sky reflection (`reflection`) still applies.
- **Point and spot lights:** they keep the legacy range attenuation and cone fade.

`brdf: "ggx"` also switches the maps to glTF semantics.

| Map | `"legacy"` | `"ggx"` |
| --- | --- | --- |
| ORM blue | metallic = ORM.b (the `metallic` option is ignored) | metallic = `metallic` × ORM.b |
| ORM red | occlusion | occlusion, unless `ormOcclusion: false` (a glTF metallic-roughness map without occlusion) |
| emissive map | `emissiveColor` + map | `emissiveColor` × map (`emissiveColor` defaults to white when a map is given) |

`brdf` applies to `StandardMaterial` and `SurfaceMaterial`. `ToonMaterial` and `WaterMaterial`
keep their own lighting.

## Image-based lighting: `EnvironmentLight` (M4)

Add an `EnvironmentLight` to the scene and every `brdf: "ggx"` material is also lit by the
environment: split-sum specular (Karis 2013) from a GGX-prefiltered cubemap, and diffuse
irradiance from nine spherical-harmonic coefficients (SH9). Materials without `brdf: "ggx"`
ignore it. A scene without one draws exactly as before: same programs, GL calls, ledger and pixels.

```js
import { WebGL3DRenderer, EnvironmentLight, LoadRadiance, Sky, StandardMaterial } from "gameforgejs/3d";

const renderer = new WebGL3DRenderer(canvas, { hdr: true, outputTransform: "aces-fit-srgb" });

// An HDR panorama (Radiance .hdr, equirect), as the visible sky and as the light.
const studio = await LoadRadiance("studio.hdr");              // { width, height, data: Float32Array }
scene.sky = new Sky({ type: "equirect", params: { image: studio } });
scene.Add(new EnvironmentLight({ source: studio, intensity: 1 }));

// Or the scene's own sky (gradient, procedural, cubemap, a .gfenv profile's sky, ...).
scene.Add(new EnvironmentLight({ source: "sky" }));

renderer.BakeEnvironment(light, scene);   // optional: precompute at load instead of on the first frame
```

| Option | Default | Meaning |
| --- | --- | --- |
| `source` | `"sky"` | `"sky"` (the scene's `sky`, or a legacy `skybox`), a `Sky`, or equirect HDR data `{ width, height, data }` (RGBA or RGB `Float32Array`, or half floats in a `Uint16Array`; row 0 at the zenith), e.g. from `DecodeRadiance` / `LoadRadiance`. |
| `intensity` | `1` | Multiplies the environment's radiance. The light's `color` is not used. |
| `rotation` | `0` | Turns the environment about +Y (radians), like `Sky.rotation`. Applied when shading, with no new bake. |
| `size`, `levels` | `128`, `6` | Face size and mips of the prefiltered specular cube. Mip `m` holds roughness `m / (levels - 1)`, and a material samples mip `roughness × (levels - 1)`. |
| `sourceSize` | see below | Face size the source is captured at before filtering. It defaults to `size` for a sky, and for data to the panorama's width / 4, clamped to [`size`, 512]. |

**From a scene, with no code (SC1-19).** An environment profile (`.gfenv.json`, a scene's
`settings.environment`) turns IBL on with `lighting.ibl`:

```json
"lighting": { "ibl": { "image": "studio_hdr", "intensity": 1, "rotation": 90 } }
```

`image` is `"sky"` (the default: the profile's own sky) or the name of a `.hdr` listed in
resources.json `images` (with `module3D()`, the AssetManager decodes `.hdr` images to linear float
data instead of an `Image`). `intensity` is a curve over the day and `rotation` is in degrees; both
apply every frame without a new bake. The `Environment` adds the `EnvironmentLight` (`environment.ibl`)
while it is attached, and `Level3D.BuildFromScene` bakes it at load. A profile without
`lighting.ibl` draws exactly as before. `EnvironmentProfile.Fields()` describes the three fields for
editors, with `default`, `unit`, `description`, and `accept: [".hdr"]` on `image`.

**The model.** For the environment radiance `L`, `gfIblLighting()` (`gf_ibl`) adds:

- diffuse: `albedo × (1 - metallic) × Σ cₖ Yₖ(N)`, where `cₖ` are the SH9 irradiance
  coefficients divided by π. A uniform environment of 1 lights a white surface to 1, the same unit
  as `AmbientLight`;
- specular: `prefiltered(R, roughness) × (F0 × A + B)`, where A and B come from the BRDF LUT over
  (N·V, roughness);
- both terms are multiplied by `ao` and `intensity`.

The LUT is integrated with the engine's own GGX D and Smith height-correlated V. At roughness 1,
head-on, `A + B = 1 - ln 2`, the same single-scattering loss as the direct lobe.

**The implicit ambient.** In GF_IBL programs, a scene with no `AmbientLight` gets ambient 0, not
the 0.12 default: the environment is the ambient light. An `AmbientLight` or `HemisphereLight` you
add still applies on top.

**The precompute.** It runs on the GPU when the light is first drawn, or when you call
`BakeEnvironment`:

1. The source sky, or the panorama through the `equirect` sky, is drawn into the six faces of an
   RGBA16F cube, and the cube is mipmapped.
2. Each mip of the specular cube is GGX-prefiltered with 512 Hammersley samples. The source mip of
   each sample is chosen by filtered importance sampling, with no +1 bias. On a smooth environment
   the result is within about 1% of the ideal GGX integral.
3. Six 32² faces are read back and projected to SH9 on the CPU.
4. The BRDF LUT (RG16F, 128², 512 samples per texel, generated in code) is built once per renderer.
   There is no binary asset.

The temporary source cube, and a panorama that is not also the scene's sky, are freed after the
bake. The bake needs `EXT_color_buffer_float`. Without it, `light.bake` is
`{ state: "unavailable" }`, one warning is logged, and ggx materials draw without IBL. Call
`light.Invalidate()` to bake again, for example after the sky changed (the light does not follow
the sky on its own).

**Memory and cost.**

| Item | Size |
| --- | --- |
| Kept: the specular cube, 128² RGBA16F × 6 faces × 6 mips | 1,048,320 B |
| Kept: the BRDF LUT, 128² RG16F | 65,536 B |
| Kept, total | 1.06 MiB |
| Freed after the bake: the source cube, 128² (a sky) | 1.0 MiB |
| Freed after the bake: the source cube, 512² (a 2048 × 1024 panorama) | 16 MiB |
| Freed after the bake: that panorama's RGBA16F texture, unless it is also the sky | 16 MiB |

The `ResourceLedger` lists the kept textures as the named targets `iblSpecular` and `iblBrdfLut`,
with their bytes. Immutable cube maps now count all six faces. The profiler times the precompute
in the `ibl` CPU phase, and in an `ibl` GPU scope when timer queries exist. The renderer reports
`stats.ibl` and `environmentLighting`, and the bake is in `light.bake`: `ms`, `bytes` and the SH9
coefficients. Per frame, IBL costs three texture fetches and the SH evaluation per ggx pixel.

**HDR panoramas.** `DecodeRadiance(bytes)` decodes Radiance RGBE files (`-Y h +X w`, run-length
and flat scanlines), and `LoadRadiance(url)` fetches and decodes one. The `equirect` sky accepts
the same `{ width, height, data }` and draws it as an RGBA16F texture.

## glTF import: `materials: "pbr"` (M3)

`ModelMeshFactory.FromAsset(name, { materials: "pbr" })` builds `brdf: "ggx"` materials. It also
implies `textureColorSpaces`, so base colour and emissive load as sRGB and the other maps as linear.

- `baseColorFactor` × `baseColorTexture`.
- `metallicFactor` × MR.b, and `roughnessFactor` × MR.g.
- `normalTexture`, with its `scale`.
- `occlusionTexture`. When it is the metallic-roughness image, it is read from ORM.r. Otherwise it
  is its own `aoMap`.
- `emissiveFactor` × `KHR_materials_emissive_strength` × `emissiveTexture`.
- `alphaMode: "MASK"` becomes `alphaTest = alphaCutoff`, and `"BLEND"` becomes `transparent`.

Not mapped yet: occlusion `strength`, a second UV set (`texCoord: 1`), and `KHR_texture_transform`.
The default import (`materials: "legacy"`) is unchanged.

## In a scene: the `Material` component (SC1-04)

A scene node's `Material` takes the same options as JSON, with texture slots naming
`resources.json` images, plus two scene-only keys:

| Key | Values | Effect |
| --- | --- | --- |
| `colorSpace` | `{ "<slot>": "srgb" \| "linear" }` | The upload colour space of each texture slot. With `brdf: "ggx"` a slot left out uses `albedoMap`/`emissiveMap` `"srgb"`, the others `"linear"` (`MATERIAL_SLOT_COLOR_SPACES`). A legacy material keeps today's upload for every slot it leaves out. |
| `import` | `"legacy"` (default), `"pbr"` | On a model node: `ModelMeshFactory.FromAsset(model, { materials: "pbr" })`. A `type: "toon"` conversion and `alphaTest`/`wind`/`vertexColors` apply over the imported materials. An explicit `albedoColor`/`albedoMap` still replaces them. |

```json
{ "id": "rock", "type": "Node3D", "components": {
    "Mesh": { "type": "sphere" },
    "Material": { "brdf": "ggx", "albedoMap": "rock_albedo", "ormMap": "rock_orm", "normalMap": "rock_normal" } } }
{ "id": "hero", "type": "Node3D", "components": { "Data": { "model": "hero" }, "Material": { "import": "pbr" } } }
```

An invalid value fails with its path (`material.colorSpace.albedoMap must be "srgb" or "linear"`,
`material.import must be "legacy" or "pbr"`); the editor's lenient resolver warns and ignores it.
A scene without these keys and without `brdf: "ggx"` draws master's GL calls
(`test/material-json.test.mjs`).

## The material schema: `MaterialSchema` (SC1-05)

`MaterialSchema` (gameforgejs/3d) is the schema of the `Material` component, one field list per
type (`standard`, `toon`, `surface`, `water`), in the `SceneComponents` field format editors already
build forms from (`key`, `type`, `min`/`max`/`step`, `options`, `default`, `description`, `alpha`).
`MaterialSchema.Fields(type)`, `Defaults(type, values)` and `Resolve(values)` work like
`LightSchema`'s. Defaults are the classes' constructor defaults, so `Resolve({ type })` draws the
same GL calls as `new XMaterial()` (`test/material-schema.test.mjs`, with an introspection test that
every constructor option has a field).

Material-specific attributes:

| Attribute | Meaning |
| --- | --- |
| `slot: true`, `colorSpace` | A texture slot (resources.json image name) and its upload colour space under ggx: `albedoMap`/`emissiveMap` `"srgb"`; `normalMap`, `ormMap`, `aoMap`, `roughnessMap`, `heightMap`, `puddleMask` `"linear"` |
| `optional: true` | The class derives it when unset (surface preset colour/roughness/metallic/reflection, ggx's white emissive with a map, the name); `Resolve` does not write it |
| `when: { brdf: "ggx" }` | Only that lighting model reads it (`ormOcclusion`, `wetness`, `wetResponse`, `puddleMask`, `puddleScale`) |
| `scope: "model"` | Only model nodes read it (`import`) |
| `reserved: true` | Accepted and kept, not drawn yet (none since SC2-10 drew `puddleMask`) |

Two class options came with it, both no-ops at their defaults:

- `emissiveIntensity` (default 1) multiplies `emissiveColor` when uploaded.
- `wetness` (0..1, default 0) on a ggx `StandardMaterial`: darker albedo (× `1 - 0.22 w`) and lower
  roughness (toward 0.1 by `0.75 w`), the response `SurfaceMaterial` already had. It is the
  `GF_WET` variant, compiled only when wetness > 0, so a dry material keeps its exact program.

`WaterMaterial` also takes `planarReflection`, as `SurfaceMaterial` does. `toon` and `water` keep
their own lighting, so their schemas have no `brdf`, `ormOcclusion` or `wetness`.

## Wet asphalt: puddles and weather (SC2-10)

`wetness` became the whole wet response of a ggx `StandardMaterial` (`gf_wet`, still the `GF_WET`
variant, compiled only when the drawn wetness is above 0):

| Option | Meaning |
| --- | --- |
| `wetness` (0..1) | Wet film: albedo × `1 - 0.22 w`, roughness toward 0.1 by `0.75 w` (as before) |
| `puddleMask` (slot, linear) | Where puddles form, red channel, 1 = deepest. The water level `1 - w` rises through the mask (soft over 0.15): under it the surface is standing water: flat (the geometric normal, no normal map), dielectric (metallic → 0), a mirror (roughness → 0) over a base darkened by `1 - 0.45 p` |
| `puddleScale` (vec2, [1, 1]) | Repeats of the mask along U and V, independent of `uvScale` |
| `wetResponse` (0..1, 0) | How much the scene Environment's `weather.wetness` wets the material: drawn wetness = `max(wetness, wetResponse × weather)` (`SurfaceWetness`). 0 ignores the weather. Also on `surface` materials (their own wet look) |
| `puddleRipples` (0..1, 0) | DEM-02: rain on the puddles. Raindrop rings expand over the standing water (two offset world-space grids of cells, one drop per cell per cycle at a random point and phase; fewer cells drop at lower values) and bend its normal, so the IBL, planar and SSR reflections wobble with them. Upward-facing puddles only; the `GF_PUDDLE_RIPPLES` variant (`gf_ripples`), compiled only for a wet material with a mask and ripples above 0, so still puddles draw exactly as before. Clock: the material's `time`, else the renderer's |
| `puddleRippleScale` (> 0, 3) | Raindrop cells per metre (higher: smaller, denser rings) |

Puddles reflect what a mirror sees: the M4 image-based light (`lighting.ibl`, at its sharpest
level) and, when the frame has one (`settings.planarReflection`, camera above it), the planar
reflection, which takes the place of the IBL's mirror term in the puddle (its LDR target clamps
highlights above 1). A puddle material is left out of the reflection pass, like a reflecting
water surface. The mask is bound only in the `GF_WET` program (unit 16), so the default programs
and `gf_lights` keep their uniforms.

The environment profile's `weather.wetness` (0..1, a curve over the day) is `state.wetness`; the
renderer reads it every frame for the materials with `wetResponse`, which stay as authored (an
Environment without `weather`, or a material without `wetResponse`, changes nothing).
`WetSurfaceResponse` still wets its materials while a rain emitter is on; given the Environment as
its source it eases them toward `weather.wetness × wetResponse` instead (gradual wetting).

CPU reference: `Render3D/Material/WetSurface.js` (`WetSurface`, `PuddleCoverage`,
`SurfaceWetness`), checked against the GPU with `Brdf.js` and `IblReference.js` in
`scripts/wet-check.mjs` (`npm run check:wet`).

```json
{ "Material": { "brdf": "ggx", "albedoMap": "asphalt", "roughness": 0.85,
                "puddleMask": "puddles", "puddleScale": [1, 4], "wetResponse": 1 } }
{ "schema": "gameforge.environment/1", "weather": { "wetness": [[0.3, 0], [0.6, 0.8]] } }
```

## Not in this step

- **WebGPU (WGSL):** the WebGPU backend (`src/webgpu`) has no lit material path yet: it draws
  opaque, unlit meshes. Its BRDF and IBL will port `gf_brdf` and `gf_ibl` term for term when that
  path exists. IBL is WebGL2 only.
- **IBL follow-ups:**
  - re-capturing a time-of-day sky automatically (AAA-GAP G3);
  - local reflection probes (G12);
  - specular occlusion beyond `ao`;
  - multiple-scattering energy compensation.
- **Multiple-scattering compensation** is not done. At roughness 1, a rough metal reflects about
  `1 - ln 2 ≈ 31%` of the light head-on, the usual single-scattering GGX loss.

## How it is checked

IBL (M4):

- `test/ibl.test.mjs` checks:
  - scenes without an `EnvironmentLight`: master's GL-call log, shader sources and ledger,
    including ggx materials;
  - legacy materials with one: master's programs and uniforms;
  - that `GF_IBL` is defined only for ggx materials with a baked environment, and the
    unavailable path;
  - the mip roughness mapping and the precompute's GL calls, ledger bytes and `ibl` phase;
  - the CPU references: SH9 projection of known functions and their irradiance, and the BRDF LUT
    against `1 - ln 2`, the smooth limit and a brute-force integral of `BrdfDirect`;
  - the Radiance decoder.
- `npm run check:ibl` uses headless Chromium and skips without Playwright. It renders the 5 × 5
  chart lit only by an `EnvironmentLight` of a two-colour gradient sky (radiance linear in `y`).
  It checks:
  - the chart against the same split-sum computed on the CPU (`IblReference.js`, with the GPU
    bake's steps, at the rasterised normals): ≤ 0.05 mean RGB, ≤ 0.05% of pixels above 3 levels;
  - the GPU LUT, prefiltered mips and SH9 against the CPU's;
  - the equirect-data source against the sky source;
  - the ledger bytes;
  - legacy and no-environment charts against the base revision, pixel for pixel.

  It also reports the precompute time and the per-frame cost.

M2/M3:

- `test/pbr-brdf.test.mjs` checks:
  - variant selection, and that `gf_brdf` is present only in `GF_PBR` programs;
  - the CPU reference (`src/3d/Render3D/Material/Brdf.js`) at known values of D, V, F and the full
    evaluation;
  - the glTF mapping;
  - legacy materials, with master's GL-call log hashed shader sources included, and master's ledger.
- `npm run check:brdf-chart` uses headless Chromium and skips without Playwright. It renders a 5 × 5
  roughness × metallic sphere chart with `hdr` and `aces-fit-srgb`, and checks:
  - the chart against a hand-written reference material of the same expression (≤ 0.05 mean RGB,
    ≤ 0.05% of pixels above 3 levels);
  - interior pixels against the CPU reference;
  - the same chart imported from a generated glTF with `materials: "pbr"`;
  - the legacy materials and the default glTF import, pixel for pixel against the base revision.

## Model part overrides (DEM-02)

A model node's Material can change values of the model's own materials, by glTF material name,
without replacing the others (a scene Material with a colour or albedo map still replaces all of
them):

```json
{ "Data": { "model": "street_lamp" },
  "Material": { "import": "pbr", "parts": { "street_lamp_01_bulb": { "emissiveColor": [1, 0.8, 0.55], "emissiveIntensity": 14 } } } }
```

Colours, numbers, booleans and texture slots (resources.json image names, in the slot's colour
space; `""` removes the map) are accepted (`SceneManifest3D.ApplyMaterialOverrides`); a key the
material does not have throws in a game and is skipped with a warning in an editor.
