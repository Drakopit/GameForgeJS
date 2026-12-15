// SC2-04: the `flattenPath` terrain modifier. A non-destructive stack over the stored heights
// (`Terrain3D.heights` stays the sculpted base; `effectiveHeights` is what is drawn, queried and
// collided with), flattened along a Path3D with width, falloff and offset, recomputed only where a
// path or a parameter change touches, and deterministic.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Terrain3D, TerrainModifiers, TERRAIN_MODIFIER_SCHEMAS, TERRAIN_MODIFIER_TYPES, Path3D, Transform3D, SceneManifest3D,
    PhysicsWorld3D, HeightfieldCollider3D, NODE_COMPONENT_SCHEMAS,
} from "../src/3d/index.js";
import { AssetManager, SceneDocument } from "../src/core/index.js";

/** A deterministic 0..1 value per integer cell. */
function hash01(i, j) {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h ^= h >>> 12;
    return (h >>> 0) / 4294967295;
}

const SIDE = 257, SIZE = [256, 256], SCALE = 12;

/** Rolling hills plus a little hash noise, 0..1. */
function hills() {
    const data = new Float32Array(SIDE * SIDE);
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) data[j * SIDE + i] = 0.5 + 0.3 * Math.sin(i / 23) * Math.cos(j / 31) + 0.05 * hash01(i, j);
    return { width: SIDE, height: SIDE, data };
}

/** A climbing S-curve road (frame "up"), banked on one bend, with a narrower middle. */
const ROAD = Object.freeze({
    frame: "up", width: 8,
    points: [[-110, 4, -90], [-60, 6, -40], { position: [-10, 9, -20], tilt: 6, width: 10 }, [30, 7, 20], [70, 8, 60], { position: [100, 10, 105], width: 6 }],
});
const FLATTEN = Object.freeze({ type: "flattenPath", path: "road", width: 0, falloff: 6, offset: -0.05 });

function build({ road = ROAD, modifiers = [FLATTEN], transform, pathTransform } = {}) {
    const path = new Path3D({ ...road, transform: pathTransform ?? null });
    const terrain = new Terrain3D({ heights: hills(), size: SIZE, heightScale: SCALE, chunkSize: 32, modifiers, paths: { road: path }, transform });
    return { terrain, path };
}

const sha = array => createHash("sha256").update(Buffer.from(array.buffer, array.byteOffset, array.byteLength)).digest("hex");
const positions = terrain => terrain.meshes.map(mesh => sha(mesh.geometry.positions));

/** World x, z of sample (i, j) of an untransformed terrain. */
const sampleXZ = (i, j) => [-SIZE[0] / 2 + (i * SIZE[0]) / (SIDE - 1), -SIZE[1] / 2 + (j * SIZE[1]) / (SIDE - 1)];

test("SC2-04: the modifier schema is in the SceneComponents format; the Terrain component lists the stack", () => {
    assert.deepEqual(TERRAIN_MODIFIER_TYPES, ["flattenPath", "carveRiver"]);
    const schema = TERRAIN_MODIFIER_SCHEMAS.flattenPath;
    assert.deepEqual(schema.fields.map(field => field.key), ["type", "path", "width", "falloff", "offset", "enabled"]);
    for (const field of schema.fields) assert.ok(Object.isFrozen(field) && typeof field.description === "string");
    const stack = Terrain3D.schema.fields.find(field => field.key === "modifiers");
    assert.equal(stack.type, "json");
    assert.deepEqual(stack.default, []);
    assert.equal(stack.itemSchemas, TERRAIN_MODIFIER_SCHEMAS);
    assert.equal(NODE_COMPONENT_SCHEMAS.Terrain, Terrain3D.schema);
    assert.deepEqual(TerrainModifiers.Resolve({ path: "road", falloff: -3 }), { type: "flattenPath", path: "road", width: 0, falloff: 0, offset: 0, enabled: true });
    assert.equal(TerrainModifiers.Resolve({ type: "erode" }), null);
});

