/**
 * Immutable query over authored GFSC records. Create with SceneBinary.Query().
 * Results have the exact Select paths as keys. Missing properties are omitted.
 */
export class SceneQuery {
    /** @internal */
    constructor(file: any, filters?: any[], required?: any[], selection?: any[], area?: any);
    /**
     * Add a conjunctive predicate. Missing fields never match. No type coercion.
     * @param {string} path
     * @param {"=="|"!="|"<"|"<="|">"|">="} operator
     * @param {string|number|boolean|null} value
     */
    Where(path: string, operator: "==" | "!=" | "<" | "<=" | ">" | ">=", value: string | number | boolean | null): SceneQuery;
    /**
     * Limit results to intersecting authored bounds. Globals and extra dependencies are excluded.
     * @param {{min: number[], max: number[]}} bounds Inclusive XY (2D) or XZ (3D) pairs.
     */
    WithinBounds(bounds: {
        min: number[];
        max: number[];
    }): SceneQuery;
    /** Test presence without fetching the component payload. @param {string} name Literal component name. */
    HasComponent(name: string): SceneQuery;
    /** Replace the projection. @param {...string} paths e.g. "id", "transform", "Health.current". */
    Select(...paths: string[]): SceneQuery;
    /**
     * Return projected records and logical I/O since this execution started (excluding Open).
     * @returns {Promise<{rows: Record<string, any>[], stats: {bytesRead: number, blocksRead: number, recordsDecoded: number, blocks: number[]}}>}
     */
    Execute(): Promise<{
        rows: Record<string, any>[];
        stats: {
            bytesRead: number;
            blocksRead: number;
            recordsDecoded: number;
            blocks: number[];
        };
    }>;
    /** Projected records in authored order. */
    ToArray(): Promise<Record<string, any>[]>;
    #private;
}
