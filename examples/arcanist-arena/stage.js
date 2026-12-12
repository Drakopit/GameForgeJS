import {
    DirectionalLight, Geometry3D, Mesh, Model3D, ModelLoader, ModelMeshFactory,
    PerspectiveCamera, PrimitiveMesh, Scene3D, SkeletalAnimator,
} from "../../src/3d/index.js";
import { Mat4 } from "../../src/core/Math/Mat4.js";
import { bindFace, smooth } from "./face.js";
import { lightDirection, material, shadowBias, shadowSize, shadowStrength } from "./material.js";

export const duration = 12;
export const skyColor = [0.105, 0.145, 0.225, 1];

const palette = {
    PAL_SKIN: [0.52, 0.245, 0.152],
    PAL_EYES: [0.20, 0.077, 0.041],
    PAL_HAIR: [0.084, 0.054, 0.097],
    PAL_CLOTH_01: [0.30, 0.115, 0.235],
};

function modelFrom(parts) {
    const meshes = parts.map(part => {
        const tint = palette[part.material?.name] ?? part.material?.baseColorFactor ?? [1, 1, 1];
        const skin = part.material?.name === "PAL_SKIN";
        const gem = part.material?.name?.endsWith("GEM");
        const gold = part.material?.name?.includes("TRIM") || part.material?.name?.includes("METAL");
        const surface = material(tint.slice(0, 3), [skin ? 0.63 : 0.48, gold ? 0.43 : 0, gem ? 0.70 : 0, 0],
            part.material?.baseColorTexture?.source?.image);
        const mesh = Mesh.FromGeometry(new Geometry3D(part), surface);
        ModelMeshFactory.ApplyNodeTransform(mesh, part.node);
        mesh.modelPart = part;
        return mesh;
    });
    const model = new Model3D(meshes);
    model.sourceAsset = parts;
    return model;
}

function crystal() {
    const points = [[0, 1, 0], [0, -0.8, 0], [0.68, 0, 0], [0, 0, 0.68], [-0.68, 0, 0], [0, 0, -0.68]];
    const positions = [], normals = [];
    for (let i = 0; i < 4; i++) {
        const a = points[2 + i], b = points[2 + (i + 1) % 4];
        for (const triangle of [[points[0], b, a], [points[1], a, b]]) {
            const [v, w, x] = triangle;
            const u = w.map((n, k) => n - v[k]), t = x.map((n, k) => n - v[k]);
            const n = [u[1]*t[2]-u[2]*t[1], u[2]*t[0]-u[0]*t[2], u[0]*t[1]-u[1]*t[0]];
            const length = Math.hypot(...n);
            positions.push(...v, ...w, ...x);
            for (let j = 0; j < 3; j++) normals.push(...n.map(c => c / length));
        }
    }
    return new Geometry3D({ positions, normals });
}

