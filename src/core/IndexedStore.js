/** Atomic structured saves. Each database owns a single object store. */
export class IndexedStore {
    /** @param {string} database @param {string} store */
    constructor(database, store) {
        this.database = database;
        this.store = store;
    }

    /** @param {string} key @param {unknown} state */
    SaveState(key, state) { return this.#request('readwrite', store => store.put(state, key)); }

    /** @param {string} key */
    RestoreState(key) { return this.#request('readonly', store => store.get(key)); }

    /** @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => IDBRequest} action */
    #request(mode, action) {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.database, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(this.store);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                try {
                    const transaction = db.transaction(this.store, mode);
                    const operation = action(transaction.objectStore(this.store));
                    transaction.oncomplete = () => resolve(operation.result);
                    transaction.onabort = () => reject(transaction.error);
                } catch (error) { reject(error); }
                finally { db.close(); }
            };
        });
    }
}
