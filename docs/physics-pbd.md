# Secondary physics: cloth, ropes and hair (PHY-01)

Position-based dynamics for what moves *with* the game rather than driving it: capes, skirts,
flags, curtains, ropes, cables, rope bridges, hair. Zero dependencies, CPU, deterministic, opt-in
(nothing runs unless a scene or game creates one of these bodies).

| Piece | Where | What |
| --- | --- | --- |
| `PbdSolver`, `PbdColliders`, `PbdBuild` | `src/core/Pbd/` (exported by `core`, `2d` and `3d`) | The XPBD solver, its collision shapes, builders (cloth from a mesh, grid, chain, tethers, normals). |
| `Cloth3D` (`Cloth` component) | `src/3d/Pbd/Cloth3D.js` | Cloth from a grid or any mesh; pins, skinned/bone anchors, tearing, self-collision; a dynamic two-sided mesh. |
| `Rope3D` (`Rope` component) | `src/3d/Pbd/Rope3D.js` | Rope/chain/cable between nodes, bones, points or rigid bodies (which it pulls); a tube mesh. |
| `HairStrands` (`HairStrands` component), `HairMaterial` | `src/3d/Pbd/HairStrands.js`, `HairMaterial.js` | Guide strands rooted on a head/bone, interpolated children, ribbons with a Kajiya-Kay shader. |
| `PbdColliders3D`, anchors | `src/3d/Pbd/PbdColliders3D.js`, `PbdAnchors3D.js` | Engine colliders as PBD shapes; `TransformAnchor`, `BoneAnchor`, `FixedAnchor`, `SkinnedVertices`. |
| `ScenePbd3D` | `src/3d/Pbd/ScenePbd3D.js` | Starts the scene components (`Level3D.BuildFromScene` calls it). |
| `PbdDebugMesh3D` | `src/3d/Pbd/PbdDebugMesh3D.js` | Debug draw of the constraints. |
| `Rope2D`, `Cloth2D` | `src/2d/Pbd/Pbd2D.js` | The same core in 2D (pixels, y down), drawn on a canvas. |

## The solver

`PbdSolver` is extended position-based dynamics (Macklin et al. 2016) with small steps
(Macklin et al. 2019): every fixed step is split into `substeps`, each one predicting positions from
velocities and forces, projecting every constraint once (Gauss-Seidel, λ = 0 at the start of a
substep, so one pass needs no Lagrange multipliers), resolving collisions, and deriving the
velocities from the motion. Stiffness is a **compliance** α (m/N, the inverse of a stiffness; 0 is
rigid): a constraint C with gradient ∇C moves its particles by `Δx = −w ∇C (C) / (Σ w |∇C|² + α/h²)`.
More substeps converge faster than more iterations at the same cost; `iterations > 1` switches to the
general XPBD update with accumulated λ.

Constraints:

- **distance** (`AddDistance`): stretch, shear and bending (the distance across an edge pair; for
  chains, across 2..`bendSpan` particles). Optional tearing: a tearable constraint longer than
  `tearFactor` × its rest length breaks (`torn`, `broken`).
- **volume** (`AddVolume`): the volume enclosed by an outward-wound closed triangle run, times
  `pressure` (balloons, soft bodies).
