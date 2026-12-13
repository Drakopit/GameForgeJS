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
- **Ambient (no IBL yet):** `AmbientLight` and `HemisphereLight` are treated as diffuse
  irradiance: `irradiance × albedo × (1 - metallic) × ao`. This is the same weighting as the
  direct diffuse term, so the result is energy-consistent: a metal takes no diffuse light. Until
  prefiltered IBL (M4) adds the specular ambient, a fully metallic surface is lit only by direct
  lights. `SurfaceMaterial`'s analytic sky reflection (`reflection`) still applies.
- **Point and spot lights:** they keep the legacy range attenuation and cone fade.

`brdf: "ggx"` also switches the maps to glTF semantics.

| Map | `"legacy"` | `"ggx"` |
| --- | --- | --- |
| ORM blue | metallic = ORM.b (the `metallic` option is ignored) | metallic = `metallic` × ORM.b |
| ORM red | occlusion | occlusion, unless `ormOcclusion: false` (a glTF metallic-roughness map without occlusion) |
| emissive map | `emissiveColor` + map | `emissiveColor` × map (`emissiveColor` defaults to white when a map is given) |

`brdf` applies to `StandardMaterial` and `SurfaceMaterial`. `ToonMaterial` and `WaterMaterial`
keep their own lighting.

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

## Not in this step

- **WebGPU (WGSL):** the WebGPU backend (`src/webgpu`) has no lit material path yet: it draws
  opaque, unlit meshes. Its BRDF will port `gf_brdf` term for term when that path exists.
- **Image-based lighting:** prefiltered specular, irradiance and a BRDF LUT are M4.
- **Multiple-scattering compensation** is not done. At roughness 1, a rough metal reflects about
  `1 - ln 2 ≈ 31%` of the light head-on, the usual single-scattering GGX loss.

## How it is checked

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
