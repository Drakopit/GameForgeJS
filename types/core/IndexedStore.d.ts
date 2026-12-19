/** Atomic structured saves. Each database owns a single object store. */
export class IndexedStore {
    /** @param {string} database @param {string} store */
    constructor(database: string, store: string);
    database: string;
    store: string;
    /** @param {string} key @param {unknown} state */
    SaveState(key: string, state: unknown): Promise<any>;
    /** @param {string} key */
    RestoreState(key: string): Promise<any>;
    #private;
}
