/** Restore one validated GFSC block to the v1 record layout within its declared budget. */
export function DecodeBlock(bytes: any, entry: any, sparse: any): any;
export const Encoding: Readonly<{
    Raw: 0;
    Packed: 1;
    Dictionary: 2;
}>;
export const Compression: Readonly<{
    None: 0;
    LZ: 1;
}>;
export const MAX_DICTIONARY: 65536;
