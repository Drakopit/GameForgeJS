/**
 * DEM-02: the free outline of a `Water3D` (a pond that meets a channel, a pool between roots): a
 * closed polygon of `[x, z]` points in the node's space instead of the `size` rectangle.
 *
 * The surface is the node's grid (`subdivision` cells across the outline's longer side) clipped to
 * the polygon: cells wholly inside stay two triangles, cells on the edge take their share of the
 * outline's ear-clipped triangles (each cut to the cell), so the mesh
 * keeps the rectangle's density for waves and fog and its border is the outline itself. Its UV
 * carries the distance to the shore (u = distance / (2 × the deepest distance), v = 0.5), so the
 * WaterMaterial's shoreline and bank foam, which read the distance to the UV edges, follow the
 * outline: a square outline shades as the `size` rectangle of the same side.
 */
/**
 * The outline of a `Water` component: three or more finite `[x, z]` points, or null (the `size`
 * rectangle). A closing point equal to the first is dropped.
 * @param {unknown} value
 * @returns {number[][] | null}
 */
export function ResolveWaterOutline(value: unknown): number[][] | null;
/**
 * Signed distance from a point to a polygon's border: negative inside (even-odd rule).
 * @param {number[][]} points @param {number} x @param {number} z
 */
export function OutlineDistance(points: number[][], x: number, z: number): number;
/**
 * The surface mesh of an outline: its grid clipped to the polygon, the shore distance in its UV.
 * @param {number[][]} outline - From ResolveWaterOutline.
 * @param {number} [subdivision=32] - Cells across the outline's longer side.
 * @returns {Geometry3D}
 */
export function WaterOutlineGeometry(outline: number[][], subdivision?: number): Geometry3D;
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
