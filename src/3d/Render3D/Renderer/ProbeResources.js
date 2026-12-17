// GPU resources of a reflection probe. The renderer owns the deletion sets and ledger.
// The caller binds the capture framebuffer before reading irradiance.
import { ProjectCubeSH9, SH9DiffuseCoefficients, IBL_SH_SIZE } from "../Light/IblReference.js";

/** AAA-02: the cube faces in the order CubeFaceRayMatrix numbers them. */
export const CUBE_FACE_TARGETS = Object.freeze(["TEXTURE_CUBE_MAP_POSITIVE_X", "TEXTURE_CUBE_MAP_NEGATIVE_X", "TEXTURE_CUBE_MAP_POSITIVE_Y",
    "TEXTURE_CUBE_MAP_NEGATIVE_Y", "TEXTURE_CUBE_MAP_POSITIVE_Z", "TEXTURE_CUBE_MAP_NEGATIVE_Z"]);

let ProbeSerial = 0;

export function AllocateProbe(gl, probe, ownedTextures, ownedFramebuffers, ownedRenderbuffers, unit) {
    const size = probe.resolution, levels = probe.Levels(), sourceLevels = Math.log2(size) + 1;
    const state = { id: ++ProbeSerial, resolution: size, levels, sourceLevels, framebuffer: gl.createFramebuffer(), depth: gl.createRenderbuffer(),
        source: null, specular: null, pending: null, cursor: 0, ready: false, version: probe.version, captures: 0, ms: 0,
        irradiance: null, placement: { position: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0] }, bytes: 0, cubeBytes: 0 };
    ownedFramebuffers.add(state.framebuffer);
    ownedRenderbuffers.add(state.depth);
    gl.activeTexture(gl.TEXTURE0 + unit);
    state.source = CreateProbeCube(gl, ownedTextures, sourceLevels, size);
    state.specular = CreateProbeCube(gl, ownedTextures, levels, size);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, state.depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, size, size);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    let bytes = 0;
    for (let level = 0; level < sourceLevels; level++) bytes += 6 * (size >> level) ** 2 * 8;
    let cubeBytes = 0;
    for (let level = 0; level < levels; level++) cubeBytes += 6 * (size >> level) ** 2 * 8;
    state.cubeBytes = cubeBytes;
    state.bytes = bytes + cubeBytes + size * size * 4;
    return state;
}

export function ReleaseProbe(gl, state, ownedTextures, ownedFramebuffers, ownedRenderbuffers) {
    if (state.framebuffer) { gl.deleteFramebuffer(state.framebuffer); ownedFramebuffers.delete(state.framebuffer); }
    if (state.depth) { gl.deleteRenderbuffer(state.depth); ownedRenderbuffers.delete(state.depth); }
    for (const texture of [state.source, state.specular, state.pending]) if (texture) { gl.deleteTexture(texture); ownedTextures.delete(texture); }
}

/** G12: an RGBA16F cube of `levels` mips (trilinear), owned by this renderer. */
export function CreateProbeCube(gl, ownedTextures, levels, size) {
    const texture = gl.createTexture();
    ownedTextures.add(texture);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA16F, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
}

export function ReadProbeIrradiance(gl, source, size) {
    const shSize = Math.min(IBL_SH_SIZE, size), shLevel = Math.log2(size / shSize);
    const pixels = [];
    for (let face = 0; face < 6; face++) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl[CUBE_FACE_TARGETS[face]], source, shLevel);
        const buffer = new Float32Array(shSize * shSize * 4);
        gl.readPixels(0, 0, shSize, shSize, gl.RGBA, gl.FLOAT, buffer);
        pixels.push(buffer);
    }
    return SH9DiffuseCoefficients(ProjectCubeSH9(pixels, shSize));
}
