import { Area, Plan } from "./SceneSpatial.js";

const fields = new Set(["id", "name", "type", "layer", "parent", "prefab", "instance", "scripts", "size"]);
const operators = new Set(["==", "!=", "<", "<=", ">", ">="]);

// undefined = node record, null = transform block, string = named component.
// Escaped dots and backslashes let projects address literal keys without eval.
function parse(path) {
    if (typeof path !== "string" || !path) throw new TypeError("Expected a non-empty query path");
    const keys = [""];
    for (let i = 0; i < path.length; i++) {
        if (path[i] === ".") keys.push("");
        else {
            if (path[i] === "\\") {
                i++;
                if (path[i] !== "." && path[i] !== "\\") throw new TypeError("Invalid escape in " + path);
            }
            keys[keys.length - 1] += path[i];
        }
    }
    if (keys.some(key => !key)) throw new TypeError("Invalid query path: " + path);
    if (keys[0] === "node") {
        keys.shift();
        if (!keys.length || keys[0] === "components") throw new TypeError("Use components.<name> for components");
    } else if (keys[0] === "components") {
        if (keys.length < 2) throw new TypeError("Expected components.<name>");
        return { path, keys, column: keys[1] };
    } else if (!fields.has(keys[0]) && keys[0] !== "transform") {
        keys.unshift("components");
        return { path, keys, column: keys[1] };
    }
    return { path, keys, column: keys[0] === "transform" ? null : undefined };
}

function read(node, keys) {
    let value = node;
    for (const key of keys) {
        if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
        value = value[key];
    }
    return value;
}

function matches(node, { keys, operator, value }) {
    const actual = read(node, keys);
    if (actual === undefined) return false;
    if (operator === "==") return actual === value;
    if (operator === "!=") return actual !== value;
    if (typeof actual !== typeof value) return false;
    switch (operator) {
        case "<": return actual < value;
        case "<=": return actual <= value;
        case ">": return actual > value;
        case ">=": return actual >= value;
    }
}

function has(node, name) {
    return node.components != null && typeof node.components === "object" && Object.hasOwn(node.components, name);
}

/**
 * Immutable query over authored GFSC records. Create with SceneBinary.Query().
 * Results have the exact Select paths as keys. Missing properties are omitted.
 */
export class SceneQuery {
    #file;
    #filters;
    #required;
    #selection;
    #area;

    /** @internal */
    constructor(file, filters = [], required = [], selection = [], area = null) {
        this.#file = file;
        this.#filters = filters;
        this.#required = required;
        this.#selection = selection;
        this.#area = area;
    }

    /**
     * Add a conjunctive predicate. Missing fields never match. No type coercion.
     * @param {string} path
     * @param {"=="|"!="|"<"|"<="|">"|">="} operator
     * @param {string|number|boolean|null} value
     */
    Where(path, operator, value) {
        if (!operators.has(operator)) throw new RangeError("Unsupported query operator: " + operator);
        const ordered = typeof value === "string" || Number.isFinite(value);
        if (!ordered && !((operator === "==" || operator === "!=") && (value === null || typeof value === "boolean"))) {
            throw new TypeError("Invalid scalar for comparison " + operator);
        }
        const filter = { ...parse(path), operator, value };
        return new SceneQuery(this.#file, [...this.#filters, filter], this.#required, this.#selection, this.#area);
    }

    /**
     * Limit results to intersecting authored bounds. Globals and extra dependencies are excluded.
     * @param {{min: number[], max: number[]}} bounds Inclusive XY (2D) or XZ (3D) pairs.
     */
    WithinBounds(bounds) {
        return new SceneQuery(this.#file, this.#filters, this.#required, this.#selection, Area(bounds));
    }

    /** Test presence without fetching the component payload. @param {string} name Literal component name. */
    HasComponent(name) {
        if (typeof name !== "string" || !name) throw new TypeError("Expected a component name");
        return new SceneQuery(this.#file, this.#filters, [...this.#required, name], this.#selection, this.#area);
    }

    /** Replace the projection. @param {...string} paths e.g. "id", "transform", "Health.current". */
    Select(...paths) {
        if (!paths.length) throw new TypeError("Select requires at least one path");
        return new SceneQuery(this.#file, this.#filters, this.#required, [...new Set(paths)].map(parse), this.#area);
    }

    /**
     * Return projected records and logical I/O since this execution started (excluding Open).
     * @returns {Promise<{rows: Record<string, any>[], stats: {bytesRead: number, blocksRead: number, recordsDecoded: number, blocks: number[]}}>}
     */
    async Execute() {
        if (!this.#selection.length) throw new TypeError("Call Select before executing a scene query");
        const { parts, stats } = await Plan(this.#file, this.#area);
        const rows = [];
        const spatial = this.#file.version === 3;
        for (const records of parts) {
            await this.#run(records, (index, row) => rows.push(spatial ? [records.Order(index), row] : row));
        }
        if (spatial) return { rows: rows.sort((a,b) => a[0] - b[0]).map(pair => pair[1]), stats };
        return { rows, stats };
    }

    async #run(records, emit) {
        const required = new Set(this.#required);
        const groups = new Map();
        for (const predicate of this.#filters) {
            const column = predicate.column;
            if (typeof column === "string") required.add(column);
            if (!groups.has(column)) groups.set(column, []);
            groups.get(column).push(predicate);
        }

        const available = new Set(records.names);
        for (const name of required) if (!available.has(name)) return;

        const project = (index, node) => {
            const entries = [];
            for (const { path, keys } of this.#selection) {
                const value = read(node, keys);
                if (value !== undefined) entries.push([path, value]);
            }
            emit(index, Object.fromEntries(entries));
        };
        const local = groups.get(undefined) ?? [];
        groups.delete(undefined);
        const projected = new Set(this.#selection.map(field => field.column));
        projected.delete(undefined);
        const direct = !groups.size && !projected.size;
        const candidates = new Map();
        await records.ScanNodes((index, node) => {
            for (const name of required) if (!has(node, name)) return;
            if (!local.every(filter => matches(node, filter))) return;
            // For IDs and other node-only projections, discard each record immediately.
            if (direct) project(index, node);
            else candidates.set(index, node);
        });
        if (direct) return;
        for (const [column, filters] of groups) {
            if (!candidates.size) break;
            await records.Load(column, candidates);
            for (const [index, node] of candidates) {
                if (!filters.every(filter => matches(node, filter))) candidates.delete(index);
            }
        }
        if (!candidates.size) return;

        for (const column of projected) {
            if (column !== null && !available.has(column)) continue;
            if (column !== null && !required.has(column)) {
                let present = false;
                for (const node of candidates.values()) {
                    if (has(node, column)) { present = true; break; }
                }
                if (!present) continue;
            }
            await records.Load(column, candidates);
        }
        for (const [index, node] of candidates) project(index, node);
    }

    /** Projected records in authored order. */
    async ToArray() { return (await this.Execute()).rows; }
}
