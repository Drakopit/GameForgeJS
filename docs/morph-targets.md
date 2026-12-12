# glTF morph targets (CPU reference)

`ModelLoader` reads glTF morph targets and `SkeletalAnimator` plays them. Only parts with targets
take the new path; any other model loads, skins and renders exactly as before.

## Loading

For each primitive with `targets`, the part gets three more fields (parts without targets keep
their old shape and do not have them):

| Field | Content |
| --- | --- |
| `morphTargets` | `{ index, name, positions, normals, vertices, sparse }` per target. `positions` / `normals` are the POSITION / NORMAL deltas as dense `Float32Array`s (or `null` when the target omits the attribute). Sparse accessors, with or without a base `bufferView`, are expanded, and quantized integer deltas are converted to floats. `vertices` lists the vertices the target moves. The blend uses it to skip the others. |
| `morphWeights` | Default weights: `mesh.weights`, else zeros. |
| `morphTargetNames` | `mesh.extras.targetNames` when it names every target, else `target_<i>`. |

TANGENT deltas are ignored: morphed meshes keep their bind-pose tangents. If a target cannot be
read (for example a bad accessor or a `mesh.weights` length that does not match), the loader warns
and loads the part without morph fields, as before morph support. It then draws its base shape,
and `SkeletalAnimator` refuses to deform it.

## Pass contract: morph, then skin

In the mesh's bind space:

```
morphed position = base + Σ wᵢ·ΔPᵢ
morphed normal   = normalize(base + Σ wᵢ·ΔNᵢ)
final position   = skin(morphed position)          (inverse bind matrices apply after the morph)
final normal     = skin-normal(morphed normal)
```

- The morph runs on the CPU, in the instance's private stream, before CPU skinning
  (`CpuSkinDeformer`). Unskinned parts with targets use `CpuMorphDeformer`, which rewrites its
  private geometry only when the weights change.
- When every weight is 0, the morph step is skipped and the base stream is skinned unchanged. The
  output is bitwise equal to the same mesh without targets.
- The deformed stream is the mesh's (private) `geometry`. `WebGL3DRenderer` draws it in the shadow
  (depth) pass and in the color pass from the same vertex array, so shadows match the visible
  shape. `test/morph-targets.test.mjs` checks this by recording the position buffer each draw call
  reads.
- Loaded assets and shared geometries are never modified.

## Playback API (`SkeletalAnimator`)

```js
const animator = new SkeletalAnimator(model);           // weights start at mesh.weights
animator.SetMorphWeight("Blink", 1);                    // by name (mesh.extras.targetNames)…
animator.SetMorphWeight(0, 0.5, { node: "Head" });      // …or index, optionally for one mesh node
animator.GetMorphWeight("Blink");                       // the weight currently displayed
animator.GetMorphTargets();                             // [{ node, targets: [names] }]
animator.ResetMorphWeights();                           // back to mesh.weights
animator.AddClip("Talk").Play("Talk");                  // clips may carry `weights` channels
```

- `weights` channels support LINEAR, STEP and CUBICSPLINE (glTF Hermite spline). TRS channels are
  still LINEAR/STEP only. A weights channel binds by mesh node name, and its track must have one
  weight per target. Weights do not move the node, so no rest-pose check is made for it.
- Precedence: while the current clip animates a node's weights, the clip wins on that node. Weights
  set with `SetMorphWeight` are kept and apply again when a clip without that track plays, or when
  none plays. Other nodes always use the set weights.
- Each `Seek` rebuilds the weights from the set weights and the clip sampled at that time. Seek,
  restart and `ResetMorphWeights` are therefore deterministic and independent of playback history.

## Limits

- CPU reference only. A mesh with morph targets is routed to `CpuSkinDeformer` even with
  `skinning: "gpu"`, because the GPU skinning shader has no morph stage yet. Meshes without targets
  in the same model keep `GpuSkin`. GPU morph + skin is a later PR, and must be proven in both the
  color and the depth pass before morphed meshes leave the CPU path.
- Weights are applied by `SkeletalAnimator`. A model with targets that is drawn without an animator
  shows its base shape.
- The pinned Highland Arcanist GLB has no morph targets: its face is baked, and the arcanist-arena
  example deforms it with example-local deltas. Applying this path to the Highland close-up waits
  for the authored face asset, the P1 Highland art item.

## Tests

`test/fixtures/morph-fixture.mjs` generates a 6-vertex strip skinned to two joints, with two
targets: "Smile" is dense and "Blink" is sparse. Both have normals. The fixture also has weights
clips (LINEAR, STEP, CUBICSPLINE), a joint clip, and a clip that combines both. Run
`node test/fixtures/morph-fixture.mjs out.glb` to write it as a GLB. `test/morph-targets.test.mjs`
covers the following:

- blending at w = (0.5, 0.25);
- zero-weight identity;
- inverse binds after the morph;
- renormalized normals;
- seek/reset determinism;
- the GPU routing;
- the shadow and color streams;
- a no-morph regression against the skinned output captured from master before this change.
