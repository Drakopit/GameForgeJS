# Loading screen

Every game started with `BootstrapGame` or `Game` shows a loading screen until its scene is ready
to play, the way most games do, and again on scene switches. It is on by default
(`config.loading.enabled`) and lives in `src/core/Loading/LoadingScreen.js` (`gameforgejs/core`:
`LoadingScreen`, `LoadingTracker`, `LoadingView`).

## What it waits for

Progress is a weighted sum of phases with real counts. The value shown never goes back (totals grow
while work is discovered) and stays under 100 % until the load settles.

| Phase | Weight | Counted from |
| --- | --- | --- |
| `assets` | 0.4 | `AssetManager.Progress()`: eager manifest assets loaded / registered |
| `scene` | 0.15 | the level's `OnStart` (scene build) returned |
| `shaders` | 0.3 | `level.readiness.programs`: linked (or failed) / asked for since the load began |
| `textures` | 0.1 | `level.readiness.textures`: uploaded / uploaded + loading |
| `settle` | 0.05 | consecutive settled frames / `settleFrames` |

`level.readiness` is renderer-agnostic: `Level3D` returns its `WebGL3DRenderer.readiness`; a level
without one (2D, WebGPU today) counts as ready once it draws. A renderer that wants to be waited for
returns `{ ready, programs: { requested, ready, pending, failed }, textures: { loading, uploaded, failed } }`.

The screen hides after `settleFrames` (10) consecutive frames that have `readiness.ready`, no
program linking, no tracked task, and a frame interval under
`max(settleFrameMs, settleRatio × the fastest ready frame)` (50 ms, 2×): a shader-compile hitch
resets the count, so it is not shown to the player. The relative limit lets slow hardware settle on
its own steady frame time. `maxWaitMs` (30 s) bounds the wait with its own timer (it also covers a
loop that died): the screen reveals and logs a warning listing what was still pending.

## The game loop while it covers

Frames keep drawing (programs are asked for, link and warm; textures upload) and the GUI runs. With
`holdGameplay` (default), no `update`, fixed step or coroutine runs: gameplay, cinematics and timers
start on the first frame after the reveal. On a scene switch (`context.scenes.Load`, `Next`,
`Back`) the screen covers first and the switch happens on the next frame, after the screen painted.
A failed start or frame removes the screen at once, so errors stay visible.

## Settings (`config/game.config.json`)

```json
{
  "loading": {
    "enabled": true, "onSceneChange": true, "holdGameplay": true,
    "settleFrames": 10, "settleFrameMs": 50, "settleRatio": 2, "maxWaitMs": 30000, "fadeMs": 300,
    "title": "", "logo": "", "background": "#0b0d10", "color": "#ece8e1", "accent": "#d9a441",
    "track": "rgba(255,255,255,0.14)", "tips": [], "tipIntervalMs": 6000,
    "locale": "", "labels": {}, "weights": { "assets": 0.4, "scene": 0.15, "shaders": 0.3, "textures": 0.1, "settle": 0.05 }
  }
}
```

`title` defaults to `window.title`. Labels are English or Portuguese after `locale` or the page's
`lang`; `labels` overrides any of `assets`, `scene`, `shaders`, `textures`, `settle`, `tasks`.

## From code

```js
setup(context) {
    // Keep the screen up until extra work ends.
    context.loading.Track(LoadIntro(), "Intro");
    // React to it.
    context.events.on("loading:progress", ({ progress, phase, label }) => { /* ... */ });
    context.events.on("loading:ready", ({ ms, timedOut, pending }) => { /* start the music */ });
    // Or draw it yourself: mount(container, screen), update(state), unmount(fadeMs).
    context.loading.SetView(myView);
}
```

`loading:ready` is also emitted (with `disabled: true`) when the screen is turned off, so hooks on
it work either way.

## Accessibility

The default view is a DOM overlay (not the WebGL scene) animated with CSS transforms, so it keeps
moving while the main thread builds the scene. The bar has `role="progressbar"` with
`aria-valuemin`, `aria-valuemax`, `aria-valuenow` and `aria-valuetext`; tips are announced politely;
`prefers-reduced-motion` turns the shimmer and the fade off.
