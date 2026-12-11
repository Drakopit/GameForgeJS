# Arcanist arena rendering handoff

Read [the demo and measured results](README.md) first. This pilot supplies a representative
1080p close-up workload for the renderer roadmap in the [previous handoff](../cosmic-lab/RENDERING-HANDOFF.md).
The stages below are suitable for separate, reviewable PRs.

| Priority | Component owner | Implementation | Acceptance |
| --- | --- | --- | --- |
| P0 | Engine | Keep a deterministic character/arena fixture, pass-level profiling and a simple CPU/GPU resource ledger. Run a short face close-up and a wide arena shot with each backend. Make draw metrics report color and shadow separately. | Report asset revision, browser/GPU/driver, resolution, query scopes and sampled clocks. Compare both CPU pose/submission and GPU passes. Capture fixed times and agree on visual tolerances before changing defaults. |
| P1 | Engine | Extend glTF loader/playback for sparse and dense morph POSITION and NORMAL deltas plus animation weight tracks. Define morph-before-skinning in the pass contract. Implement CPU reference and keep legacy skins on the current path until GPU morph + skin is proven in both color and depth. | A tiny synthetic fixture verifies blending of two targets, zero-weight identity, inverse binds, normals, seek/reset determinism and unchanged existing skeletal clips. Apply it to the pinned Highland shot once the authored asset is ready. |
| P1 | Highland art | Author eyelids, eyes and morphs on editable face geometry. Fix seams and the projected texture used in the current close-up, and add suitable skin, eye and hair materials. Keep hair and staff customizable at the existing attachment points. | Capture neutral, full blink, expression and raised staff from front and three-quarter angles. Confirm color customization, clips and existing default avatar behavior. Preserve the GLB ownership and release path. |
| P1 | Engine | Generalize GPU skinning, backend-neutral geometry stream updates, bind groups and shared depth conventions before porting more shaders. Keep static meshes shared and give skinned meshes reusable dynamic buffers or a per-instance palette. | On both backends, record pose CPU, upload bytes, total peak allocations, GPU depth and color. Compare with this CPU skinning pilot. Test a second actor and device-loss recovery before changing a runtime default. |
| P2 | Engine | Promote typed light and render-target semantics. Add linear HDR, exposure and output transform, then shadow parity, bloom and antialiasing. Defer depth of field and temporal or volumetric effects until they have a scene-level budget. | A material chart and two Arcanist camera frames retain highlight detail, contact shadows and stable silhouettes across backends. Profiles include GPU/CPU p95 and target memory. |
| P2 | Editor | Make camera marks, facial channels, lights and material settings editable through reusable preview plugins. Keep the Poço Lunar dressing and camera choreography in Highland data. | Author an expression, adjust a key light, then save, close, reopen and play the exact shot in desktop Editor and game. Verify unknown fields and existing scene documents survive round-trip serialization. |

The main seams to review are the [face delta binding](face.js), the [deterministic clock](stage.js),
the [paired shader](material.js) and [WebGPU shadow and geometry submission](webgpu.js). Camera
marks, local face masks and studio constants are specific to this example. Prefer the glTF
morph and animation contracts to embedding these per-character parameters in Engine core.
