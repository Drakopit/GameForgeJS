export const HEADER: 24;
export const ENTRY: 32;
export const VERSION: 3;
export const Block: Readonly<{
    Metadata: 1;
    Nodes: 2;
    Transforms: 3;
    Component: 4;
    Spatial: 5;
}>;
export const MAX_BLOCKS: 65536;
/** Internal GFSC directory. All offsets are relative to the input, even for views. */
export class SceneContainer {
    /** @param {SceneSource} input */
    static Open(input: SceneSource, { maxBytes, maxDecodedBytes, label }?: {
        maxBytes?: number;
        maxDecodedBytes?: any;
        label?: string;
    }): Promise<SceneContainer>;
    constructor(source: any);
    version: number;
    entries: readonly any[];
    ReadBlock(entry: any, signal?: any): Promise<any>;
    AssertOpen(): void;
    get signal(): AbortSignal;
    Close(): void;
    spatial: any;
    #private;
}
export type ByteSource = {
    Size: () => number | Promise<number>;
    Read: (offset: number, size: number, signal?: AbortSignal) => ArrayBuffer | ArrayBufferView | Promise<ArrayBuffer | ArrayBufferView>;
    Close?: () => void;
};
export type SceneSource = ArrayBuffer | ArrayBufferView | Blob | ByteSource;
