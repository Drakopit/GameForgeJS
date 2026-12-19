/** Local file selection for a HUD action. No upload or persistent file access. */
export class NativeImagePicker {
    /** Invoke during a user gesture. Cancellation resolves to null.
     * @returns {Promise<{name:string,image:HTMLImageElement}|null>}
     */
    Open(): Promise<{
        name: string;
        image: HTMLImageElement;
    } | null>;
    cancel: () => void;
    Cancel(): void;
}
