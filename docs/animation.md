# Animation runtime (ANI-01)

One keyframe runtime drives everything that moves over time in 2D and 3D: node transforms,
component properties, materials, UI, glTF skeletons, engine-authored 3D skeletons and the scene's
cinematics. The Editor's animation plugin (ANI-02) and cinematics plugin (CIN-01) author the data
described here; games use the same classes in code.

| Piece | What it is | Where |
| --- | --- | --- |
| `AnimationClip` | Tracks over property paths, events, markers, loop, speed, blend times (`gameforge.anim-clip/1`) | `gameforgejs/core` |
| `AnimationMixer` | Plays clips on one target: layers, weights, masks, additive, crossfade, root motion, events | `gameforgejs/core` |
| `AnimationPlayer` | The scene component: a mixer plus a state machine | `gameforgejs/core` |
| `Sequence` / `SequencePlayer` | A timeline over several nodes (`gameforge.sequence/1`) and its scene component | `gameforgejs/core` |
| `Skeleton2D` / `SkeletonData2D` | Engine-owned 2D skeletons (`gameforge.skeleton2d/1`): bones, slots, region and skinned-mesh attachments, skins, IK, draw order | `gameforgejs/core` |
| `SkeletonRenderer2D` | Draws a `Skeleton2D` on a 2D canvas | `gameforgejs/2d` |
| `Skeleton3D`, `BoneRig` | Engine-authored 3D skeletons (also the `Skeleton3D` scene component), two-bone / look-at IK, bone sockets | `gameforgejs/3d` |
| `SkeletalAnimator` | A glTF model's pose (its clips can also play in a mixer) | `gameforgejs/3d` |
| `BoneSocket`, `BoneIK` | Scene components: attach a node to a model's bone, IK with scene nodes as targets | `gameforgejs/3d` |

## Clips

```json
{ "schema": "gameforge.anim-clip/1", "name": "door_open", "duration": 1.2, "loop": false,
  "speed": 1, "blendIn": 0.1, "blendOut": 0.1, "additive": false,
  "tracks": [
    { "property": "position", "interpolation": "smooth", "keys": [[0, [0, 0, 0]], [1.2, [0, 3, 0]]] },
    { "property": "Light.intensity", "keys": [{ "t": 0, "v": 0, "interp": "bezier", "out": [0.3, 0] },
                                             { "t": 1.2, "v": 5, "in": [-0.3, 0] }] },
    { "property": "bones/Head.rotation", "keys": [[0, [0, 0, 0, 1]], [1.2, [0, 0.38, 0, 0.92]]] },
    { "property": "clip", "keys": [[0, "Open"]] } ],
  "events": [{ "at": 0.6, "name": "creak", "data": { "volume": 0.8 } }],
  "markers": [{ "at": 1.0, "name": "fully_open" }],
  "rootMotion": null }
```

- **Versioning.** A clip document carries `schema`; another family, or a version newer than the
  runtime's (`ANIMATION_CLIP_SCHEMA`), is refused with an error. Clips inline in an
  `AnimationPlayer` omit it. `ToJSON()` writes the document back.
- **Keys** are `[t, value]`, `[t, value, interp]` or `{ t, v, interp, in, out }` (canonical forms;
  editors write the object form when a key has handles).
- **Interpolation** belongs to the segment that starts at a key: `step`, `linear` (quaternions:
  slerp on the short arc), `smooth` (smoothstep timing) or `bezier`. Bezier handles are offsets
  from the key in time and value, `out: [dt ≥ 0, dv…]` after it and `in: [dt ≤ 0, dv…]` before it,
  one `dv` per component. Missing handles are automatic (Catmull-Rom slopes, a third of each
  segment). Quaternion bezier segments are cubic per component, then normalized (the glTF
  CUBICSPLINE rule).
