// A sparse column keeps only present values. Null, zero and absence are distinct.
function append(columns, key, index, value) {
    if (!columns.has(key)) columns.set(key, { indices: [], values: [] });
    const column = columns.get(key);
    column.indices.push(index);
    column.values.push(value);
}

/** Typed, authored component projections. Indices address the original scene, even for one spatial chunk. */
export class SceneColumns {
    static Project(nodes, order, select) {
        const columns = new Map();
        for (const [local, node] of nodes) {
            const value = select(node);
            if (value === undefined) continue;
            const index = order(local);
            if (!value || typeof value !== "object" || Array.isArray(value)) {
                append(columns, "", index, value);
                continue;
            }
            for (const [name, field] of Object.entries(value)) {
                if (field === undefined) continue;
                const key = name.replaceAll("\\", "\\\\").replaceAll(".", "\\.");
                if (["position", "rotation", "scale"].includes(name) && Array.isArray(field) &&
                    field.length >= 2 && field.length <= 4 && field.every(Number.isFinite)) {
                    field.forEach((v, axis) => append(columns, key + "." + "xyzw"[axis], index, v));
                } else append(columns, key, index, field);
            }
        }
        for (const [key, { indices, values }] of columns) {
            columns.set(key, { indices: Uint32Array.from(indices),
                values: values.every(Number.isFinite) ? Float64Array.from(values) : values });
        }
        return columns;
    }
}
