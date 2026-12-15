// Action maps (ED-03): keyboard, mouse, touch and gamepad rules, rule lists or
// `{ deadzone, bindings }` mappings, and the per-action deadzone.
import test from "node:test";
import assert from "node:assert/strict";
import { ActionManager, Input } from "../src/core/index.js";

/** A scoped Input over a fake target, with a controllable gamepad axis. */
function rig(mappings) {
    const listeners = {};
    const target = {
        addEventListener(name, handler) { (listeners[name] ??= []).push(handler); },
        removeEventListener() {},
    };
    const events = { on: () => () => {} };
    const input = Input.CreateScoped({ target, events, config: {} });
    const pad = { index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    input.instance.gamepad.ReadBrowserGamepads = () => [pad];
    class Actions extends ActionManager { static input = input; static mappings = mappings; }
    const fire = (name, event) => (listeners[name] ?? []).forEach(handler => handler(event));
    const frame = () => input.Update.call({ instance: input.instance });
    const endFrame = () => input.LateUpdate.call({ instance: input.instance });
    return { Actions, input, pad, fire, frame, endFrame };
}

test("rule lists and { deadzone, bindings } mappings both read", () => {
    const { Actions, fire, frame } = rig({
        JUMP: [{ device: "keyboard", input: "Space" }],
        LEFT: { deadzone: 0.3, bindings: [{ device: "keyboard", input: "KeyA" }] },
    });
    fire("keydown", { code: "Space" }); fire("keydown", { code: "KeyA" }); frame();
    assert.equal(Actions.IsAction("JUMP"), true);
    assert.equal(Actions.IsActionDown("JUMP"), true);
    assert.equal(Actions.IsAction("LEFT"), true);
    assert.equal(Actions.IsActionDown("LEFT"), true);
    assert.deepEqual(Actions.GetRules("LEFT"), [{ device: "keyboard", input: "KeyA" }]);
    assert.equal(Actions.GetDeadzone("JUMP"), ActionManager.DEFAULT_DEADZONE);
    assert.equal(Actions.GetDeadzone("LEFT"), 0.3);
});

test("a per-action deadzone sets the pressed threshold of an axis", () => {
    const axisLeft = { device: "gamepad", input: { axis: "LEFT_X", direction: "negative" } };
    const { Actions, pad, frame, endFrame } = rig({
        Soft: { deadzone: 0.25, bindings: [axisLeft] },
        Hard: [axisLeft],
    });
    pad.axes[0] = -0.4; frame();
    diagnostic(`axis -0.4: Soft ${Actions.GetActionValue("Soft")} Hard ${Actions.GetActionValue("Hard")}`);
    assert.equal(Actions.IsAction("Soft"), true, "0.4 passes a 0.25 deadzone");
    assert.equal(Actions.IsActionDown("Soft"), true);
    assert.equal(Actions.IsAction("Hard"), false, "0.4 is under the default 0.5");
    assert.equal(Actions.IsActionDown("Hard"), false);
    assert.ok(Math.abs(Actions.GetActionValue("Hard") - 0.4) < 1e-9, "no explicit deadzone: raw analog value");
    endFrame();
    pad.axes[0] = -0.1; frame();
    assert.equal(Actions.IsActionUp("Soft"), true);
    assert.equal(Actions.GetActionValue("Soft"), 0, "explicit deadzone: zero below it");
});

test("mouse button rules (index or name)", () => {
    const { Actions, fire, frame, endFrame } = rig({ Fire: [Input.MouseButton(0)], Aim: [{ device: "mouse", input: "right" }] });
    fire("mousedown", { button: 2, clientX: 1, clientY: 1 }); frame();
    assert.equal(Actions.IsAction("Aim"), true);
    assert.equal(Actions.IsActionDown("Aim"), true);
    assert.equal(Actions.IsAction("Fire"), false);
    endFrame();
    fire("mouseup", { button: 2, clientX: 1, clientY: 1 }); frame();
    assert.equal(Actions.IsAction("Aim"), false);
    assert.equal(Actions.IsActionUp("Aim"), true);
});

test("touch rules: finger slots", () => {
    const { Actions, fire, frame, endFrame } = rig({ Tap: [Input.TouchContact(0)], Two: [Input.TouchContact(1)] });
    fire("touchstart", { changedTouches: [{ identifier: 7, clientX: 0, clientY: 0 }] }); frame();
    assert.equal(Actions.IsAction("Tap"), true);
    assert.equal(Actions.IsActionDown("Tap"), true);
    assert.equal(Actions.IsAction("Two"), false);
    endFrame();
    fire("touchstart", { changedTouches: [{ identifier: 8, clientX: 0, clientY: 0 }] }); frame();
    assert.equal(Actions.IsActionDown("Tap"), false, "the first finger was already down");
    assert.equal(Actions.IsActionDown("Two"), true);
    endFrame();
    fire("touchend", { changedTouches: [{ identifier: 8, clientX: 0, clientY: 0 }, { identifier: 7, clientX: 0, clientY: 0 }] }); frame();
    assert.equal(Actions.IsActionUp("Tap"), true);
    assert.equal(Actions.IsActionUp("Two"), true);
    assert.equal(Actions.IsAction("Tap"), false);
});

test("MapAction with a deadzone stores { deadzone, bindings }", () => {
    class Actions extends ActionManager { static mappings = {}; }
    Actions.MapAction("A", [Input.Keyboard("KeyA")]).MapAction("B", [Input.Keyboard("KeyB")], { deadzone: 0.2 });
    assert.deepEqual(Actions.mappings, { A: [{ device: "keyboard", input: "KeyA" }], B: { deadzone: 0.2, bindings: [{ device: "keyboard", input: "KeyB" }] } });
});

function diagnostic(message) { test.diagnostic?.(message) ?? console.log(message); }
