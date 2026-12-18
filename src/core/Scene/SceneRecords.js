import { BinaryReader } from "../Binary/Binary.js";
import { Block } from "./SceneContainer.js";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function check(ok, message) {
    if (!ok) throw new Error(message);
}

/** Per-execution reader shared by full reads and projections after block decoding. */
export class SceneRecords {
    #file;
    #rows;
    #transforms;
    #columns = new Map();
    #loaded = new Set();
    #entries;
    #indices;
    #selected;
    #signal;

    constructor(file, entries, stats, indices = null, selected = null, signal = undefined) {
        this.#signal = signal;
        this.#file = file;
        this.#entries = entries;
        this.#indices = indices;
        this.#selected = selected;
        this.stats = stats;
        this.#rows = entries.find(e => e.type === Block.Nodes);
        this.#transforms = entries.find(e => e.type === Block.Transforms);
    }

    Order(index) { return this.#indices?.[index] ?? index; }

    async ReadNodes() {
        const nodes = new Map();
        await this.ScanNodes((index, node) => nodes.set(index, node));
        await this.Load(null, nodes);
        for (const name of this.names) await this.Load(name, nodes);
        return nodes;
    }

    async #scan(entry, accept, include = null) {
        const block = new BinaryReader(await this.#file.ReadBlock(entry, this.#signal));
        const stats = this.stats;
        stats.bytesRead += entry.stored;
        stats.blocksRead++;
        stats.blocks.push(entry.index);
        try {
            const sparse = entry.type === Block.Transforms || entry.type === Block.Component;
            let previous = -1;
            for (let row = 0; row < entry.records; row++) {
                const index = sparse ? block.ReadUInt32() : row;
                check(index > previous && (!sparse || index < this.#rows.records), "Invalid node index");
                previous = index;
                const length = block.ReadUInt32();
                if (include && !include(index)) {
                    block.Seek(block.offset + length);
                    continue;
                }
                accept(index, JSON.parse(block.ReadUTF8(length)));
                stats.recordsDecoded++;
            }
            check(block.remaining === 0, "Unexpected trailing bytes");
        } catch (error) {
            throw new Error(this.#file.label + " block " + entry.index + ": " + error.message, { cause: error });
        }
    }

    async Metadata() {
        const entries = this.#entries;
        const meta = entries.find(e => e.type === Block.Metadata);
        const columns = entries.filter(e => e.type === Block.Component);
        check(meta?.records === 1 && this.#rows && this.#transforms, "Missing required blocks");
        let root;
        await this.#scan(meta, (_, value) => {
            root = value.root;
            const names = value.columns;
            check(object(root) && !Object.hasOwn(root, "nodes") && Array.isArray(names) &&
                names.length === columns.length && names.every(n => typeof n === "string") &&
                new Set(names).size === names.length, "Invalid scene metadata");
            this.names = names;
            for (const entry of columns) {
                check(entry.column <= names.length && entry.records > 0, "Invalid component column");
                this.#columns.set(names[entry.column - 1], entry);
            }
        });
        return root;
    }

    /** Scan in authored order. Component keys are presence markers until their column is read. */
    async ScanNodes(visit) {
        const counts = new Uint32Array(this.names.length);
        await this.#scan(this.#rows, (index, node) => {
            check(object(node) && !Object.hasOwn(node, "transform"), "Invalid node record");
            if (Array.isArray(node.components)) {
                const ids = node.components;
                check(ids.every(id => Number.isInteger(id) && id > 0 && id <= this.names.length) &&
                    new Set(ids).size === ids.length, "Invalid component references");
                for (const id of ids) counts[id - 1]++;
                node.components = Object.fromEntries(ids.map(id => [this.names[id - 1], undefined]));
            } else {
                check(!object(node.components), "Invalid component map");
            }
            if (!this.#selected || this.#selected.has(this.Order(index))) visit(index, node);
        });
        for (const entry of this.#columns.values()) {
            check(counts[entry.column - 1] === entry.records, "Invalid component count in block " + entry.index);
        }
    }

    /** null denotes transforms. Candidate sets may only shrink during one execution. */
    async Load(name, nodes) {
        const entry = name === null ? this.#transforms : this.#columns.get(name);
        if (!entry || this.#loaded.has(entry)) return;
        this.#loaded.add(entry);
        await this.#scan(entry, (index, value) => {
            const node = nodes.get(index);
            if (name === null) node.transform = value;
            else {
                check(object(node.components) && Object.hasOwn(node.components, name), "Invalid component owner");
                node.components[name] = value;
            }
        }, index => nodes.has(index));
        if (name !== null && nodes.size < this.#rows.records) {
            for (const node of nodes.values()) {
                if (object(node.components) && Object.hasOwn(node.components, name)) {
                    check(node.components[name] !== undefined, "Missing component value in block " + entry.index);
                }
            }
        }
    }
}
