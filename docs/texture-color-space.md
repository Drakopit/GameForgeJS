# Texture colour space and mips (opt-in)

`Texture` uploads every image as unsized `RGBA` / `UNSIGNED_BYTE` and generates mips, so sRGB
colour maps are sampled as if they were linear. Two options let a game choose otherwise. Leave
both unset and nothing changes: the GL calls, the pixels and the `ResourceLedger` numbers are the
same as before.

| Option | Values | Effect |
| --- | --- | --- |
| `colorSpace` | `"srgb"`, `"linear"` | `"srgb"` stores `SRGB8_ALPHA8`, so the GPU decodes texels to linear when sampling. `"linear"` stores `RGBA8`. |
| `mips` | `"auto"`, `"none"`, a level count | `"auto"` is the full chain, `"none"` level 0 only, and a number is that many levels (clamped to the full chain). Unset, it follows `generateMipmaps`. |

Setting either option selects the explicit upload: `texStorage2D(levels, internalFormat, w, h)`,
level 0 through `texSubImage2D(RGBA, UNSIGNED_BYTE, image)`, then `generateMipmap` when there is
more than one level. WebGL 2 generates mips of `SRGB8_ALPHA8` (filtered in linear space). With one
level the default min filter is `LINEAR` (a mipmap filter would make the texture incomplete). After
upload, `texture.mipLevels` holds the level count.

Which space to use for which map:

| `"srgb"` | `"linear"` |
| --- | --- |
| albedo / base colour, emissive | normal, roughness / metallic / ORM, AO, height |

## Opting in

```js
import { Texture, StandardMaterial, ModelMeshFactory } from "gameforgejs/3d";

const material = new StandardMaterial({
    albedoMap: Texture.Load("rock_albedo.png", { colorSpace: "srgb" }),
    normalMap: Texture.Load("rock_normal.png", { colorSpace: "linear", mips: "auto" }),
    ormMap: Texture.Load("rock_orm.png", { colorSpace: "linear" }),
});

// glTF: base colour and emissive as sRGB, normal / metallic-roughness / occlusion as linear.
const model = ModelMeshFactory.FromAsset("hero", { textureColorSpaces: true });
```

Scene-manifest material slots don't expose `colorSpace` yet (they only forward `anisotropy`).
Use a `Texture` built in code, or a custom resolver whose `texture(name, options)` adds it.

**Output caveat.** The standard material still writes lit colour straight to an 8-bit target with
no sRGB encode. An `"srgb"` albedo map therefore renders darker than the default until the output
transform lands (H3 in `docs/rendering/NEXT-STAGES.md`). `"linear"` on data maps looks the same as
today. It only fixes the format and makes the mip chain explicit.

## Ledger

`ResourceLedger.Describe(glTexture)` returns `{ internalFormat, colorSpace, width, height, levels,
bytes }`. Immutable textures count the exact bytes of their mip chain, and `generateMipmap` adds
nothing to them. Default uploads keep the old estimate (level 0 × 4/3 after `generateMipmap`).

## Checks

- `npm test` (`test/texture-colorspace.test.mjs`): checks default call and ledger parity, formats,
  mip counts and bytes, and the sRGB ramp against the analytic curve.
- `npm run check:srgb-ramp`: real WebGL 2 in headless Chromium through Playwright. It uploads a
  256-step ramp as `"srgb"`, reads it back and needs every step within 1 level of the analytic
  sRGB → linear value. It skips when Playwright is not installed.
