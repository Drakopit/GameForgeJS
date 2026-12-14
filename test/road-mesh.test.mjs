// SC2-03: the RoadMesh component on a Path3D node. A cross-section profile (lanes, shoulders,
// curbs) swept along the path, continuous v along the arc length, three GGX material slots,
// chunked meshes with seam gap 0 and their own culling, an optional drape onto a terrain, and the
// road's triangles as static mesh-collider data.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    RoadMesh, ROAD_COMPONENT, ROAD_MATERIAL_SLOTS, Path3D, Terrain3D, Transform3D, SceneManifest3D, NODE_COMPONENT_SCHEMAS,
    StandardMaterial, WebGL3DRenderer, Scene3D, PerspectiveCamera, DirectionalLight,
} from "../src/3d/index.js";
import { AssetManager, SceneDocument } from "../src/core/index.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** About 1 km of road: hills, a hairpin-ish bend banked 5 degrees, widths 8..10 (frame "up"). */
const KM = Object.freeze({
    frame: "up", width: 9,
    points: [[0, 0, 0], [180, 6, -40], { position: [340, 14, 40], tilt: 5, width: 10 }, [300, 18, 180], [150, 12, 230], { position: [20, 8, 330], width: 8 }, [-60, 4, 420], [-120, 2, 470]],
});

const sha = array => createHash("sha256").update(Buffer.from(array.buffer, array.byteOffset, array.byteLength)).digest("hex");

/** Vertices of a geometry whose v is exactly `v`: their positions, sorted (as strings of their bits). */
function ringAt(geometry, v) {
    const out = [];
    for (let k = 0; k < geometry.vertexCount; k++) {
        if (geometry.uvs[k * 2 + 1] !== v) continue;
        out.push([geometry.positions[k * 3], geometry.positions[k * 3 + 1], geometry.positions[k * 3 + 2]].join(","));
    }
    return out.sort();
}

/** Möller-Trumbore against a soup; nearest hit distance along a downward ray, or null. */
function castDown(soup, x, z, top = 1000) {
    const { positions: p, indices } = soup;
    let best = null;
    for (let t = 0; t < indices.length; t += 3) {
        const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
        // Quick reject in x-z.
        if (Math.min(p[a], p[b], p[c]) > x || Math.max(p[a], p[b], p[c]) < x || Math.min(p[a + 2], p[b + 2], p[c + 2]) > z || Math.max(p[a + 2], p[b + 2], p[c + 2]) < z) continue;
        const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
        // Direction (0, -1, 0): h = d x e2, det = e1 . h.
        const h = [-e2[2], 0, e2[0]], det = e1[0] * h[0] + e1[2] * h[2];
        if (Math.abs(det) < 1e-12) continue;
        const s = [x - p[a], top - p[a + 1], z - p[a + 2]];
        const u = (s[0] * h[0] + s[2] * h[2]) / det;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
        const v = -q[1] / det;
        if (v < -1e-9 || u + v > 1 + 1e-9) continue;
        const distance = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
        if (distance >= 0 && (best === null || distance < best)) best = distance;
    }
    return best === null ? null : top - best;
}

test("SC2-03: the RoadMesh schema is in NODE_COMPONENT_SCHEMAS; Resolve fills the profile and the three GGX slots", () => {
    assert.equal(ROAD_COMPONENT, "RoadMesh");
    assert.deepEqual(ROAD_MATERIAL_SLOTS, ["lanes", "shoulder", "curb"]);
    assert.equal(NODE_COMPONENT_SCHEMAS.RoadMesh, RoadMesh.schema);
    assert.deepEqual(RoadMesh.schema.fields.map(field => field.key), ["profile", "materials", "uvScale", "step", "chunkLength", "conform", "conformOffset", "collider", "castShadow", "receiveShadow"]);
    for (const field of RoadMesh.schema.fields) assert.ok(Object.isFrozen(field) && typeof field.description === "string");
    const resolved = RoadMesh.Resolve({ profile: { lanes: 0, shoulder: -1, curb: { height: 0.2 } }, materials: { lanes: { brdf: "ggx", roughness: 0.5 } }, step: 0 });
    assert.deepEqual(resolved.profile, { width: 0, lanes: 1, shoulder: 0, curb: { width: 0.3, height: 0.2 } });
    assert.deepEqual(resolved.materials.lanes, { brdf: "ggx", roughness: 0.5 });
    for (const slot of ROAD_MATERIAL_SLOTS) assert.equal(resolved.materials[slot].brdf, "ggx");
    assert.equal(resolved.step, 0.05);
});