test("SC2-04 acceptance: on the path axis HeightAt - road y - offset <= 2 cm; outside width + falloff no sample changes", () => {
    const { terrain, path } = build();
    const base = hills().data;
    assert.deepEqual(terrain.heights, base, "the stored heights stay the sculpted base");
    assert.notEqual(terrain.effectiveHeights, terrain.heights);
    // Along the axis, every 25 cm.
    let worst = 0, checked = 0;
    for (let s = 0; s <= path.Length(); s += 0.25, checked++) {
        const p = path.SampleAtDistance(s);
        worst = Math.max(worst, Math.abs(terrain.HeightAt(p[0], p[2]) - p[1] - FLATTEN.offset));
    }
    assert.ok(worst <= 0.02, `axis error ${worst}`);
    console.log(`flattenPath: ${checked} axis points, max |HeightAt - road y - offset| = ${(worst * 1000).toFixed(2)} mm`);
    // Every sample beyond the band + falloff (1 cm margin for the polyline) is bit-for-bit the base.
    let outside = 0, changed = 0, inside = 0;
    for (let j = 0; j < SIDE; j++) {
        for (let i = 0; i < SIDE; i++) {
            const [x, z] = sampleXZ(i, j);
            const closest = path.Closest([x, 0, z], { planar: true });
            const reach = path.WidthAt(closest.t) / 2 + FLATTEN.falloff;
            const index = j * SIDE + i;
            if (closest.gap > reach + 0.01) {
                outside++;
                if (terrain.effectiveHeights[index] !== base[index]) changed++;
            } else if (terrain.effectiveHeights[index] !== base[index]) inside++;
        }
    }
    assert.equal(changed, 0, "no sample outside width + falloff changes");
    assert.ok(outside > SIDE * SIDE * 0.8 && inside > 1000, `${outside} outside, ${inside} flattened`);
    console.log(`flattenPath: ${inside} samples flattened, ${outside} outside the band unchanged`);
});

test("SC2-04: the band follows the tilt (cross slope) and blends by falloff; width overrides the path's", () => {
    const { terrain, path } = build({ modifiers: [{ ...FLATTEN, width: 4 }] });
    // At the banked point, the band's edges follow the frame's binormal.
    const frame = path.FrameAt(path.ClosestT([-10, 9, -20]));
    for (const side of [-1.5, 1.5]) {
        const x = frame.position[0] + frame.binormal[0] * side, z = frame.position[2] + frame.binormal[2] * side;
        const expected = frame.position[1] + frame.binormal[1] * side + FLATTEN.offset;
        assert.ok(Math.abs(terrain.HeightAt(x, z) - expected) < 0.03, `side ${side}: ${terrain.HeightAt(x, z)} vs ${expected}`);
    }
    // Beyond width 4 + falloff 6 = 8 from the axis (not 10/2 + 6 = 11) the terrain is the base.
    const plain = new Terrain3D({ heights: hills(), size: SIZE, heightScale: SCALE, chunkSize: 32 });
    const x = frame.position[0] + frame.binormal[0] * 9, z = frame.position[2] + frame.binormal[2] * 9;
    assert.equal(terrain.HeightAt(x, z), plain.HeightAt(x, z));
    const x2 = frame.position[0] + frame.binormal[0] * 5, z2 = frame.position[2] + frame.binormal[2] * 5;
    assert.notEqual(terrain.HeightAt(x2, z2), plain.HeightAt(x2, z2), "inside the falloff the surface blends");
});

test("SC2-04: deterministic (same bytes twice); the chunks draw the effective surface", () => {
    const a = build().terrain, b = build().terrain;
    assert.equal(sha(a.effectiveHeights), sha(b.effectiveHeights));
    assert.deepEqual(positions(a), positions(b));
    const mesh = a.chunks[5];
    const columns = mesh.i1 - mesh.i0 + 1;
    for (let j = mesh.j0; j <= mesh.j1; j += 7) {
        for (let i = mesh.i0; i <= mesh.i1; i += 7) {
            assert.equal(mesh.mesh.geometry.positions[((j - mesh.j0) * columns + (i - mesh.i0)) * 3 + 1], Math.fround(a.effectiveHeights[j * SIDE + i] * SCALE));
        }
    }
});

test("SC2-04: editing the path or the parameters recomputes only the touched chunks", () => {
    const { terrain } = build();
    const before = positions(terrain);
    const total = terrain.chunks.length;
    // Move the last point: only the chunks near the end of the road change.
    const moved = new Path3D({ ...ROAD, points: [...ROAD.points.slice(0, -1), { position: [110, 12, 100], width: 6 }] });
    const refreshed = terrain.SetModifiers(terrain.modifiers, { paths: { road: moved } });
    assert.ok(refreshed > 0 && refreshed < total / 2, `${refreshed} of ${total} chunks refreshed`);
    const after = positions(terrain);
    const changed = after.filter((hash, index) => hash !== before[index]).length;
    assert.ok(changed > 0 && changed <= refreshed);
    // Same result as building with the moved path.
    assert.equal(sha(terrain.effectiveHeights), sha(build({ road: { ...ROAD, points: moved.points.map(p => ({ ...p })) } }).terrain.effectiveHeights));
    // Nothing changed: nothing refreshed.
    assert.equal(terrain.UpdateModifiers(), 0);
    // A parameter change re-applies only that modifier's band.
    assert.ok(terrain.SetModifiers([{ ...FLATTEN, offset: 0.5 }]) < total);
    console.log(`flattenPath: moving one point refreshed ${refreshed} of ${total} chunks (${changed} changed)`);
});

