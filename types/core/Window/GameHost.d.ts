/** Browser capabilities used by games. Reading launch options never changes the address. */
export class GameHost {
    static get Address(): URL;
    static get Options(): URLSearchParams;
    static get Language(): string;
    /** @param {URLSearchParams} options */
    static Restart(options: URLSearchParams): void;
    /** @param {string} text */
    static CopyText(text: string): Promise<void>;
}
