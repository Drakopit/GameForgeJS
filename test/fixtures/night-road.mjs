// SC2-09 fixture: a night road with street lamps (point lights over emissive heads) and a car with
// two headlights (spot lights). Engine-agnostic: pass the engine module (`src/3d/index.js` of any
// revision), so the same scene can be drawn by master and by the current tree.

/** The road runs along +x from `start` to `start + length`; lamps every `spacing` m, alternating sides. */
export const ROAD = Object.freeze({ start: 0, length: 160, width: 8, segment: 10, spacing: 10, lampHeight: 6, lane: -2 });

/**
 * @param {any} E - The engine's 3d module.
 * @param {{lamps?: number, headlights?: number, carX?: number, emissive?: number, spacing?: number}} [options]
 *   `lamps` street lamps, 0..2 `headlights`, the car's x, the lamp heads' emissive intensity, and
 *   the lamp spacing along the road (m; 10 by default, smaller for a dense street).
 */
export function NightRoad(E, { lamps = 16, headlights = 2, carX = 60, emissive = 6, spacing = ROAD.spacing } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.01, 0.012, 0.025, 1];
    scene.Add(new E.DirectionalLight({ direction: [-0.3, -1, 0.2], color: [0.55, 0.65, 1], intensity: 0.12, castShadow: true, shadowDistance: 40 }));
    scene.Add(new E.AmbientLight({ color: [0.5, 0.6, 1], intensity: 0.05 }));
    const meshes = [];
    const T = (position, scale = [1, 1, 1]) => new E.Transform3D({ position, scale });
    const add = (name, geometry, material, transform) => {
        const mesh = scene.Add(new E.Mesh({ name, geometry, material, transform }));
        meshes.push(mesh);
        return mesh;
    };
    const plane = E.PrimitiveMesh.Plane(ROAD.segment, ROAD.width, { subdivisions: 4 });
    const verge = E.PrimitiveMesh.Plane(ROAD.segment, 12, { subdivisions: 4 });
    const cube = E.PrimitiveMesh.Cube(1);
    const asphalt = new E.StandardMaterial({ albedoColor: [0.32, 0.32, 0.34, 1], roughness: 0.75 });
    const grass = new E.StandardMaterial({ albedoColor: [0.2, 0.3, 0.16, 1], roughness: 0.95 });
    const metal = new E.StandardMaterial({ albedoColor: [0.35, 0.36, 0.38, 1], roughness: 0.5, metallic: 0.6 });
    const glow = new E.StandardMaterial({ albedoColor: [1, 0.85, 0.6, 1], emissiveColor: [1, 0.78, 0.5], emissiveIntensity: emissive });
    const segments = Math.round(ROAD.length / ROAD.segment);
    for (let i = 0; i < segments; i++) {
        const x = ROAD.start + (i + 0.5) * ROAD.segment;
        add(`road${i}`, plane, asphalt, T([x, 0, 0]));
        add(`vergeL${i}`, verge, grass, T([x, -0.01, -(ROAD.width / 2 + 6)]));
        add(`vergeR${i}`, verge, grass, T([x, -0.01, ROAD.width / 2 + 6]));
    }
    const lampLights = [];
    for (let i = 0; i < lamps; i++) {
        const x = ROAD.start + (i + 0.5) * spacing, side = i % 2 ? 1 : -1, z = side * (ROAD.width / 2 + 1);
        add(`post${i}`, cube, metal, T([x, ROAD.lampHeight / 2, z], [0.18, ROAD.lampHeight, 0.18]));
        add(`head${i}`, cube, glow, T([x, ROAD.lampHeight, z - side * 0.6], [0.7, 0.18, 1.2]));
        lampLights.push(scene.Add(new E.PointLight({ position: [x, ROAD.lampHeight - 0.3, z - side * 0.8], color: [1, 0.78, 0.5], intensity: 2.2, range: 14 })));
    }
    const paint = new E.StandardMaterial({ albedoColor: [0.6, 0.08, 0.06, 1], roughness: 0.35, metallic: 0.3 });
    const car = add("car", cube, paint, T([carX, 0.75, ROAD.lane], [4.2, 1.1, 1.9]));
    const cabin = add("cabin", cube, paint, T([carX - 0.3, 1.6, ROAD.lane], [2.2, 0.7, 1.7]));
    const lens = new E.StandardMaterial({ albedoColor: [1, 1, 1, 1], emissiveColor: [1, 0.95, 0.85], emissiveIntensity: emissive });
    const lights = [], lenses = [];
    for (let i = 0; i < headlights; i++) {
        const dz = i ? 0.65 : -0.65;
        lenses.push(add(`lens${i}`, cube, lens, T([carX + 2.12, 0.8, ROAD.lane + dz], [0.06, 0.18, 0.35])));
        lights.push(scene.Add(new E.SpotLight({ position: [carX + 2.2, 0.8, ROAD.lane + dz], direction: [1, -0.12, 0], color: [1, 0.95, 0.85], intensity: 4, range: 32, innerAngle: 0.22, outerAngle: 0.42 })));
    }
    const camera = new E.PerspectiveCamera({ fov: 55, near: 0.1, far: 300, position: [carX - 10, 4.5, ROAD.lane + 6], target: [carX + 12, 0.5, ROAD.lane] });
    const world = { scene, camera, meshes, lamps: lampLights, car, cabin, lenses, headlights: lights, carX };
    return world;
}

/** Moves the car (body, cabin, lenses, headlights) to `x`; with `follow`, the chase camera too. */
export function MoveCar(world, x, follow = true) {
    const dx = x - world.carX;
    world.carX = x;
    for (const mesh of [world.car, world.cabin, ...world.lenses]) {
        const p = mesh.transform.position;
        mesh.transform.SetPosition(p[0] + dx, p[1], p[2]);
    }
    for (const light of world.headlights) light.position = [light.position[0] + dx, light.position[1], light.position[2]];
    if (follow) {
        world.camera.position = [x - 10, 4.5, ROAD.lane + 6];
        world.camera.target = [x + 12, 0.5, ROAD.lane];
    }
}