test("SC2-04: sculpting under the road keeps it flat; removing the stack restores the sculpted surface", () => {
    const { terrain, path } = build();
    const p = path.SampleAt(0.5);
    const [lx, lz] = terrain.ToLocal(p[0], p[2]);
    const ci = Math.round((lx / SIZE[0] + 0.5) * (SIDE - 1)), cj = Math.round((lz / SIZE[1] + 0.5) * (SIDE - 1));
    const sculpted = new Float32Array(terrain.heights);
    for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) sculpted[j * SIDE + i] += 0.5;
    const flat = terrain.HeightAt(p[0], p[2]);
    terrain.SetHeights(sculpted, { i0: ci - 2, j0: cj - 2, i1: ci + 2, j1: cj + 2 });
    assert.equal(terrain.heights[cj * SIDE + ci], sculpted[cj * SIDE + ci], "the base takes the sculpt");
    assert.equal(terrain.HeightAt(p[0], p[2]), flat, "the road bed stays flat");
    // Removing the modifier: the surface is the stored heights again (the same array).
    const plain = new Terrain3D({ heights: { width: SIDE, height: SIDE, data: sculpted }, size: SIZE, heightScale: SCALE, chunkSize: 32 });
    assert.ok(terrain.SetModifiers([]) > 0);
    assert.equal(terrain.effectiveHeights, terrain.heights);
    assert.deepEqual(positions(terrain), positions(plain));
    // A disabled modifier or one whose path is missing changes nothing.
    assert.equal(terrain.SetModifiers([{ ...FLATTEN, enabled: false }, { ...FLATTEN, path: "nope" }]), 0);
    assert.equal(terrain.effectiveHeights, terrain.heights);
});

test("SC2-04: moved and rotated nodes; physics rays and contacts use the flattened surface", () => {
    const transform = new Transform3D({ position: [20, -3, 10], rotation: [0, 30, 0] });
    const pathTransform = new Transform3D({ position: [5, 2, -4] });
    const { terrain, path } = build({ transform, pathTransform });
    const world = new PhysicsWorld3D();
    world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain }) });
    const matrix = pathTransform.GetMatrix();
    let worst = 0;
    for (let s = 5; s < path.Length() - 5; s += 3) {
        const [x, y, z] = path.SampleAtDistance(s);
        const wx = x + matrix[12], wy = y + matrix[13], wz = z + matrix[14];
        if (!terrain.Contains(wx, wz)) continue;
        worst = Math.max(worst, Math.abs(terrain.HeightAt(wx, wz) - wy - FLATTEN.offset));
        const hit = world.Raycast([wx, wy + 20, wz], [0, -1, 0], 100);
        assert.ok(hit && Math.abs(hit.point[1] - terrain.HeightAt(wx, wz)) < 1e-4, "the heightfield ray hits the road bed");
    }
    assert.ok(worst <= 0.02, `axis error ${worst}`);
});

test("SC2-04: SceneDocument + SceneManifest3D: a Terrain3D node's flattenPath finds the Path3D node by id", () => {
    const scene = {
        format: "gameforgejs.scene", version: 1, id: "road", dimension: "3d", name: "Road",
        nodes: [
            { id: "ground", type: "Terrain3D", components: { Terrain: { size: [64, 64], resolution: 65, chunkSize: 16, heightScale: 10, modifiers: [{ type: "flattenPath", path: "road", falloff: 3, offset: 0.25 }] } } },
            { id: "road", type: "Path3D", transform: { position: [0, 1, 0] }, components: { Path: { frame: "up", width: 6, points: [[-25, 0, -20], [0, 2, 0], [25, 1, 20]] } } },
        ],
    };
    const manifest = new SceneDocument(scene).ToManifest3D();
    assert.deepEqual(manifest.objects.map(object => [object.id, object.nodeType]), [["ground", "Terrain3D"], ["road", "Path3D"]]);
    const { nodes } = SceneManifest3D.Create(manifest, { assets: new AssetManager({ shared: false }) });
    const terrain = nodes.get("ground").terrain, path = nodes.get("road").path;
    assert.ok(path instanceof Path3D);
    const p = path.SampleAt(0.5);
    assert.ok(Math.abs(terrain.HeightAt(p[0], p[2]) - (p[1] + 1) - 0.25) < 0.02, "the flat terrain rises to the road");
    assert.equal(terrain.HeightAt(30, -30), 0, "away from the road it stays flat");
});
