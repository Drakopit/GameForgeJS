/** GFSC v1/v2/v3 reader. Open reads the directory only. Close releases the supplied source. */
export class SceneBinary {
    /**
     * @param {import("./SceneContainer.js").SceneSource} source Buffer, view, Blob or bounded byte source.
     * @param {{maxBytes?: number, maxDecodedBytes?: number, label?: string}} [options] Input limit, total expanded payload limit (defaults to maxBytes), diagnostic file name.
     * @returns {Promise<SceneBinary>}
     */
    static Open(source: import("./SceneContainer.js").SceneSource, options?: {
        maxBytes?: number;
        maxDecodedBytes?: number;
        label?: string;
    }): Promise<SceneBinary>;
    /** @private */
    private constructor();
    /** Container version read from the directory, without decoding payloads. */
    get version(): any;
    /**
     * Read one chunk without expanding prefabs, dependencies or other regions.
     * An empty component list reads identity and optionally transforms only.
     * @param {number} [region] Zero is global for v3 and the whole file for v1/v2.
     * @param {{components?:string[], transforms?:boolean}} [options]
     */
    ReadColumns(region?: number, { components, transforms }?: {
        components?: string[];
        transforms?: boolean;
    }): Promise<{
        entities: Map<any, any>;
        transform: Map<any, any>;
        components: Map<any, any>;
        available: any;
        stats: {
            bytesRead: number;
            blocksRead: number;
            recordsDecoded: number;
            blocks: any[];
        };
    }>;
    /**
     * Query authored records without resolving prefabs or running scripts.
     * @param {{view?: string}} [options] Only "authored" is supported.
     */
    Query({ view }?: {
        view?: string;
    }): SceneQuery;
    /** Reconstruct authored JSON without expanding prefabs or running scripts. @returns {Promise<Object>} */
    ReadJSON(): Promise<any>;
    /** Validate the scene and return per-block storage costs without running game code. */
    Inspect(): Promise<{
        version: any;
        blocks: any;
        stored: any;
        decoded: any;
    }>;
    /** Create an independent v3 stream. @param {import("./SceneStream.js").StreamOptions} [options] */
    CreateStream(options?: import("./SceneStream.js").StreamOptions): Promise<SceneStream>;
    /**
     * Copy the v3 index without reading regional node or component payloads.
     * @returns {Promise<{axes: "xy"|"xz", size: number, regions: {cell: number[]|null, indices: number[]}[], boxes: (number[]|null)[], links: number[][]}>}
     */
    ReadSpatialIndex(): Promise<{
        axes: "xy" | "xz";
        size: number;
        regions: {
            cell: number[] | null;
            indices: number[];
        }[];
        boxes: (number[] | null)[];
        links: number[][];
    }>;
    /**
     * Read an authored subscene with globals, ancestors and transitive declared dependencies.
     * @param {{min: number[], max: number[]}} bounds Inclusive XY (2D) or XZ (3D) pairs.
     * @returns {Promise<Object>}
     */
    ReadArea(bounds: {
        min: number[];
        max: number[];
    }): Promise<any>;
    /** @param {{prefabs?: Object}} [options] @returns {Promise<SceneDocument>} */
    ReadDocument(options?: {
        prefabs?: any;
    }): Promise<SceneDocument>;
    Close(): void;
    #private;
}
import { SceneQuery } from "./SceneQuery.js";
import { SceneStream } from "./SceneStream.js";
import { SceneDocument } from "./SceneDocument.js";
