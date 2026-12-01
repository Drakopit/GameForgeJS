/** Platform text-entry bridge. TextBox owns all visible rendering and its lifetime. */
export class NativeTextInput {
    /** Canvas pixels at the bottom of `screen` hidden by an on-screen keyboard (visualViewport). */
    static KeyboardInset(screen: any): number;
    constructor(owner: any);
    owner: any;
    element: HTMLInputElement;
    onInput: () => void;
    onKey: (event: any) => void;
    onKeyUp: (event: any) => any;
    onBlur: () => any;
    Focus(): void;
    Position(): void;
    Dispose(): void;
}