test("SC2-03 acceptance: 1 km <= 60k triangles; chunk seams gap 0; v continuous; vertical rays hit the mesh within 1e-3", () => {
    const path = new Path3D(KM);
    const road = new RoadMesh({ path });
    const length = path.Length();
    assert.ok(length > 1000 && length < 1300, `length ${length}`);
    // Triangles per km.
    const perKm = (road.triangleCount * 1000) / length;
    assert.ok(perKm <= 60000, `${perKm} triangles per km`);
    // Chunks: 3 slot meshes each; every boundary ring is the same vertices in both chunks.
    assert.equal(road.chunks.length, Math.ceil(length / 50));
    let seams = 0, worstV = 0;
    for (let c = 0; c + 1 < road.chunks.length; c++) {
        const a = road.chunks[c], b = road.chunks[c + 1];
        assert.equal(a.end, b.start);
        for (const slot of ROAD_MATERIAL_SLOTS) {
            const v = a.end / road.uvScale;
            const left = ringAt(a.meshes[slot].geometry, v), right = ringAt(b.meshes[slot].geometry, v);
            assert.ok(left.length > 0);
            assert.deepEqual(left, right, `chunk ${c}/${c + 1} ${slot}: the seam vertices are the same bits`);
            seams++;
        }
    }
    // v: arc length / uvScale, monotonic within a strip, no jump at a seam (the max step is the ring spacing).
    const lanes = road.chunks.map(chunk => chunk.meshes.lanes.geometry);
    let previous = 0;
    for (const geometry of lanes) {
        const columns = road.profile.lanes + 1;
        for (let k = 0; k < geometry.vertexCount; k += columns) {
            const v = geometry.uvs[k * 2 + 1];
            worstV = Math.max(worstV, Math.abs(v - previous) > road.step / road.uvScale + 1e-6 ? Math.abs(v - previous) : 0);
            assert.ok(v >= previous - 1e-4, "v never steps back by more than 1e-4");
            previous = v;
        }
    }
    assert.equal(worstV, 0, "no v jump larger than one ring");
    // Vertical rays at seeded points over the paved band land on the analytic road surface.
    const soup = road.collider;
    let state = 99, worst = 0, rays = 0;
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let n = 0; n < 400; n++) {
        const frame = path.FrameAtDistance(5 + next() * (length - 10));
        const side = (next() * 2 - 1) * (frame.width / 2) * 0.98;
        const x = frame.position[0] + frame.binormal[0] * side, z = frame.position[2] + frame.binormal[2] * side;
        const expected = frame.position[1] + frame.binormal[1] * side;
        const hit = castDown(soup, x, z);
        assert.ok(hit !== null, `ray ${n} hits`);
        worst = Math.max(worst, Math.abs(hit - expected));
        rays++;
    }
    assert.ok(worst <= 1e-3, `vertical ray error ${worst}`);
    console.log(`RoadMesh 1 km: ${length.toFixed(1)} m, ${road.triangleCount} triangles (${perKm.toFixed(0)}/km), ${road.chunks.length} chunks x 3 slots, ${seams} seams gap 0, ${rays} vertical rays max error ${(worst * 1000).toFixed(3)} mm`);
});