function dress(scene) {
    const cube = PrimitiveMesh.BeveledCube(0.085);
    const floor = PrimitiveMesh.Plane(26, 26);
    const gem = crystal();
    const basalt = material([0.043, 0.064, 0.108], [0.88, 0.03, 0, 0.77]);
    const edge = material([0.075, 0.102, 0.16], [0.7, 0.2, 0, 0.55]);
    const gold = material([0.29, 0.124, 0.031], [0.42, 0.54, 0.04, 0.22]);
    const pale = material([0.075, 0.26, 0.33], [0.48, 0.1, 0.55, 0.32]);
    const blue = material([0.037, 0.28, 0.71], [0.35, 0.12, 2.2, 0]);
    const purple = material([0.31, 0.067, 0.96], [0.39, 0.08, 1.85, 0]);
    const ember = material([0.8, 0.24, 0.043], [0.48, 0, 1.9, 0]);
    const cliff = material([0.028, 0.036, 0.073], [0.88, 0.03, 0, 0.4]);
    const moon = material([0.24, 0.37, 0.76], [0.65, 0, 1.85, 0.16]);
    function mesh(geometry, surface, x, y, z, scale = [1, 1, 1], yaw = 0, castShadow = true) {
        const m = Mesh.FromGeometry(geometry, surface);
        m.transform.SetPosition(x, y, z).SetScale(...scale).SetRotation(0, yaw, 0);
        m.castShadow = castShadow;
        scene.Add(m);
        return m;
    }
    mesh(floor, basalt, 0, -0.085, 0, [1, 1, 1], 0, false);
    mesh(PrimitiveMesh.Ring(0, 3.45), edge, 0, -0.067, 0, [1, 1, 1], 0, false);
    for (const [r, w, surface] of [[1.14,.018,pale],[2.05,.030,gold],[2.22,.012,pale],[3.27,.046,pale],[4.8,.025,gold],[6.4,.048,edge]]) {
        mesh(PrimitiveMesh.Ring(r, r + w), surface, 0, -0.055, 0, [1, 1, 1], 0, false);
    }
    for (let i = 0; i < 20; i++) {
        const angle = i * Math.PI * 2 / 20;
        const x = 2.72 * Math.cos(angle), z = 2.72 * Math.sin(angle);
        mesh(cube, i % 5 === 0 ? gold : pale, x, -0.053, z, [0.115, 0.018, 0.49], -angle, false);
    }
    // The front wedge stays open for the dolly. The rear colonnade carries the silhouette.
    for (let i = 0; i < 9; i++) {
        const a = Math.PI + (i + 0.25) * Math.PI / 8.5;
        const x = Math.cos(a) * 6.7, z = Math.sin(a) * 6.7;
        const height = 2.75 + 0.45 * (i % 3);
        mesh(cube, edge, x, 0.12, z, [1.08, 0.26, 1.08], a);
        mesh(cube, basalt, x, height / 2, z, [0.78, height, 0.78], a + 0.15);
        mesh(cube, gold, x, height - 0.2, z, [0.89, 0.1, 0.89], a + 0.15);
        mesh(cube, edge, x, height + 0.02, z, [1.07, 0.22, 1.07], a + 0.15);
        mesh(gem, i % 2 ? blue : purple, x, height + 0.4, z, [0.29, 0.41, 0.29], a, false);
    }
    for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
            mesh(cube, basalt, side * (2.05 + i * 0.4), 0.16 - i * 0.035, -1.3 - i * 0.35,
                [0.85, 0.35 - i * 0.07, 0.75], -side * 0.44);
        }
        mesh(gem, blue, side * 3.15, 0.95, 0.19, [0.30, 0.61, 0.30], 0.4, false);
    }
    // Broken obelisk gate behind the close-up and a thin horizontal architectural screen.
    for (const side of [-1, 1]) {
        mesh(cube, basalt, side * 1.33, 1.85, -4.75, [0.63, 3.78, 0.72], side * 0.15);
        const arch = mesh(cube, edge, side * 0.75, 3.79, -4.75, [1.55, 0.53, 0.75]);
        arch.transform.SetRotation(0, 0, side * -0.35);
        mesh(gem, purple, side * 1.33, 1.75, -4.32, [0.10, 0.85, 0.10], 0, false);
    }
    mesh(cube, basalt, 0, 0.30, -8.3, [18, 0.66, 0.66]);
    mesh(gem, purple, 0, 4.18, -4.75, [0.28, 0.44, 0.28], 0.1, false);
    for (let i = 0; i < 11; i++) {
        const x = (i - 5) * 3.45;
        const height = 1.9 + (i * 11 % 7) * 0.57;
        const peak = mesh(gem, cliff, x, -0.75, -17.9 - (i % 3) * 1.4,
            [3.8, height, 2.7], i * 0.43, false);
        peak.transform.SetRotation(i % 2 ? -0.18 : 0.24, i * 0.43, 0.19);
    }
    mesh(PrimitiveMesh.Sphere(1, { widthSegments: 24, heightSegments: 16 }), moon,
        -7.9, 7.4, -22, [1.7, 1.7, 1.7], 0, false);

    const motes = Array.from({ length: 21 }, (_, i) => {
        const edge = mesh(gem, i % 4 === 0 ? ember : blue, 0, 0, 0, [0.013, 0.023, 0.013], 0, false);
        return { edge, orbit: 0.7 + (i * 0.37) % 2.65, phase: i * 2.399963, lift: (i * .417) % 1 };
    });
    return time => {
        for (const { edge: m, orbit, phase, lift } of motes) {
            const a = phase + time * (0.37 + lift * 0.24);
            const y = 0.11 + lift * 1.55 + 0.10 * Math.sin(time * 1.6 + phase);
            const pulse = 0.75 + 0.25 * Math.sin(time * 2 + phase);
            m.transform.SetPosition(Math.cos(a)*orbit, y, Math.sin(a)*orbit).SetScale(0.019*pulse, 0.027*pulse, 0.019*pulse);
        }
    };
}

