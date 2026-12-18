export function Area(bounds: any): any[];
export function SelectArea(index: any, area: any, closure: any): {
    result: Set<any>;
    regions: Set<any>;
};
/** Open a query plan with per-execution decoders, reusing only the immutable spatial index. */
export function Plan(file: any, area?: any, closure?: boolean): Promise<{
    root: any;
    parts: SceneRecords[];
    stats: {
        bytesRead: number;
        blocksRead: number;
        recordsDecoded: number;
        blocks: any[];
    };
}>;
export function SpatialIndex(file: any, stats?: any): Promise<any>;
import { SceneRecords } from "./SceneRecords.js";