- **Types** are inferred: `number`, `vec2`, `vec3`, `vec4`, `color` (`*color`), `quat`
  (4-component `*rotation`), `array` (longer lists, e.g. morph weights), `discrete` (strings,
  booleans, objects: the last key holds), `trigger` (the `clip` property: crossing a key plays
  the target's sprite or skeletal clip). Give `type` to override.
- **Loop**: `false` (once, holds the last frame), `true`, or `"pingpong"`.
- **Events** are sent once each time playback crosses `at`, in time order, across frame
  boundaries, loop wraps, pingpong turns and reverse playback. An event at the start of a clip
  is sent when it starts and on every wrap. Markers are named times (`MarkerTime`), never sent.
- **Root motion** `{ property, axes }` (default axes `"xz"`): the motion of that track on those axes
  is taken out of the pose and reported as a delta (`mixer.rootMotion`); `AnimationPlayer` with
  `rootMotion: true` moves its node by it (3D: rotated by the node's yaw).

### Property paths

| Path | Writes |
| --- | --- |
| `position`, `rotation`, `scale` (also `transform.position`, …) | The node's transform. 3D rotation: Euler radians (vec3) or a quaternion (`quat`). 2D objects: `x`/`y`, a number, a number or vec2 |
| `color`, `opacity` | The meshes' `albedoColor` (in place; translucent values make the material transparent), else the object's `color` / `alpha` |
| `material.<field>` | That field on every mesh material of the node (`material.roughness`, `material.emissiveColor`) |
| `<Component>.<field>` | A field of the node's component (`Light.intensity`, `UIElement.value`, `AudioSource.volume`, `ParticleEmitter.rate`); components `PropertyBinding` knows are written through its writers |
| `bones/<bone>.translation\|rotation\|scale` | A skeleton's pose (glTF `SkeletalAnimator`, `Skeleton3D`) |
| `morph/<mesh node>` | A glTF mesh's morph weights |
| `a.b.c` | Any other field path on the node's object (arrays written in place, `{x,y,z,w}` by field) |

A target with `BindAnimationProperty(path, size, type)` resolves its own paths first (that is how
skeletons and custom objects plug in).

## Mixer

```js
import { AnimationClip, AnimationMixer } from "gameforgejs/core";

const mixer = new AnimationMixer(hero, { resolve: component => hero.components[component] });
mixer.Play(walk);                                   // base layer
mixer.CrossFade(run, 0.25);                         // linear crossfade, weights sum to 1
mixer.AddLayer("upper", { mask: { bones: ["Spine"] } });   // Spine and its descendants
mixer.Play(wave, { layer: "upper", fade: 0.2 });
mixer.AddLayer("breath", { additive: true, weight: 0.5 });
mixer.Play(breathe, { layer: "breath" });
mixer.On("footstep", (event, state) => audio.PlaySound("step"));
// each frame
mixer.Update(dt);
hero.root.position[0] += mixer.rootMotion[0];
```

- **Blending.** On an override layer, states are averaged by weight; a total under 1 keeps what
  lies below. The layer is then laid over the layers below by `weight × mask`. An additive layer
  adds each state's change from its clip's first frame (quaternions multiply). Below everything is
  each property's rest value, read when a clip first binds it. A property no playing clip animates
  is not written. Discrete values come from the heaviest state.
- **Masks.** `{ bones: [...], descendants: true, properties: [...] }` or an array of names. Bone
  hierarchies come from `BoneHierarchy()` on the target (`Skeleton3D`, `SkeletalAnimator`).
- **Fades.** `Play(clip, { fade })` fades the layer's other states out over the same time
  (default: the clip's `blendIn`); `Stop(state, { fade })` uses `blendOut`. Faded states are
  removed. States fading out send no events unless `eventsWhileFadingOut`.
- **Determinism.** `Evaluate()` is a function of the states' times and weights; `SetStates(layer,
  [{ clip, time, weight }])` sets them directly (sequences scrub this way).
- **No allocation in steady state.** Bindings and buffers are made the first time a clip plays.
  After that, `Update` / `Evaluate` sample, blend and write without allocating. That includes
  scalars: V8 boxes doubles passed to calls it does not inline, so the hot samplers read them from
  registers (`SAMPLE_TIME`, `AnimationMath.REG`). The test suite plays 400k updates and asserts no
  garbage collection. Custom `Get`/`Set` targets and component writers of vector values allocate
  a value per write.

### glTF clips in the mixer

`AnimationClip.FromGltf(asset, name)` turns a glTF animation into a clip: `bones/<node>.*` tracks,
`morph/<node>` weights, CUBICSPLINE as bezier keys with the glTF tangents. It plays on a target
whose model has a `SkeletalAnimator` (the mixer writes its pose and calls `ApplyPose` once per
evaluation). It mixes with keyframe clips in the same mixer: layers, masks, additive bone
offsets, colour or light tracks on the same node. `SkeletalAnimator.Play/Seek` still play a
single glTF clip without a mixer.

## AnimationPlayer (scene component)

`node.components.AnimationPlayer` is exactly the constructor's `settings`:

| Field | Meaning |
| --- | --- |
| `clips` | Clip JSON, `{ name, asset }` (a clip document in the project's JSON resources) or `{ name, gltf, loop?, rootMotion? }` (an animation of the node's glTF model; `Level3D` gives the model a `SkeletalAnimator`) |
| `initial`, `playOnStart`, `speed` | The first state, autoplay, the mixer's speed |
| `transitions` | `[{ from, to, trigger?, when?, exitTime?, duration? }]`: `duration` is the crossfade |
| `parameters` | Initial values for `when` conditions |
| `layers` | `[{ name, weight, additive, mask }]` above the base layer (`PlayOn(layer, clip)`) |
| `rootMotion` | The clips' root motion moves the node |

Clip events reach `On(name, …)` listeners and the node's `on` lists (`SceneEvents`; payload
`{ data, clip, at }`), so a scene reacts to a footstep or a hit frame without code.

## 2D skeletons

Skeletal 2D animation with the engine's own format. It is authored by the Editor's animation
plugin; the runtime does not depend on any third-party runtime or format.

```json
{ "schema": "gameforge.skeleton2d/1", "name": "hero", "image": "hero_atlas", "imageScale": 1,
  "bones": [{ "name": "root" }, { "name": "hip", "parent": "root", "y": -48, "rotation": -1.5708, "length": 8 },
            { "name": "upper_arm", "parent": "torso", "x": 32, "rotation": 3.1416, "length": 20 }, "..."],
  "slots": [{ "name": "arm", "bone": "upper_arm", "attachment": "arm", "color": [1, 1, 1, 1], "blend": "normal" }, "..."],
  "skins": { "default": { "head": { "head": { "frame": [32, 0, 32, 32], "x": 14, "rotation": 1.5708, "width": 30, "height": 30 } },
                          "arm": { "arm": { "type": "mesh", "frame": [96, 0, 16, 48], "uvs": ["..."], "triangles": ["..."],
                                            "weights": [[["upper_arm", -2, 5, 1]], [["upper_arm", 20, 5, 0.5], ["forearm", 0, 5, 0.5]], "..."] } } },
             "armor": { "head": { "head": { "frame": [64, 0, 32, 32], "x": 15, "rotation": 1.5708, "width": 32, "height": 32 } } } },
  "ik": [{ "name": "reach", "type": "twoBone", "bones": ["upper_arm", "forearm"], "target": "aim", "mix": 0, "bendPositive": false }],
  "animations": { "walk": { "loop": true, "duration": 1, "tracks": ["..."], "events": [{ "at": 0, "name": "step" }] } } }
```

The full example is `test/fixtures/skeleton2d-hero.json`.

- **Space**: y down like the 2D screen, rotations in radians (positive turns +x toward +y), a
  bone's `length` along its local +x. Parents are listed before their children.
- **Slots** set the default draw order (first is drawn first). Each shows one attachment from
  the skin: a **region** (an image frame centred at `x, y` in the bone's space, rotated, scaled)
  or a **mesh** (`uvs` in the frame, `triangles`, and either `vertices` in the slot bone's space
  or `weights`: per vertex `[bone, x, y, weight]` influences, skinned on the CPU).
- **Skins** are attachment sets: the current skin's attachment, else `default`'s.
  `SetSkin(name)` / `SetAttachment(slot, name)` swap them.
- **IK**: `twoBone` (analytic; `bendPositive` picks the elbow side) and `ccd` (any chain,
  `iterations` passes). `mix` blends from the animated pose. IK always starts from the animated
  pose, so repeated poses do not drift.
- **Animation paths** (any clip, through the same mixer as 3D): `bones/<b>.position|x|y|rotation|scale|scaleX|scaleY`,
  `slots/<s>.color`, `slots/<s>.attachment` (discrete), `ik/<c>.mix`, `ik/<c>.bendPositive`,
  `drawOrder` (discrete: slot names; null restores the default), `skin` (discrete). Bone masks
  work on 2D bones.
- **Scene component** `Skeleton2D { skeleton, skin, scale, flipX, debugBones }`: `skeleton` names
  the document in the project's JSON resources. The node's `AnimationPlayer` animates it, and
  `{ name, skeleton: "walk" }` clips play the document's own animations. `SceneSystems2D` draws it
  with `SkeletonRenderer2D` on the level's screen at the node's object position.
- **Rendering** (`SkeletonRenderer2D`, canvas 2D):
  - Regions are transformed `drawImage` calls. Mesh triangles are affine-mapped and clipped, each
    grown by about a device pixel so neighbours meet without seams.
  - Slot alpha and additive blending are exact. RGB tint is approximated by a `brightness` filter,
    because canvas 2D has no per-draw colour multiply.
  - `imageScale` maps frame units to atlas pixels (2× atlases).
  - `debugBones` draws the bones.
- Playback (sampling, IK, skinning into a caller's buffer) allocates nothing in steady state.

## 3D skeletons

`Skeleton3D` is a skeleton authored in the engine (no import): bones with a rest pose, written by
any clip's `bones/...` tracks.

```js
import { Skeleton3D } from "gameforgejs/3d";
const arm = new Skeleton3D({ bones: [
    { name: "upper", position: [0, 2, 0] }, { name: "lower", parent: "upper", position: [0, -1, 0] },
    { name: "hand", parent: "lower", position: [0, -1, 0] }] });
arm.AttachToBone("hand", swordMesh, offsetMatrix);           // socket
arm.AddConstraint({ type: "twoBone", root: "upper", mid: "lower", end: "hand", target: () => goal, pole: [0, 1, 3] });
arm.AddConstraint({ type: "lookAt", bone: "upper", target: [0, 2, 5], axis: [0, 0, 1], weight: 0.5 });
new AnimationMixer(arm).Play(swingClip);
```

- **IK** (`BoneRig`): two-bone (law of cosines, the chain bends in its plane and is turned toward
  `pole`; out-of-reach targets stretch the chain toward them) and look-at (a local axis points at
  the target). Targets are in the skeleton's model space: an array or a function. Each
  constraint starts from the animated pose, never from the previous frame's IK, so the result
  does not drift.
- **Sockets**: `AttachToBone(bone, object, offset)` sets `object.transform.matrix` to the bone's
  matrix × offset each pose; the object's transform parent is the skeleton's root (`Skeleton3D`
  sets it) or the model's root (glTF).
- A glTF model's `SkeletalAnimator` has the same `rig`, `AttachToBone`, `AddConstraint` and
  `BoneHierarchy`.
- **Scene components** (`NODE_COMPONENT_SCHEMAS`): `BoneSocket { bone, position, rotation }` on a
  child node of a model node, and `BoneIK { constraints, enabled }` on the model node, where
  `target` / `pole` are node ids (read in the model's space every frame). `Level3D` wires both.
- **Authored skeletons on scene nodes** (ANI-02): `Skeleton3D { bones }` on any 3D node, `bones`
  being `[{ name, parent?, position, rotation, scale?, length? }]` (rest pose relative to the
  parent bone, parents first; `rotation` a quaternion `[x, y, z, w]` or Euler XYZ radians).
  `Level3D` builds a `Skeleton3D` whose root is the node's transform before the animation
  players bind (`SceneBones3D.Skeletons`), and keeps it as `skeleton3D` on the node's runtime
  object. The node's `AnimationPlayer` clips pose it with `bones/<name>.position|rotation|scale`
  tracks, bone masks see its hierarchy, and `BoneSocket` (on its child nodes) and `BoneIK` (on the
  node) work on it exactly as on a glTF model: a rig built from scene nodes, no import.
- **Retargeting basics**: `clip.Retarget({ Hips: "pelvis", ... }, { translation: 0.8 })` renames
  bone tracks, scales (or `"drop"`s) translations and keeps root motion. The skeletons must share
  rest orientations: no pose-space correction is made.

## Sequences (cinematics foundation)

```json
{ "schema": "gameforge.sequence/1", "name": "intro", "duration": 20,
  "tracks": [
    { "kind": "camera", "shots": [{ "start": 0, "camera": "cam_wide" }, { "start": 6, "camera": "cam_close", "fov": 35 }] },
    { "kind": "transform", "target": "cam_close", "tracks": [{ "property": "position", "keys": [[6, [0, 2, 5]], [12, [0, 2, 3]]] }] },
    { "kind": "property", "target": "lamp", "tracks": [{ "property": "Light.intensity", "keys": [[0, 0], [2, 4]] }] },
    { "kind": "activation", "target": "door_fx", "ranges": [[4, 9]] },
    { "kind": "animation", "target": "hero", "clips": [{ "start": 0, "clip": "walk", "duration": 6, "blendOut": 0.5 },
                                                       { "start": 5.5, "clip": "wave", "blendIn": 0.5 }] },
    { "kind": "audio", "clips": [{ "start": 0, "clip": "theme", "mode": "music", "volume": 0.6 }] },
    { "kind": "event", "keys": [{ "at": 10, "name": "explode", "target": "barrel" }] } ] }
```

- Tracks bind to scene nodes by id. `transform` / `property` tracks are clip tracks keyed in
  sequence time; `animation` clips are the target's `AnimationPlayer` clips (or inline clip JSON)
  sampled at `offset + (t − start) · speed`, with blend ramps (overlaps crossfade). Outside every
  clip the track holds the last ended clip's end pose.
- **Scrubbing is deterministic**: `Seek(t)` / `Evaluate(t)` set camera, transform, property,
  activation and animation tracks as a function of `t` only; they send no events and play no
  sound. Playback (`Play`, `OnUpdate`) also sends event keys once per crossing and starts audio
  clips whose start it crosses. `Skip()` (when `skippable`) jumps to the end state without
  events; `On("finish")` reports `completed`, `skipped` or `stopped`.
- **Camera cuts and blends**: the active shot is the last one started. `Level3D` points the level's
  camera along the shot node (−Z) each evaluation, with the shot's `fov` when given (a shot without
  `fov` keeps the latest earlier shot's). Animating the shot node moves the camera (camera tracks
  are evaluated after the transform tracks of the same time). CIN-02: a shot with `blend`
  (seconds) eases from the previous camera instead of cutting, over `blend` seconds from its
  `start`, with `ease` (`"linear"`, `"smooth"` (default), `"easeIn"`, `"easeOut"`, `"easeInOut"`,
  `"step"`): position linearly, direction by a spherical blend, field of view linearly. A blend
  that starts while another one runs blends from that running blend, so the camera never jumps;
  `player.cameraLayers` lists the shots in the mix (oldest first, with their weights) and
  `Level3D.ShotPose(layers)` gives the pose. A hard cut (another shot, no blend) calls
  `renderer.ResetTaaHistory()`, so temporal effects (TAA, motion-blur velocity) do not smear across it.
- **Screen overlays** (CIN-02, `gameforge.sequence/2`): `letterbox`, `fade` and `subtitle` tracks
  evaluate into `player.overlay` and are drawn by the engine UI (`DrawSequenceOverlay`,
  `UI/SequenceOverlay.js`) on the level's UI screen by the player itself (`overlays`, on by
  default), in this order: the bars, the fade, the caption.

  ```json
  { "kind": "letterbox", "aspect": 2.39, "keys": [{ "at": 0, "value": 0 }, { "at": 1.5, "value": 1, "ease": "easeOut" }] },
  { "kind": "fade", "color": [0, 0, 0], "keys": [{ "at": 0, "value": 1 }, { "at": 1.2, "value": 0 }, { "at": 15, "value": 1, "color": [1, 1, 1] }] },
  { "kind": "subtitle", "style": { "size": 40, "position": "bottom" }, "cues": [{ "start": 1.5, "end": 4.5, "text": "The gate has been closed for a hundred years.", "speaker": "Mira" }] }
  ```

  `letterbox` keys are how far the bars are in (0..1; 1 crops the frame to `aspect`, default
  2.39:1; a screen already wider gets no bars), `fade` keys the opacity of `color` (per key or per
  track, default black), each key reached with its own `ease` (default `"smooth"`; keys may also be
  `[at, value]` pairs). `subtitle` cues show from `start` to `end` (the latest started wins),
  fading over `fade` seconds (0.15), with the speaker's name in front; `style` takes `size` (in
  pixels of a 1080-high screen, 40), `color`, `speakerColor`, `background`, `position`
  (`"bottom"` / `"top"`), `margin`, `family`, `weight`. Overlays are part of scrubbing: `Seek(t)`
  sets them as a function of `t`.
- **Versions**: version 2 added the overlay track kinds; a document is written (`ToJSON`) with the
  oldest version that holds it, so a sequence without overlay tracks stays `gameforge.sequence/1`
  byte for byte (a `blend` on a shot is a version-1 field: an older runtime cuts there). This
  runtime reads versions 1 and 2 and refuses newer ones.
- **Scene component** `SequencePlayer { sequence, playOnStart, loop, speed, skippable, overlays }`, where
  `sequence` names a `gameforge.sequence` JSON resource. Events also reach the target node's
  `on` lists.
- The older `Timeline` class (code-only tracks of callbacks) is unchanged.

## Inspector schemas

The Editor builds forms from the engine's schemas, so new components need no editor change:
`SceneComponents.Fields("AnimationPlayer")` (with `layers`, `rootMotion`),
`SceneComponents.Fields("SequencePlayer")`, `SceneComponents.Fields("Skeleton2D")`, and the 3D `NODE_COMPONENT_SCHEMAS.BoneSocket` /
`BoneIK`.

## Checks

- `npm test`: `test/animation.test.mjs` checks sampling against reference curves (linear, step,
  smooth, Hermite-equivalent bezier, slerp, glTF CUBICSPLINE), crossfade weights, events exactly
  once (irregular frames, loops, pingpong, reverse), root motion across wraps, masks and additive
  layers, glTF + keyframe mixing against `SkeletalAnimator`, IK / sockets / retargeting,
  deterministic sequence scrubbing, and zero garbage collection in steady state.
- `test/skeleton2d.test.mjs`: 2D world transforms, weighted mesh and region vertices, two-bone /
  CCD IK (reach, bend side, no drift), clip timelines (bones, events, IK mix, colour, draw order,
  skin), the renderer's draw order and skins, scene wiring, zero allocation.
- `npm run check:animation -- --out <dir>`: a real browser renders three scenes and writes
  screenshots (`--scale 2`):
  - a keyframed, IK-driven `Skeleton3D` robot;
  - a glTF clip mixed with additive and colour keyframe layers;
  - the 2D hero walking, then waving with IK and swapping to its armor skin.

  It gates IK reach, frame changes, the skin timeline and GL errors.
- `npm run check:cinematics -- --out <dir>` (CIN-02): camera blend continuity sampled every
  millisecond (the largest step across each blend boundary against the blends' own largest step;
  a cut still cuts), deterministic seeks (400 shuffled seeks against a linear scrub, playback
  against seeks), the overlay ramps and bars, and (Playwright, device scale 2) screenshots of a
  scene through a blending sequence camera with the letterbox, subtitle and fade drawn by the
  `SequencePlayer`. `test/cinematics.test.mjs` covers the eases, versions, blends (chained ones
  included), overlay states and drawing.
