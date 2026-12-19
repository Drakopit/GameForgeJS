/** Browser capabilities used by games. Reading launch options never changes the address. */
export class GameHost {
    static get Address() { return new URL(globalThis.location?.href ?? 'http://localhost/'); }
    static get Options() { return this.Address.searchParams; }
    static get Language() { return globalThis.navigator?.language ?? 'en'; }

    /** @param {URLSearchParams} options */
    static Restart(options) { globalThis.location.search = options.toString(); }

    /** @param {string} text */
    static async CopyText(text) {
        const clipboard = globalThis.navigator?.clipboard;
        if (!clipboard) throw new Error('Clipboard unavailable');
        await clipboard.writeText(text);
    }
}
