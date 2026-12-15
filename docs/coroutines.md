# Component coroutines

Every `Component` (2D, 3D, and editor or project scripts that extend it) can run coroutines:
generator functions that pause at a `yield` and resume when a condition holds. It works like
Unity's `StartCoroutine`, using JavaScript generators in place of `IEnumerator`.

```js
import { Component } from "gameforgejs/core";

export class Blinker extends Component {
    OnStart() {
        this.blink = this.StartCoroutine(this.Blink(5)); // a *method: `this` is the component
    }

    *Blink(times) {
        for (let i = 0; i < times; i++) {
            this.owner.visible = !this.owner.visible;
            yield this.Wait(0.25);
        }
        return "finished";
    }
}
```

`StartCoroutine(routine, ...args)` accepts any of these:

- a generator object: `this.StartCoroutine(this.Loop())`;
- a generator function, called with `this` bound to the component:
  `this.StartCoroutine(function* (n) { yield this.Wait(n); }, 2)`;
- the name of a generator method: `this.StartCoroutine("Loop", arg)`.

The coroutine runs right away, up to its first `yield`, as in Unity.

## Yield instructions

| yield | resumes |
| --- | --- |
| `null` / `undefined` (any plain value) | next frame (Unity `yield return null`) |
| `this.Wait(s)` | after `s` seconds of scaled game time (`WaitForSeconds`) |
| `this.WaitRealtime(s)` | after `s` seconds of unscaled time, ignoring `timeScale` and hit stop (`WaitForSecondsRealtime`) |
| `this.WaitFrames(n)` | after `n` frames |
| `this.WaitForFixedUpdate()` | right after the next fixed step |
| `this.WaitUntil(pred)` / `this.WaitWhile(pred)` | when `pred()` becomes truthy / falsy. It is checked once per frame, starting next frame, with `this` set to the component |
| a generator (`yield this.Child()`) | the generator runs nested and starts in the same frame. The outer one resumes with its return value |
| a `Coroutine` handle | when that coroutine finishes, with its result |
| a Promise (any thenable) | when it settles, with its value. A rejection is thrown at the `yield`, so `try/catch` catches it |

The same instructions are exported as functions (`WaitForSeconds`, `WaitForSecondsRealtime`,
`WaitFrames`, `WaitForFixedUpdate`, `WaitUntil`, `WaitWhile`) for code outside a component.

## Handle

`StartCoroutine` returns a `Coroutine`:

- `Stop()`: stops the coroutine. The pending `finally` blocks run. You can call it from inside the coroutine.
- `done` / `isRunning`, `stopped`, `result` (the return value), `error`
- `promise`: resolves with the result, resolves with `undefined` when the coroutine is stopped, and rejects with the error.
- `IgnorePause()`: keeps the coroutine running while the game is paused (see below).

`this.StopCoroutine(handle)` and `this.StopAllCoroutines()` work as they do in Unity.

## When coroutines run, pause and stop

- `Engine` and `Game` advance coroutines once per frame, after the level's `OnUpdate`
  (`Coroutines.Update`). Coroutines waiting on `WaitForFixedUpdate` resume after each fixed step
  (`Coroutines.FixedUpdate`). The scheduler is global, so it does not depend on who calls a
  component's `OnUpdate`. A custom loop can call `Coroutines.Update(dt, realDt)` and
  `Coroutines.FixedUpdate()` itself.
- **Paused, not stopped**, while any of these holds:
  - the component is disabled (`enabled === false`);
  - its owner is inactive (`active === false` or `enabled === false`);
  - the game is paused, meaning the frame's game delta is 0 (`timeScale = 0` or hit stop).

  While a coroutine is paused, none of its waits advance: no seconds pass, real time included,
  and no frames are counted. It continues from where it was once the condition clears.
  `handle.IgnorePause()` lets a coroutine keep running during a game pause, which is useful for
  pause menus with `WaitRealtime`. It still pauses when its component is disabled.

  **This differs from Unity.** Unity keeps a coroutine running when its MonoBehaviour is disabled
  and stops it when the GameObject is deactivated. GameForgeJS pauses in both cases, so turning a
  component or entity off and on again never loses a running sequence.
- **Stopped** when the component is detached (`RemoveComponent`, the entity is destroyed, or the
  level exits) or destroyed. A coroutine also stops if the component's owner changes or is
  destroyed. This works even when a subclass overrides `OnDestroy` without calling `super`.
- **Exceptions** are reported through `Logger` as
  `Coroutine in <Component> on "<owner name>" failed: …`. An exception ends only that coroutine;
  the frame loop and other coroutines keep running. An exception in a nested generator is thrown
  at the outer `yield`, where `try/catch` can handle it.
- Steady state allocates nothing per frame. Each `Wait*` call allocates one small object (except
  `WaitForFixedUpdate`, which returns a shared instance), and only when it is yielded.

## Example: Unity's Update / FixedUpdate counter

This is Unity's `MonoBehaviour.FixedUpdate` sample. It counts Update and FixedUpdate calls and
samples the counts once a second from a coroutine.

Unity (C#):

```csharp
public class ExampleScript : MonoBehaviour {
    private float updateCount = 0, fixedUpdateCount = 0;
    private float updateUpdateCountPerSecond, updateFixedUpdateCountPerSecond;

    void Awake() { StartCoroutine(Loop()); }
    void Update() { updateCount += 1; }
    void FixedUpdate() { fixedUpdateCount += 1; }

    IEnumerator Loop() {
        while (true) {
            yield return new WaitForSeconds(1);
            updateUpdateCountPerSecond = updateCount;
            updateFixedUpdateCountPerSecond = fixedUpdateCount;
            updateCount = 0;
            fixedUpdateCount = 0;
        }
    }
}
```

GameForgeJS:

```js
import { Component } from "gameforgejs/core";

export class UpdateCounter extends Component {
    updateCount = 0;
    fixedUpdateCount = 0;
    updatesPerSecond = 0;
    fixedUpdatesPerSecond = 0;

    OnStart() { this.StartCoroutine(this.Loop()); }
    OnUpdate() { this.updateCount += 1; }
    OnFixedUpdate() { this.fixedUpdateCount += 1; }

    *Loop() {
        while (true) {
            yield this.Wait(1);
            this.updatesPerSecond = this.updateCount;
            this.fixedUpdatesPerSecond = this.fixedUpdateCount;
            this.updateCount = 0;
            this.fixedUpdateCount = 0;
        }
    }
}
```

With a 120 Hz display and the default 60 Hz fixed step, this reports about 120 updates and 60
fixed updates per second. `test/coroutines.test.mjs` runs it through the `Game` loop.