- **attachment** (`AddAttachment`): a particle held at a target that moves every fixed step. A
  kinematic particle (inverse mass 0) is placed on it; a dynamic one is pulled with a compliance, or
  kept within `maxDistance` of it (a motion constraint: Unity's "max distance", painted per vertex).
- **tether** (`AddTether`, `PbdBuild.Tethers`): long-range attachments, each particle kept within its
  geodesic distance (× slack) of the nearest pinned particle. They stop the "rubber" stretch of
  long hanging cloth and ropes at low iteration counts.
- **follow-the-leader** (`AddChain`): dynamic FTL (Müller et al. 2012) for strands: lengths restored
  from the root outwards every substep, with the velocity correction (`ftlDamping`).

Forces: gravity, damping (`damping`, 1/s), air drag towards the wind velocity (`drag`, 1/s), and
aerodynamic pressure on triangles (`lift`: ½ ρ C, F = lift · A · |v_n| v_n along the normal, with v the
wind minus the cloth's velocity), so cloth catches wind and is slowed by still air. Wind gusts are a
deterministic travelling wave (`gust`, `gustFrequency`, `seed`): two incommensurate waves moving
downwind at the wind speed, plus a slow swell.

Collisions (`colliders`, a `PbdColliders`): planes, spheres, capsules, oriented boxes, and custom
shapes (`Closest(p, o, out)`: triangle meshes, heightfields, convex hulls). Each shape has its pose at
the start and end of the fixed step and the substeps read it interpolated, so a fast collider sweeps
instead of teleporting; its motion drives Coulomb friction (static while the tangential slip is
below μ × the penetration, μ the geometric mean of the solver's and the collider's friction). Shapes
whose bounds miss the particles' (plus their reach this step) are skipped. Optional
**self-collision** (`selfCollision`, `selfThickness`): a dense spatial hash of the particles built
once per fixed step (cell = thickness, neighbours within the step's reach), particle pairs that were
already closer than the thickness at rest are skipped, and pairs are pushed apart with friction.

### Time, determinism, allocation

- `Step(dt)` accumulates time and runs whole fixed steps of `fixedStep` (1/60 s by default: the
  engine's `OnFixedUpdate`), at most `maxSteps` per call; `alpha` and `Interpolate` give a render
  between the last two steps for a custom loop. The 3D bodies step in `OnFixedUpdate` and write their
  meshes right after.
- A frame that runs several fixed steps (a low frame rate) spreads its anchors' and colliders' motion
  over them (`PbdBody3D`): step j of n goes (j + 1)/n of the way, instead of the whole jump in the
  first step. Checked down to 8 fps.
- Deterministic: no randomness, a fixed order; the same particles, constraints and sequence of `Step`
  calls give bit-identical positions and velocities (`Hash()`), whatever the frame-time pattern that
  sums to the same fixed steps. Seeds only move the gust phases and hair placement.
- The steady state allocates nothing per particle or constraint: typed arrays sized at build time,
  scratch in typed arrays, no closures or iterators in the loops (a few hundred bytes of boxed numbers
  per step remain, whatever the size; `test/pbd.test.mjs` checks 32 × 32 and 64 × 64 cloths).
- Speed: `Prepare` (run by the first step) orders the distance constraints in batches that share no
  particle (greedy colouring), and each step packs rest length and the two particles' shares
  (wi·d, wj·d) next to each other, which about halves the time of the main loop.

## Cloth3D

```js
const flag = new Cloth3D({ width: 1.8, height: 1.2, resolution: 32, pin: "left", windInfluence: 9 }, { transform: pole.transform, scene, world });
scene.Add(flag.mesh);
level.AddEntity(flag);
```

- **Source**: `source: "grid"` (`width` × `height`, `resolution` cells along the longer side,
  `vertical` hanging from the node's origin or `horizontal`) or `source: "mesh"` (the given mesh, in
  world space). Vertices at the same position are welded into one particle (`PbdBuild.Cloth`), so
  UV seams and hard edges stay joined; the render mesh keeps them.
- **Pins** (`pin`): `top`, `left`, `topCorners`, `corners`, `none`, or `vertexColor`: the red channel
  of COLOR_0 (or `weights`) is a painted weight; ≥ `pinThreshold` pins the vertex, below it the vertex
  stays within `(1 − weight) × maxDistance` of its anchored position.
- **Anchors**: pins follow the node's transform (`TransformAnchor`), a bone (`BoneAnchor`: the model's
  transform × the pose's world matrix of that bone), or, for a **skinned source mesh** (a skirt
  modelled on the character), each vertex's own skinned position (`SkinnedVertices`: linear blend
  skinning of the bind positions on the CPU for the pinned vertices only, from the animator's pose;
  it works whether the mesh itself is skinned on the GPU or the CPU and never writes the pose). The
  skinned source is hidden; the cloth mesh replaces it.
- **Rendering**: world-space positions and smooth normals rewritten each fixed step, plus a back
  layer with flipped winding and normals (`doubleSided`) so any `StandardMaterial` lights both sides;
  casts and receives shadows. WebGL3DRenderer keeps the previous upload of changed positions for TAA,
  so the cloth's motion vectors are right (checked: less smear than without them).
- **Tearing** (`tearing`, `tearFactor`): torn edges break their bending constraints and hide the
  triangles along them (a new index buffer, only when something tears).
- **Self-collision**, **thickness**, **lift**, **drag**, **wind** (scene wind × `windInfluence` plus
  the body's own), `collide` / `collisionMask` (the physics world's colliders; a scene cloth ignores
  its own node's body).

Character colliders: `colliders.AddBoneCapsule(anchorA, anchorB, radius)` adds a capsule (or a sphere
with one anchor) that follows two bones, so a cape slides over the shoulders and hips of an animated
character. Keep the pinned particles outside the colliders (a cape pinned inside the torso capsule
fights it).

## Rope3D

Ends: `{ anchor }` (a node, a bone), `{ position }` (fixed), `{ body }` (a `PhysicsWorld3D` body:
the end follows it, and with `pullBodies` a dynamic body is pulled: during the rope's step the end
particle carries the body's mass and velocity, and the velocity change the rope's constraints give it
goes back to the body as an impulse; `tensions` reports the force), or none (the end hangs). The
initial shape is a parabola with the rope's arc length. Bodies a rope is tied to do not collide with
it. Rendered as a tube (`PbdTube3D`, parallel-transport frames).

## HairStrands

Guides are chains rooted on the head (their first two particles follow the anchor, which fixes the
root direction), with stretch, bending (spans 2 and 3), optional **shape stiffness**
(`shapeCompliance`: each particle softly held at its rest place in the head's frame, softer towards
the tip) and optional **follow-the-leader**. A sphere follows the head (`headRadius`, `center`).
Layouts: `scalp` (a Fibonacci spiral over a spherical cap, leaving the face open) and `ponytail`
(from a tie point, `tie`, `spread`); custom guides can be passed as polylines in the anchor's frame.

Rendering: ribbons for the guides (`drawGuides`) and `children` per guide, interpolated between the
guide and its nearest neighbour, offset in the head's frame and gathered towards the tip (`clump`).
Each ribbon faces away from the head; its tangent is the strand direction. `HairMaterial` is a
surface `.gfshader` (lit through `gf_surface` / `gf_lights` like every lit material: shadows, fog,
all lights): diffuse from the scene, plus Kajiya-Kay with two shifted lobes (a white primary and a
tinted broader secondary, Scheuermann's "Marschner-lite"), a root-to-tip colour, a per-strand shade
and highlight shift, and alpha-tested strand coverage (thinner at the tip). Both faces are drawn.

## Scene components (editor)

`Cloth`, `Rope` and `HairStrands` are in `NODE_COMPONENT_SCHEMAS` (their `static schema`), so the
editor's inspector builds their forms. `Level3D.BuildFromScene` attaches them after the physics,
characters and vehicles (`ScenePbd3D.Attach`), adds their meshes to the scene and steps them every
fixed step (`level.scenePbd`, `result.pbd`).

```json
{ "id": "flag", "type": "Node3D", "transform": { "position": [0, 4, 0] },
  "components": { "Cloth": { "width": 1.8, "height": 1.2, "pin": "left", "windInfluence": 9 } } }
{ "id": "rope", "type": "Node3D", "components": { "Rope": { "length": 3, "end": "crate" } } }
{ "id": "hero", "type": "Model3D", "components": { "HairStrands": { "layout": "ponytail", "bone": "Head" } } }
```

Shared fields (`PBD_COMMON_FIELDS`): `substeps`, `iterations`, `damping`, `gravityScale`,
`windInfluence`, `wind`, `gust`, `drag`, `collide`, `collisionMask`, `friction`, `seed`, `debug`.

## Debug draw

`debug: true` (or `new PbdDebugMesh3D(solver)`) draws the constraints as thin unlit lines, one mesh
per kind: stretch white, shear cyan, bend yellow, attachments red, tethers magenta.
`solver.DebugSegments()` gives the raw segments and their strain for a custom overlay.

## 2D

`Rope2D` and `Cloth2D` run the same solver in pixels (y down, z = 0): pinned start/end points or a
pinned top row that follow `start` / `end` / `origin`, gravity in px/s², wind, gusts, tearing for
cloth, collisions with circles (`AddCircle`), ground lines (`AddGround`) and walls (`AddWall`).
`Draw(context)` strokes the rope or fills the cloth's remaining triangles on a canvas context (or a
`Draw` / `Screen`).

## Checks

`npm run check:pbd` (`scripts/pbd-check.mjs`): stability over 10 000 fixed steps at 8, 30, 60 and
144 fps and fixed steps of 1/30 … 1/240 s (cape on a running capsule, flag in gusts, swung rope,
ponytail on a turning head); constraint error against substeps; hammock and rope sag against the
catenary (≤ 3%); penetration against a sphere, capsule, box and triangle mesh (≤ 2 mm); determinism;
CPU cost; TAA smear (browser); screenshots (`--out`). Unit tests: `test/pbd.test.mjs`.

Cost on the reference VM (a 2.1 GHz Xeon whose reference loop runs at ~2.4 ns, roughly 2.5× slower
than a current desktop core): 64 × 64 cloth with 8 substeps ≈ 5 ms per fixed step; a 1.5k-vertex cape
on a running capsule ≈ 1.5 ms (8 substeps) / ≈ 1.1 ms (4 substeps), i.e. about 0.6 / 0.45 ms scaled
to a desktop core; 64 hair guides with 6 children ≈ 0.6 ms. Fewer substeps (4) suit capes; hair and
ropes are cheap.

Limits: CPU only (no GPU solver); one solver per body (bodies do not collide with each other, except
through the physics world's colliders); a cloth's own self-collision is particle-particle (thin
features can still pass through each other at high speed); tearing does not split particles (the
cut opens as its triangles disappear); the heightfield shape reads `Terrain3D.HeightAt`, which
allocates a little per query.
