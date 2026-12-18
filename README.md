# GameForgeJS

Zero-dependency JavaScript ECS framework for browser games.

- `gameforgejs/core` provides the lifecycle, scenes, input, audio, and math.
- `gameforgejs/2d` and `gameforgejs/3d` provide rendering and physics.
- TypeScript declarations are included in `types/`. They are generated from the JSDoc in `src/` by `npm run types` in GameForgeJS.Tools (`GAMEFORGEJS_ROOT=<this checkout>`): change the JSDoc and regenerate, never the `.d.ts` files (CI fails when `types/` differs from the generator's output).

Built-in shaders are authored in `src/3d/Render3D/Shader/glsl/`. Use the sibling GameForgeJS.Tools repository for development commands, declaration and shader generation, and scaffolding. GameForgeJS.Demos, GameForgeJsEditor, and GameForgeJS.OnlineServer are independent consumers.

## Binary scenes

Use `gameforge build --scenes binary` in Tools to publish registered scenes as GFSC. Add `--cell-size 16` for spatial indexing. The manifest loader reconstructs each scene in `assets.jsons` under the original asset name. On a file opened with `SceneBinary.Open`, use `await file.Inspect()` to validate the complete scene and inspect per-block storage costs.

The optional `compile-scene` command in GameForgeJS.Tools writes raw GFSC v1 by default. Pass `--optimize` to enable lossless, independent block compression (GFSC v2). Add `--cell-size 16` for spatial partitions (GFSC v3), optionally with `--resources config/resources.json` to resolve prefab bounds. `SceneBinary.Open` in `gameforgejs/core` reads all three versions. See the [implementation record and usage examples (Portuguese)](docs/scene-storage-implementation.pt-BR.md) for the format, benchmarks and remaining work.

For GFSC v3, use `await file.CreateStream({ adapter, radius, preload, hysteresis })` and call `stream.Update([x, y])` once per frame (use XZ in 3D). Use `SceneStream2D` or `SceneStream3D` with a running level, or omit the adapter for data only. Use `await stream.Flush(focus)` on a loading screen. Call `stream.Dispose()` when done and `file.Close()` when no sessions need the source.

For v3, `file.Query().WithinBounds(area).Select("id").ToArray()` returns spatial hits. `file.ReadArea(area)` also includes globals, parents and declared dependencies. Supply `{ min: [0, 0], max: [16, 16] }` in world XY for 2D or XZ for 3D.

Use `file.Query().HasComponent("Collider").Select("id", "transform").ToArray()` on an open binary scene to read authored records without loading collider payloads. Use `Execute()` instead of `ToArray()` for per-query block and byte counts.

## Optional WebGPU pilot

The comparison page is the [`webgpu-compare-3d`](https://github.com/Drakopit/GameForgeJS.Demos/tree/master/examples/webgpu-compare-3d) demo in
GameForgeJS.Demos. With that repository beside this checkout, run `npm start` there and open
`examples/webgpu-compare-3d/`, or open the demo in the GameForgeJS Editor. The comparison renders the same
`Scene3D`, camera and animation clock through WebGL 2 and native browser WebGPU. **Voltar ao quadro inicial**
pauses at the deterministic starting pose. The counters show draw calls, not a performance benchmark.

Opt in with `import { WebGPU3DRenderer } from "gameforgejs/webgpu"` and
`await WebGPU3DRenderer.Create(canvas)`. The pilot supports static triangle geometry with animated transforms,
opaque untextured `UnlitMaterial`, and a depth buffer. Shadows, instancing, lighting, textures, skinning and
custom materials are outside this pilot. If initialization fails, use the existing WebGL renderer on a separate
canvas. WebGL remains the normal runtime path. Browser APIs and inline WGSL keep the runtime dependency-free.

For isolated measurements, open [the benchmark](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/webgpu-compare-3d/benchmark.html) and run each backend in a
visible tab, one at a time. The scene renders to a fixed 1920 × 1080 drawing buffer without compositing the
canvas, with 120 warm-up frames and 360 samples. See [the measured baseline and visual roadmap](https://github.com/Drakopit/GameForgeJS.Demos/blob/master/examples/material-studio-3d/README.md).
The [material studio](https://github.com/Drakopit/GameForgeJS.Demos/tree/master/examples/material-studio-3d) demo uses WebGL 2 and accepts local image maps.
The other rendering examples (Cosmic Lab, HDR Studio, Mesh Studio and the Arcanist fixture) are in the
same Demos category.
