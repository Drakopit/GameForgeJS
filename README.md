# GameForgeJS

Zero-dependency JavaScript ECS framework for browser games.

- `gameforgejs/core` provides the lifecycle, scenes, input, audio, and math.
- `gameforgejs/2d` and `gameforgejs/3d` provide rendering and physics.
- TypeScript declarations are included in `types/`.

Built-in shaders are authored in `src/3d/Render3D/Shader/glsl/`. Use the sibling GameForgeJS.Tools repository for development commands, declaration and shader generation, and scaffolding. GameForgeJS.Demos, GameForgeJsEditor, and GameForgeJS.OnlineServer are independent consumers.

## GPU fixture (owner only)

[`gpu-fixture.yml`](.github/workflows/gpu-fixture.yml) runs the Arcanist rendering fixture on the maintainer's own GPU
through a self-hosted runner. Because this repository is public, it only runs when the repository owner starts it by
hand (`workflow_dispatch`). It runs a branch of this repository at a commit pinned by a GitHub-hosted check, and only
on an ephemeral runner that takes that one job with a one-time label and then unregisters. No self-hosted runner stays
registered here. Pull requests, including those from forks, never reach it. The workflow file explains the remaining
risk.
