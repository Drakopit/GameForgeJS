/** Per-execution reader shared by full reads and projections after block decoding. */
export class SceneRecords {
    constructor(file: any, entries: any, stats: any, indices?: any, selected?: any, signal?: any);
    stats: any;
    Order(index: any): any;
    ReadNodes(): Promise<Map<any, any>>;
    Metadata(): Promise<undefined>;
    names: any;
    /** Scan in authored order. Component keys are presence markers until their column is read. */
    ScanNodes(visit: any): Promise<void>;
    /** null denotes transforms. Candidate sets may only shrink during one execution. */
    Load(name: any, nodes: any): Promise<void>;
    #private;
}
