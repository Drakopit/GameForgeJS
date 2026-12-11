# GameForgeJS

Zero-dependency JavaScript ECS framework for browser games.

- `gameforgejs/core` provides the lifecycle, scenes, input, audio, and math.
- `gameforgejs/2d` and `gameforgejs/3d` provide rendering and physics.
- TypeScript declarations are included in `types/`.

Built-in shaders are authored in `src/3d/Render3D/Shader/glsl/`. Use the sibling GameForgeJS.Tools repository for development commands, declaration and shader generation, and scaffolding. GameForgeJS.Demos, GameForgeJsEditor, and GameForgeJS.OnlineServer are independent consumers.

## Optional WebGPU pilot

Open `examples/webgpu/` through an HTTP server on localhost. For example, from this checkout run
`python -m http.server 4174` and visit http://localhost:4174/examples/webgpu/. The comparison renders the same
`Scene3D`, camera and animation clock through WebGL 2 and native browser WebGPU. **Voltar ao quadro inicial**
pauses at the deterministic starting pose. The counters show draw calls, not a performance benchmark.

Opt in with `import { WebGPU3DRenderer } from "gameforgejs/webgpu"` and
`await WebGPU3DRenderer.Create(canvas)`. The pilot supports static triangle geometry with animated transforms,
opaque untextured `UnlitMaterial`, and a depth buffer. Shadows, instancing, lighting, textures, skinning and
custom materials are outside this pilot. If initialization fails, use the existing WebGL renderer on a separate
canvas. WebGL remains the normal runtime path. Browser APIs and inline WGSL keep the runtime dependency-free.

For isolated measurements, open [the benchmark](examples/webgpu/benchmark.html) and run each backend in a
visible tab, one at a time. The scene renders to a fixed 1920 × 1080 drawing buffer without compositing the
canvas, with 120 warm-up frames and 360 samples. See [the measured baseline and visual roadmap](examples/material-studio/README.md).
The [material studio](examples/material-studio/index.html) uses WebGL 2 and accepts local image maps.
