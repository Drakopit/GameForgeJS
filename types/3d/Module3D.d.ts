/**
 * Optional model loading and WebGL2 rendering; no implicit dependency on 2D UI. `.hdr` images
 * (resources.json `images`) load as linear float data (`LoadRadiance`), e.g. for `lighting.ibl`.
 */
export function module3D(options?: {}): {
    id: string;
    setup(context: any): void;
};
