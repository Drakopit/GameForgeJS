import { BinaryReader } from "../Binary/Binary.js";
import { Block } from "./SceneContainer.js";
import { SceneRecords } from "./SceneRecords.js";

const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const validIndex = (i, n) => Number.isInteger(i) && i >= 0 && i < n;

export function Area(bounds) {
    const { min, max } = bounds ?? {};
    if (!validPoint(min) || !validPoint(max) || min.some((v,i) => v > max[i])) {
        throw new RangeError("Expected ordered finite min/max pairs in XY or XZ");
    }
    return [...min, ...max];
}

function check(ok, reason) {
    if (!ok) throw new RangeError("Invalid spatial index: " + reason);
}

function cells(box, size, limit, visit) {
    const [x, y, endX, endY] = box.map(v => Math.floor(v / size));
    if (![x,y,endX,endY].every(Number.isSafeInteger) || (endX-x+1) * (endY-y+1) > limit) return false;
    for (let i = x; i <= endX; i++) for (let j = y; j <= endY; j++) visit(i + "," + j);
    return true;
}

// Bounds encode cell coverage as intervals. Build the lookup once per open file.
// Oversized objects stay in a separate list instead of expanding unbounded cell ranges.
function indexScene(value, entries) {
    const { root, spatial } = value ?? {};
    const { regions, boxes, links, size } = spatial ?? {};
    check(["2d","3d"].includes(root?.dimension) && !Object.hasOwn(root, "nodes"), "root");
    check(Number.isFinite(size) && size > 0 && Array.isArray(boxes) && Array.isArray(links) &&
        Array.isArray(regions) && regions.length && regions.length <= entries.length, "layout");
    const groups = regions.map(() => []);
    for (const entry of entries) {
        check(entry.region < groups.length, "unknown region");
        if (entry.type !== Block.Spatial) groups[entry.region].push(entry);
    }
    const owners = new Map(), occupied = new Set(), grid = new Map(), wide = [];
    for (const [id, region] of regions.entries()) {
        const { cell, indices } = region ?? {};
        check(id === 0 ? cell === null : validPoint(cell) && cell.every(Number.isSafeInteger) &&
            !occupied.has(cell.join(",")), "cell");
        if (cell) occupied.add(cell.join(","));
        const group = groups[id];
        check(Array.isArray(indices) && (!id || indices.length > 0) &&
            group.find(e => e.type === Block.Nodes)?.records === indices.length &&
            group.some(e => e.type === Block.Transforms) &&
            group.find(e => e.type === Block.Metadata)?.records === 1, "region blocks");
        let previous = -1;
        for (const index of indices) {
            check(validIndex(index, boxes.length) && index > previous && !owners.has(index), "duplicate or invalid owner");
            previous = index;
            owners.set(index, id);
            const box = boxes[index];
            if (!id) { check(box === null, "global bounds"); continue; }
            check(Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
                box[0] <= box[2] && box[1] <= box[3], "bounds");
            if (!cells(box, size, 16, key => {
                if (!grid.has(key)) grid.set(key, []);
                grid.get(key).push(index);
            })) wide.push(index);
        }
    }
    check(owners.size === boxes.length, "missing owner");
    const dependencies = new Map();
    for (const edge of links) {
        check(Array.isArray(edge) && edge.length >= 2 && edge.every(i => owners.has(i)) &&
            !dependencies.has(edge[0]), "dependency");
        dependencies.set(edge[0], edge.slice(1));
    }
    return { root, spatial, groups, grid, wide, dependencies, owners };
}

export function SelectArea(index, area, closure) {
    const { spatial, grid, wide, dependencies, owners } = index;
    const result = new Set();
    function intersect(i) {
        const b = spatial.boxes[i];
        if (b && b[0] <= area[2] && b[1] <= area[3] && b[2] >= area[0] && b[3] >= area[1]) result.add(i);
    }
    if (cells(area, spatial.size, grid.size + 1, key => {
        for (const i of grid.get(key) ?? []) intersect(i);
    })) wide.forEach(intersect);
    else spatial.boxes.forEach((_, i) => intersect(i));
    if (closure) {
        for (const i of spatial.regions[0].indices) result.add(i);
        // Set iteration visits newly appended targets and terminates even with cyclic links.
        for (const i of result) for (const target of dependencies.get(i) ?? []) result.add(target);
    }
    const regions = new Set();
    for (const i of result) regions.add(owners.get(i));
    return { result, regions };
}

/** Open a query plan with per-execution decoders, reusing only the immutable spatial index. */
export async function Plan(file, area = null, closure = false) {
    const stats = { bytesRead: 0, blocksRead: 0, recordsDecoded: 0, blocks: [] };
    if (file.version !== 3) {
        if (area) throw new Error("Spatial reads require GFSC v3 (--cell-size)");
        const records = new SceneRecords(file, file.entries, stats);
        return { root: await records.Metadata(), parts: [records], stats };
    }
    const index = await SpatialIndex(file, stats);
    const selected = area ? SelectArea(index, area, closure) : null;
    const parts = [];
    for (const region of selected?.regions ?? index.groups.keys()) {
        const records = new SceneRecords(file, index.groups[region], stats,
            index.spatial.regions[region].indices, selected?.result);
        await records.Metadata();
        parts.push(records);
    }
    return { root: index.root, parts, stats };
}

export async function SpatialIndex(file, stats = null) {
    file.AssertOpen();
    if (file.version !== 3) throw new Error("Spatial reads require GFSC v3 (--cell-size)");
    if (!file.spatial) {
        const entry = file.entries.find(e => e.type === Block.Spatial);
        file.spatial = file.ReadBlock(entry).then(bytes => {
            const reader = new BinaryReader(bytes);
            const value = JSON.parse(reader.ReadUTF8(reader.ReadUInt32()));
            check(!reader.remaining, "trailing bytes");
            return indexScene(value, file.entries);
        }).catch(error => {
            file.spatial = null;
            throw new Error(file.label + " spatial block " + entry.index + ": " + error.message, { cause: error });
        });
        if (stats) {
            stats.bytesRead += entry.stored;
            stats.blocksRead++;
            stats.blocks.push(entry.index);
            stats.recordsDecoded++;
        }
    }
    const index = await file.spatial;
    file.AssertOpen();
    return index;
}
