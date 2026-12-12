import { Mesh, PerspectiveCamera, PrimitiveMesh, Scene3D, Transform3D, UnlitMaterial } from "../../src/3d/index.js";

export const scene = new Scene3D({ backgroundColor: [0.07, 0.12, 0.19, 1] });
scene.Add(new PerspectiveCamera({ position: [7, 5, 10], target: [0, 1.25, 0], fov: 40 }));
const cube = PrimitiveMesh.Cube();
const bevel = PrimitiveMesh.BeveledCube();

function block(name, position, scale, color, geometry = cube) {
    return scene.Add(new Mesh({
        name, geometry, material: new UnlitMaterial({ color }),
        transform: new Transform3D({ position, scale }), castShadow: false, receiveShadow: false,
    }));
}

block("Foundation", [0, -0.32, 0], [7, 0.3, 4.6], [0.19, 0.29, 0.43, 1]);
for (let x = -3; x <= 3; x++) {
    for (let z = -2; z <= 2; z++) {
        const shade = (x + z) % 2 ? 0.29 : 0.37;
        block("Floor tile", [x, -0.12, z], [0.97, 0.12, 0.97], [shade * 0.72, shade, shade * 1.24, 1]);
    }
}

const shapes = [
    block("Amber monument", [-1.9, 0.9, 0], [1, 1.65, 1], [1, 0.6, 0.18, 1], bevel),
    block("Turquoise monument", [0, 1.2, 0], [1.1, 2.2, 1.1], [0.2, 0.86, 0.71, 1], bevel),
    block("Lilac monument", [1.9, 0.7, 0], [1, 1.25, 1], [0.7, 0.58, 0.97, 1], bevel),
];
for (const x of [-2.8, 2.8]) {
    block("Pillar", [x, 0.65, -1.7], [0.3, 1.4, 0.3], [0.54, 0.69, 0.83, 1]);
    block("Pillar cap", [x, 1.4, -1.7], [0.48, 0.15, 0.48], [0.85, 0.9, 0.95, 1]);
}

export function pose(time) {
    shapes.forEach(({ transform }, i) => transform.SetRotation(0, time * 0.55 + i * 0.45, 0));
}
