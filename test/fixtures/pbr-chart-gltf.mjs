// Generates the M3 material-chart glTF: one shared mesh geometry (POSITION, NORMAL, TEXCOORD_0,
// indices) and one glTF metallic-roughness material per chart cell, with known factors, each on
// its own node at the cell's translation. No textures: the factors alone define the chart.
// Pure JS (no Node imports): scripts/brdf-chart-check.mjs loads it in the browser too.
//
//   cells: [{ translation: [x, y, z], baseColorFactor, metallicFactor, roughnessFactor,
//             emissiveFactor?, name? }]

const FLOAT = 5126, USHORT = 5123, UINT = 5125;

export function BuildPbrChartGltf(geometry, cells) {
    const chunks = [], bufferViews = [], accessors = [];
    let byteLength = 0;
    const accessor = (typed, componentType, type, count, extra = {}) => {
        const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
        chunks.push({ offset: byteLength, bytes });
        bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength });
        byteLength += Math.ceil(bytes.byteLength / 4) * 4;
        accessors.push({ bufferView: bufferViews.length - 1, componentType, type, count, ...extra });
        return accessors.length - 1;
    };
    const positions = Float32Array.from(geometry.positions);
    const count = positions.length / 3;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) { min[i % 3] = Math.min(min[i % 3], positions[i]); max[i % 3] = Math.max(max[i % 3], positions[i]); }
    const POSITION = accessor(positions, FLOAT, "VEC3", count, { min, max });
    const NORMAL = accessor(Float32Array.from(geometry.normals), FLOAT, "VEC3", count);
    const TEXCOORD_0 = accessor(Float32Array.from(geometry.uvs), FLOAT, "VEC2", count);
    const wide = count > 65535;
    const indices = accessor(wide ? Uint32Array.from(geometry.indices) : Uint16Array.from(geometry.indices), wide ? UINT : USHORT, "SCALAR", geometry.indices.length);

    const materials = cells.map((cell, index) => ({
        name: cell.name ?? `cell_${index}`,
        pbrMetallicRoughness: {
            baseColorFactor: cell.baseColorFactor,
            metallicFactor: cell.metallicFactor,
            roughnessFactor: cell.roughnessFactor,
        },
        ...(cell.emissiveFactor ? { emissiveFactor: cell.emissiveFactor } : {}),
    }));
    const meshes = cells.map((cell, index) => ({
        name: `sphere_${index}`,
        primitives: [{ attributes: { POSITION, NORMAL, TEXCOORD_0 }, indices, material: index }],
    }));
    const nodes = cells.map((cell, index) => ({ name: `node_${index}`, mesh: index, translation: cell.translation }));

    const buffer = new Uint8Array(byteLength);
    for (const chunk of chunks) buffer.set(chunk.bytes, chunk.offset);
    const gltf = {
        asset: { version: "2.0", generator: "GameForgeJS M3 chart fixture" },
        scene: 0,
        scenes: [{ nodes: nodes.map((_, index) => index) }],
        nodes, meshes, materials, accessors, bufferViews,
        buffers: [{ byteLength }],
    };
    return { gltf, buffer: buffer.buffer };
}