const shots = [
    { at: 0, eye: [5.4, 3.9, 8.6], aim: [0, 0.98, -0.4], fov: 42 },
    { at: 3.15, eye: [1.15, 1.86, 3.55], aim: [0, 1.20, 0.04], fov: 37 },
    { at: 4.90, eye: [0.13, 1.68, 1.78], aim: [-0.03, 1.69, 0.17], fov: 40 },
    { at: 7.65, eye: [-0.23, 1.67, 1.81], aim: [-0.036, 1.68, 0.17], fov: 42 },
    { at: 9.48, eye: [-2.12, 2.05, 4.64], aim: [0, 1.11, 0], fov: 44 },
    { at: 12, eye: [5.4, 3.9, 8.6], aim: [0, 0.98, -0.4], fov: 42 },
];

function stageCamera(camera, time) {
    const end = shots.findIndex(shot => shot.at > time);
    const a = shots[end - 1], b = shots[end];
    const mix = smooth(a.at, b.at, time);
    camera.position = a.eye.map((value, i) => value + (b.eye[i] - value) * mix);
    camera.target = a.aim.map((value, i) => value + (b.aim[i] - value) * mix);
    camera.fov = a.fov + (b.fov - a.fov) * mix;
}

export async function createStage() {
    const files = ["ht_arcanist_f", "ht_arcanist_f_staff", "Rig_Medium_General", "Rig_Medium_CombatRanged"];
    let loaded;
    try {
        loaded = await Promise.all(files.map(name => ModelLoader.Load(`./assets/${name}.glb`)));
    } catch (error) {
        throw new Error(`Carregamento dos assets do Highland falhou. Rode fetch-assets.mjs com o checkout autorizado. ${error.message}`);
    }
    const [body, prop, general, ranged] = loaded;
    const scene = new Scene3D({ backgroundColor: skyColor });
    const camera = new PerspectiveCamera({ near: 0.055, far: 70 });
    scene.Add(camera);
    const light = new DirectionalLight({
        direction: lightDirection, shadowDistance: 9, castShadow: true,
        shadowMapSize: shadowSize, shadowBias, shadowStrength,
    });
    scene.Add(light);
    const animateMotes = dress(scene);
    const actor = modelFrom(body).AddTo(scene);
    const staff = modelFrom(prop).AddTo(scene);
    const animator = new SkeletalAnimator(actor, { skinning: "cpu" });
    animator.AddClip("idle", general, "Idle_A");
    animator.AddClip("cast", ranged, "Ranged_Magic_Spellcasting");
    const hand = animator.pose.nodes.find(node => node.name === "handslot.r").index;
    const mount = Mat4.create();
    Mat4.rotateZ(mount, mount, -0.09);
    const face = bindFace(animator.deformers);
    const state = { blink: 0, brow: 0, smile: 0 };
    // `view` ({ eye, aim, fov }) replaces the timeline camera, e.g. the fixture's wide arena shot.
    function pose(seconds, expression = true, view = null) {
        const time = ((seconds % duration) + duration) % duration;
        stageCamera(camera, time);
        if (view) {
            camera.position = [...view.eye];
            camera.target = [...view.aim];
            camera.fov = view.fov;
        }
        const beat = center => 1 - smooth(0, 0.16, Math.abs(time - center));
        state.blink = expression ? Math.max(beat(2.3), beat(5.47), beat(7.22), beat(10.12)) : 0;
        state.brow = expression ? smooth(4.1, 5.9, time) * (1 - smooth(6.7, 7.75, time)) : 0;
        state.smile = expression ? smooth(5.7, 6.55, time) * (1 - smooth(7.65, 8.25, time)) : 0;
        face.apply(state);
        const casting = time >= 8.45 && time < 10.25;
        animator.Play(casting ? "cast" : "idle");
        animator.Seek(casting ? time - 8.45 : time);
        staff.transform.matrix = Mat4.multiply(staff.transform.matrix ?? Mat4.create(), animator.pose.world[hand], mount);
        animateMotes(time);
        return state;
    }
    pose(0);
    return { scene, camera, light, faceCount: face.count, pose };
}
