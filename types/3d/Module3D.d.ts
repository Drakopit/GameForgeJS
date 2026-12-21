/**
 * Optional model loading and WebGL2 rendering; no implicit dependency on 2D UI. `.hdr` images
 * (resources.json `images`) load as linear float data (`LoadRadiance`), e.g. for `lighting.ibl`.
 * A model entry's `lods` (a `.lods.bin` next to the model, relative to it) loads with the model:
 * its baked levels of detail replace decimation at load (see `MeshLodBake`).
 */
export function module3D(options?: {}): {
    id: string;
    setup(context: any): void;
};
