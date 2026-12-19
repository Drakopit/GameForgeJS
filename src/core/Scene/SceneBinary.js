import { SceneDocument } from "./SceneDocument.js";
import { SceneContainer, Block } from "./SceneContainer.js";
import { Encoding, Compression } from "./SceneCodec.js";
import { Area, Plan, SpatialIndex } from "./SceneSpatial.js";
import { SceneQuery } from "./SceneQuery.js";
import { SceneColumns } from "./SceneColumns.js";
import { SceneRecords } from "./SceneRecords.js";
import { SceneStream } from "./SceneStream.js";

/** GFSC v1/v2/v3 reader. Open reads the directory only. Close releases the supplied source. */
export class SceneBinary {
    #file;

    /** @private */
    constructor(file) { this.#file = file; }

    /** Container version read from the directory, without decoding payloads. */
    get version() { return this.#file.version; }

    /**
     * Read one chunk without expanding prefabs, dependencies or other regions.
     * An empty component list reads identity and optionally transforms only.
     * @param {number} [region] Zero is global for v3 and the whole file for v1/v2.
     * @param {{components?:string[], transforms?:boolean}} [options]
     */
    async ReadColumns(region = 0, { components, transforms = true } = {}) {
        if (!Number.isSafeInteger(region) || region < 0) throw new RangeError("Invalid chunk");
        if (components !== undefined && (!Array.isArray(components) || !components.every(name => typeof name === "string"))) {
            throw new TypeError("Expected component names");
        }
        const stats = { bytesRead: 0, blocksRead: 0, recordsDecoded: 0, blocks: [] };
        const index = this.version === 3 ? await SpatialIndex(this.#file, stats) : null;
        const entries = index ? index.groups[region] : region === 0 ? this.#file.entries : null;
        if (!entries) throw new RangeError("Unknown chunk " + region);
        const records = new SceneRecords(this.#file, entries, stats, index?.spatial.regions[region].indices);
        await records.Metadata();
        const nodes = new Map();
        await records.ScanNodes((i, node) => nodes.set(i, node));
        const project = select => SceneColumns.Project(nodes, i => records.Order(i), select);
        const entities = project(({ id, name, type, parent, layer, components }) =>
            ({ id, name, type, parent, layer, components: Object.keys(components ?? {}) }));
        if (transforms) await records.Load(null, nodes);
        const transform = project(node => node.transform);
        const selected = new Map();
        for (const name of components === undefined ? records.names : new Set(components)) {
            if (!records.names.includes(name)) continue;
            await records.Load(name, nodes);
            selected.set(name, project(node => Object.hasOwn(node.components ?? {}, name) ? node.components[name] : undefined));
        }
        return { entities, transform, components: selected, available: records.names, stats };
    }

    /**
     * @param {import("./SceneContainer.js").SceneSource} source Buffer, view, Blob or bounded byte source.
     * @param {{maxBytes?: number, maxDecodedBytes?: number, label?: string}} [options] Input limit, total expanded payload limit (defaults to maxBytes), diagnostic file name.
     * @returns {Promise<SceneBinary>}
     */
    static async Open(source, options = {}) {
        return new SceneBinary(await SceneContainer.Open(source, options));
    }

    /**
     * Query authored records without resolving prefabs or running scripts.
     * @param {{view?: string}} [options] Only "authored" is supported.
     */
    Query({ view = "authored" } = {}) {
        if (view !== "authored") throw new RangeError("Unsupported scene query view: " + view);
        return new SceneQuery(this.#file);
    }

    /** Reconstruct authored JSON without expanding prefabs or running scripts. @returns {Promise<Object>} */
    async ReadJSON() { return this.#read(null); }

    /** Validate the scene and return per-block storage costs without running game code. */
    async Inspect() {
        await this.ReadJSON();
        const name = (table, value) => Object.keys(table).find(key => table[key] === value);
        const blocks = this.#file.entries.map(entry => ({
            ...entry, kind: name(Block, entry.type), codec: name(Encoding, entry.encoding),
            compressionName: name(Compression, entry.compression),
        }));
        return { version: this.#file.version, blocks,
            stored: blocks.reduce((sum, block) => sum + block.stored, 0),
            decoded: blocks.reduce((sum, block) => sum + block.decoded, 0) };
    }

    /** Create an independent v3 stream. @param {import("./SceneStream.js").StreamOptions} [options] */
    async CreateStream(options = {}) {
        return new SceneStream(this.#file, await SpatialIndex(this.#file), options);
    }

    /**
     * Copy the v3 index without reading regional node or component payloads.
     * @returns {Promise<{axes: "xy"|"xz", size: number, regions: {cell: number[]|null, indices: number[]}[], boxes: (number[]|null)[], links: number[][]}>}
     */
    async ReadSpatialIndex() {
        const { root, spatial } = await SpatialIndex(this.#file);
        return { ...structuredClone(spatial), axes: root.dimension === "2d" ? "xy" : "xz" };
    }

    /**
     * Read an authored subscene with globals, ancestors and transitive declared dependencies.
     * @param {{min: number[], max: number[]}} bounds Inclusive XY (2D) or XZ (3D) pairs.
     * @returns {Promise<Object>}
     */
    async ReadArea(bounds) { return this.#read(Area(bounds)); }

    async #read(area) {
        try {
            const { root, parts } = await Plan(this.#file, area, true);
            const ordered = [];
            for (const records of parts) {
                const nodes = await records.ReadNodes();
                for (const [index, node] of nodes) ordered.push([records.Order(index), node]);
            }
            if (this.#file.version === 3) ordered.sort((a,b) => a[0] - b[0]);
            const settings = this.#file.version === 3 ? structuredClone(root) : root;
            const scene = { ...settings, nodes: ordered.map(pair => pair[1]) };
            SceneDocument.Validate(scene);
            return scene;
        } catch (error) {
            throw new Error(this.#file.label + ": " + error.message, { cause: error });
        }
    }

    /** @param {{prefabs?: Object}} [options] @returns {Promise<SceneDocument>} */
    async ReadDocument(options = {}) { return new SceneDocument(await this.ReadJSON(), options); }

    Close() { this.#file.Close(); }
}
