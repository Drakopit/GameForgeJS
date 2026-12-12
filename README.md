# GameForgeJS

Zero-dependency JavaScript ECS framework for browser games.

- `gameforgejs/core` provides the lifecycle, scenes, input, audio, and math.
- `gameforgejs/2d` and `gameforgejs/3d` provide rendering and physics.
- TypeScript declarations are included in `types/`.

Built-in shaders are authored in `src/3d/Render3D/Shader/glsl/`. Use the sibling GameForgeJS.Tools repository for development commands, declaration and shader generation, and scaffolding. GameForgeJS.Demos, GameForgeJsEditor, and GameForgeJS.OnlineServer are independent consumers.

## Optional WebGPU pilot

Opt in with `import { WebGPU3DRenderer } from "gameforgejs/webgpu"` and
`await WebGPU3DRenderer.Create(canvas)`. The pilot supports static triangle geometry with animated transforms,
opaque untextured `UnlitMaterial`, and a depth buffer. Shadows, instancing, lighting, textures, skinning and
custom materials are outside this pilot. If initialization fails, use the existing WebGL renderer on a separate
canvas. WebGL remains the normal runtime path. Browser APIs and inline WGSL keep the runtime dependency-free.

The rendering labs, benchmarks, screenshots and authoring examples live in
[GameForgeJS.Demos](https://github.com/Drakopit/GameForgeJS.Demos). See the
[runtime and Editor capability audit](docs/rendering/RUNTIME-EDITOR.md).