test("SC2-03: cross-section: lanes u 0..lanes, shoulders and curbs; curbs stand curb.height above the band; top faces wind up", () => {
    const path = new Path3D({ frame: "up", width: 10, points: [[0, 0, 0], [0, 0, -40]] });
    const road = new RoadMesh({ path, profile: { lanes: 3, shoulder: 1.5, curb: { width: 0.4, height: 0.2 } }, chunkLength: 100 });
    const { lanes, shoulder, curb } = road.chunks[0].meshes;
    // Straight road along -z: binormal is -x ... the right of travel.
    const xs = geometry => [...new Set(Array.from({ length: geometry.vertexCount }, (_, k) => Math.round(geometry.positions[k * 3] * 1000) / 1000))].sort((a, b) => a - b);
    assert.deepEqual(xs(lanes.geometry), [-3.5, -7 / 6, 7 / 6, 3.5].map(x => Math.round(x * 1000) / 1000));
    assert.deepEqual(xs(shoulder.geometry), [-5, -3.5, 3.5, 5]);
    assert.deepEqual(xs(curb.geometry), [-5.4, -5, 5, 5.4]);
    const us = [...new Set(Array.from({ length: lanes.geometry.vertexCount }, (_, k) => lanes.geometry.uvs[k * 2]))].sort();
    assert.deepEqual(us, [0, 1, 2, 3]);
    const topY = Math.max(...Array.from({ length: curb.geometry.vertexCount }, (_, k) => curb.geometry.positions[k * 3 + 1]));
    assert.ok(Math.abs(topY - 0.2) < 1e-6);
    // Lanes and shoulders: every triangle's (b - a) x (c - a) points up; tangents have w = +1 handedness consistent.
    for (const mesh of [lanes, shoulder]) {
        const { positions: p, indices } = mesh.geometry;
        for (let t = 0; t < indices.length; t += 3) {
            const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
            const ny = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
            assert.ok(ny > 0, "counter-clockwise from above");
        }
    }
    // Curb faces point away from their strip's solid: outer faces outward, inner faces at the road.
    const n = curb.geometry.normals, pos = curb.geometry.positions;
    for (let k = 0; k < curb.geometry.vertexCount; k++) {
        if (Math.abs(n[k * 3 + 1]) > 0.5) continue;
        const x = pos[k * 3], nx = n[k * 3];
        const outer = Math.abs(Math.abs(x) - 5.4) < 1e-5;
        assert.equal(Math.sign(nx), outer ? Math.sign(x) : -Math.sign(x), `curb face at x ${x}`);
    }
    // Materials: one per slot, GGX.
    for (const slot of ROAD_MATERIAL_SLOTS) {
        assert.ok(road.materials[slot] instanceof StandardMaterial);
        assert.equal(road.materials[slot].brdf, "ggx");
    }
    assert.notEqual(road.materials.lanes, road.materials.curb);
    // No curb: no curb meshes.
    assert.ok(new RoadMesh({ path, profile: { curb: { width: 0 } } }).chunks.every(chunk => chunk.meshes.curb === null));
});

test("SC2-03: deterministic; a closed path's loop closes with gap 0", () => {
    const a = new RoadMesh({ path: new Path3D(KM) }), b = new RoadMesh({ path: new Path3D(KM) });
    assert.deepEqual(a.meshes.map(mesh => sha(mesh.geometry.positions)), b.meshes.map(mesh => sha(mesh.geometry.positions)));
    assert.equal(sha(a.collider.positions), sha(b.collider.positions));
    const loop = new RoadMesh({ path: new Path3D({ frame: "up", closed: true, width: 8, points: [[0, 0, 0], [60, 2, 0], [60, 4, 60], [0, 2, 60]] }), chunkLength: 30 });
    const first = loop.chunks[0], last = loop.chunks.at(-1);
    const strip = geometry => geometry.positions;
    const columns = loop.profile.lanes + 1;
    const head = Array.from(strip(first.meshes.lanes.geometry).subarray(0, columns * 3));
    const geometry = last.meshes.lanes.geometry;
    const tail = Array.from(strip(geometry).subarray((geometry.vertexCount - columns) * 3));
    assert.deepEqual(tail, head, "the last ring of the loop is the first, bit for bit");
});

test("SC2-03: chunks are culled on their own", () => {
    const road = new RoadMesh({ path: new Path3D(KM) });
    const gl = RecordingGL();
    const renderer = new WebGL3DRenderer({ width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl }, { assets: null });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35] }));
    for (const mesh of road.meshes) scene.Add(mesh);
    // Looking down the start of the road: only the first chunks are in view.
    renderer.Render(scene, new PerspectiveCamera({ position: [-20, 10, 10], target: [60, 0, -10], far: 120, aspect: 16 / 9 }));
    const { visible, culled } = renderer.stats;
    assert.ok(visible > 0 && visible < road.meshes.length / 4, `${visible} of ${road.meshes.length} drawn, ${culled} culled`);
});

