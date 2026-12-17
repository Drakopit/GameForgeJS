export function AllocateProbe(gl: any, probe: any, ownedTextures: any, ownedFramebuffers: any, ownedRenderbuffers: any, unit: any): {
    id: number;
    resolution: any;
    levels: any;
    sourceLevels: number;
    framebuffer: any;
    depth: any;
    source: any;
    specular: any;
    pending: any;
    cursor: number;
    ready: boolean;
    version: any;
    captures: number;
    ms: number;
    irradiance: any;
    placement: {
        position: number[];
        size: number[];
        center: number[];
    };
    bytes: number;
    cubeBytes: number;
};
export function ReleaseProbe(gl: any, state: any, ownedTextures: any, ownedFramebuffers: any, ownedRenderbuffers: any): void;
/** G12: an RGBA16F cube of `levels` mips (trilinear), owned by this renderer. */
export function CreateProbeCube(gl: any, ownedTextures: any, levels: any, size: any): any;
export function ReadProbeIrradiance(gl: any, source: any, size: any): Float32Array<ArrayBufferLike>;
/** AAA-02: the cube faces in the order CubeFaceRayMatrix numbers them. */
export const CUBE_FACE_TARGETS: readonly string[];
