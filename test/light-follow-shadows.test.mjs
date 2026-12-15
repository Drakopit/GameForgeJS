// A light that follows a moving node (Light.Follow: headlights under a vehicle) with AAA-09 local
// shadows and AAA-03 volumetric local lights: its shadow tile is cached while the node stands
// still and drawn again when the node moves or turns; the volumetric march gets the moved light.
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/3d/index.js";
import { LoggingGL, ReflectionScene } from "./fixtures/reflection-scene.mjs";

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-5, `${message}: ${actual} != ${expected}`);

/** The fixture's logging GL, also keeping the last value of every uniform3fv upload (by name). */
function RecordingGL() {
    const gl = LoggingGL(), uniforms = new Map();
    const uniform3fv = gl.uniform3fv;
    gl.uniform3fv = (location, value) => { uniforms.set(String(location?.id).replace(/^u:/, ""), Array.from(value)); return uniform3fv(location, value); };
    return { gl, uniforms };
}

function HeadlightScene() {
    const { gl, uniforms } = RecordingGL();
    const fixture = ReflectionScene(E, { gl, options: { localShadows: true, volumetric: { density: 0.02, localLights: true, lightScattering: 0.5 } } });
    // The car: a node transform whose child light is a headlight 1 m up, 2 m ahead, pointing ahead and down.
    const car = new E.Transform3D({ position: [0, 0.5, 0] });
    const headlight = new E.SpotLight({ position: [0, 1.5, 2], direction: [0, -0.2, 1], range: 12, outerAngle: 0.5, innerAngle: 0.3 });
    headlight.castShadow = true;
    headlight.Follow(car);
    fixture.scene.Add(headlight);
    return { ...fixture, car, headlight, uniforms };
}

test("following spot light: shadow tile cached while the node is still, drawn again when it moves and turns", () => {
    const { renderer, render, car, headlight } = HeadlightScene();
    render(1);
    const spotTile = () => renderer.localShadowLayout.find(entry => entry.type === "spot");
    assert.ok(spotTile(), "the headlight has a shadow tile");
    render(1);
    const still = renderer.stats.localShadows;
    assert.equal(still.rendered, 0, "nothing moved: every tile cached");

    // The car drives 3 m along -z: the light (and its tile) follows.
    car.position = [0, 0.5, -3];
    render(1);
    assert.equal(renderer.stats.localShadows.rendered, 1, "only the headlight's tile is drawn again");
    assert.deepEqual(headlight.position, [0, 1.5, -1]);
    assert.deepEqual(spotTile().position, [0, 1.5, -1]);
    render(1);
    assert.equal(renderer.stats.localShadows.rendered, 0, "cached again once the car stops");

    // The car turns 90° about y: the direction turns with it (same position, new view).
    car.rotation = { x: 0, y: Math.PI / 2, z: 0 };
    render(1);
    assert.equal(renderer.stats.localShadows.rendered >= 1, true, "a turned headlight is drawn again");
    near(headlight.direction[1], -0.2 / Math.hypot(0.2, 1), "pitch kept");
    assert.ok(Math.abs(headlight.direction[0]) > 0.9 && Math.abs(headlight.direction[2]) < 1e-5, `turned: ${headlight.direction}`);
    renderer.Dispose();
});

test("following spot light: the volumetric march reads its moved position and turned direction", () => {
    const { renderer, render, car, headlight, uniforms } = HeadlightScene();
    render(2);
    car.position = [1, 0.5, -2];
    car.rotation = { x: 0, y: Math.PI / 2, z: 0 };
    render(1);
    assert.equal(renderer.volumetricDrawn, 1);
    // The march is the frame's last uSpotPosition / uSpotDirection upload (its only spot: the headlight).
    const position = uniforms.get("uSpotPosition"), direction = uniforms.get("uSpotDirection");
    for (let k = 0; k < 3; k++) {
        near(position[k], headlight.position[k], `uSpotPosition[${k}]`);
        near(direction[k], headlight.direction[k], `uSpotDirection[${k}]`);
    }
    // 1 m up and 2 m ahead of the car, which now faces +x.
    [3, 1.5, -2].forEach((value, k) => near(position[k], value, `moved [${k}]`));
    assert.ok(direction[0] > 0.9 && Math.abs(direction[2]) < 1e-5, `turned: ${direction}`);
    renderer.Dispose();
});