test("SC2-03: conform drapes the road on a terrain (curbs on top); null lifts it back onto the path", () => {
    const side = 129, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = 0.5 + 0.2 * Math.sin(i / 9) * Math.cos(j / 13);
    const terrain = new Terrain3D({ heights: { width: side, height: side, data }, size: [128, 128], heightScale: 10, chunkSize: 32, transform: new Transform3D({ position: [0, -2, 0] }) });
    const path = new Path3D({ frame: "up", width: 7, points: [[-50, 0, -40], [0, 0, 0], [50, 0, 30]], transform: new Transform3D({ position: [0, 1, 0] }) });
    const road = new RoadMesh({ path, profile: { curb: { width: 0.3, height: 0.15 } } });
    const before = road.meshes.map(mesh => sha(mesh.geometry.positions));
    road.Conform(terrain);
    let worst = 0;
    for (const chunk of road.chunks) {
        for (const slot of ["lanes", "shoulder"]) {
            const { positions: p, normals: n } = chunk.meshes[slot].geometry;
            for (let k = 0; k < p.length; k += 3) {
                worst = Math.max(worst, Math.abs(p[k + 1] + 1 - (terrain.HeightAt(p[k], p[k + 2]) + road.conformOffset)));
                const g = terrain.NormalAt(p[k], p[k + 2]);
                assert.ok(Math.abs(n[k] - g[0]) + Math.abs(n[k + 1] - g[1]) + Math.abs(n[k + 2] - g[2]) < 1e-5);
            }
        }
    }
    assert.ok(worst < 1e-4, `conform error ${worst}`);
    assert.deepEqual(Object.keys(road.collider), ["positions", "indices"]);
    road.Conform(null);
    assert.deepEqual(road.meshes.map(mesh => sha(mesh.geometry.positions)), before);
});

test("SC2-03: the collider data is the road's triangle soup in the node's space", () => {
    const road = new RoadMesh({ path: new Path3D(KM), chunkLength: 200 });
    assert.equal(road.collider.indices.length / 3, road.triangleCount);
    assert.equal(road.collider.positions.length, road.meshes.reduce((sum, mesh) => sum + mesh.geometry.positions.length, 0));
    assert.ok(road.collider.indices.every(index => index < road.collider.positions.length / 3));
    assert.equal(new RoadMesh({ path: new Path3D(KM), collider: false }).collider, null);
    // Every road mesh is under the node transform (what a Collider { shape: "mesh" } on the node reads).
    for (const mesh of road.meshes) assert.equal(mesh.transform, road.transform);
});

test("SC2-03: SceneDocument + SceneManifest3D: a Path3D node with RoadMesh builds the road (GGX materials, conformed, flattened terrain under it)", () => {
    const scene = {
        format: "gameforgejs.scene", version: 1, id: "circuit", dimension: "3d", name: "Circuit",
        nodes: [
            { id: "road", type: "Path3D", components: {
                Path: { frame: "up", width: 8, points: [[-25, 2, -20], [0, 3, 0], [25, 2, 20]] },
                RoadMesh: { profile: { lanes: 2, shoulder: 0.5 }, materials: { lanes: { roughness: 0.6 } }, chunkLength: 20, conform: "ground" },
            } },
            { id: "ground", type: "Terrain3D", components: { Terrain: { size: [64, 64], resolution: 65, chunkSize: 16, heightScale: 10,
                modifiers: [{ type: "flattenPath", path: "road", falloff: 3, offset: -0.05 }] } } },
        ],
    };
    const manifest = new SceneDocument(scene).ToManifest3D();
    assert.deepEqual(Object.keys(manifest.objects[0].components), ["Path", "RoadMesh"]);
    const content = SceneManifest3D.Create(manifest, { assets: new AssetManager({ shared: false }) });
    const node = content.nodes.get("road"), terrain = content.nodes.get("ground").terrain;
    assert.ok(node.road instanceof RoadMesh);
    assert.equal(node.meshes.length, node.road.meshes.length);
    for (const mesh of node.meshes) assert.ok(content.scene.objects.includes(mesh));
    assert.equal(node.road.materials.lanes.brdf, "ggx");
    assert.equal(node.road.materials.lanes.roughness, 0.6);
    assert.equal(node.road.ground, terrain);
    // The road sits conformOffset above the flattened terrain, which is 5 cm under the path.
    const p = node.path.SampleAt(0.5);
    const top = castDown(node.road.collider, p[0], p[2]);
    assert.ok(Math.abs(top - (terrain.HeightAt(p[0], p[2]) + 0.02)) < 1e-3);
    assert.ok(Math.abs(terrain.HeightAt(p[0], p[2]) - (p[1] - 0.05)) < 0.02);
});
