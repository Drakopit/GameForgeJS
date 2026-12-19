/** Internal two-phase link. The renderer queues independent programs before checking any result. */
export class ShaderLink {
    constructor(gl: any, vertexSource: any, fragmentSource: any, label: any);
    gl: any;
    label: any;
    vertex: any;
    fragment: any;
    program: any;
    Finish(): any;
    /** A context can outlive its renderer. Let ANGLE finish polling the link before deletion. */
    Cancel(completionStatus: any): void;
    Dispose(): void;
}
