/**
 * Closest point of triangle abc to p (Ericson 5.1.5), in scalars, into `out`.
 * @param {number} px @param {number} py @param {number} pz
 * @param {number} ax @param {number} ay @param {number} az
 * @param {number} bx @param {number} by @param {number} bz
 * @param {number} cx @param {number} cy @param {number} cz
 * @param {Float64Array} out
 */
export function closestOnTriangle(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, out: Float64Array): void;
/**
 * A static triangle mesh (`MeshCollider3D`) as a custom PBD shape: closest point over its
 * bounding-volume tree, two-sided (like the mesh's contacts with round bodies), no allocation.
 */
export class PbdMeshShape {
    /** @param {MeshCollider3D} collider @param {any} transform */
    constructor(collider: MeshCollider3D, transform: any);
    collider: MeshCollider3D;
    transform: any;
    stack: Int32Array<ArrayBuffer>;
    /** Rebuilds the mesh's world triangles when its transform moved (`MeshCollider3D.Update`). */
    Update(): void;
    /** @param {Float64Array} p @param {number} o @param {Float64Array} out - in: out[0] = reach */
    Closest(p: Float64Array, o: number, out: Float64Array): boolean;
}
/** A terrain heightfield (`HeightfieldCollider3D`) as a custom PBD shape: below the surface is inside. */
export class PbdHeightfieldShape {
    /** @param {HeightfieldCollider3D} collider */
    constructor(collider: HeightfieldCollider3D);
    terrain: import("../index.js").Terrain3D;
    /** @param {Float64Array} p @param {number} o @param {Float64Array} out - in: out[0] = reach */
    Closest(p: Float64Array, o: number, out: Float64Array): boolean;
}
/** A convex hull (`ConvexCollider3D`) as a custom PBD shape: the deepest face plane (exact inside). */
export class PbdConvexShape {
    /** @param {ConvexCollider3D} collider @param {any} transform @param {any} [body] */
    constructor(collider: ConvexCollider3D, transform: any, body?: any);
    collider: ConvexCollider3D;
    transform: any;
    body: any;
    /** Local face planes: normal xyz, offset (n · p = d on the face). */
    planes: Float64Array<ArrayBuffer>;
    rotation: Float64Array<ArrayBuffer>;
    position: Float64Array<ArrayBuffer>;
    /** Takes the body's current pose. */
    Update(): void;
    /** @param {Float64Array} p @param {number} o @param {Float64Array} out - in: out[0] = reach */
    Closest(p: Float64Array, o: number, out: Float64Array): boolean;
}
/**
 * Feeds a `PbdSolver`'s colliders from the engine's collision shapes every fixed step (PHY-01):
 * the bodies of a `PhysicsWorld3D` (static, kinematic, translating and rotating; spheres,
 * capsules, boxes, convex hulls, triangle meshes and terrain heightfields; triggers skipped; a
 * collider is used when the cloth's `mask` has its layer) and shapes of its own: colliders placed
 * by a transform, and capsules or spheres between `PbdAnchor`s (a character's bones).
 *
 * The world's bodies are re-read each step, so bodies added or removed later are picked up. Only
 * colliders whose bounds meet the cloth's are tested (`PbdSolver` culls them each step).
 *
 * @example
 * const shapes = new PbdColliders3D(solver, { world, mask: 0xFFFFFFFF });
 * shapes.AddBoneCapsule(new BoneAnchor(animator, "Spine"), new BoneAnchor(animator, "Neck"), 0.16);
 * solver.beforeStep = () => shapes.Update();
 */
export class PbdColliders3D {
    /**
     * @param {PbdSolver} solver
     * @param {Object} [options]
     * @param {PhysicsWorld3D|null} [options.world=null] - Its bodies collide.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers that collide.
     * @param {(body: any) => boolean} [options.filter] - Bodies to skip return false.
     */
    constructor(solver: PbdSolver, { world, mask, filter }?: {
        world?: PhysicsWorld3D | null;
        mask?: number;
        filter?: (body: any) => boolean;
    });
    solver: PbdSolver;
    world: PhysicsWorld3D;
    mask: number;
    filter: (body: any) => boolean;
    /** @type {Array<{ body: any, collider: any, transform: any, slot: number, shape: any, anchors?: PbdAnchor[], radius?: number, offsets?: number[][] }>} */
    entries: Array<{
        body: any;
        collider: any;
        transform: any;
        slot: number;
        shape: any;
        anchors?: PbdAnchor[];
        radius?: number;
        offsets?: number[][];
    }>;
    /**
     * Adds an engine collider placed by a transform (not part of a world).
     * @param {Collider3D} collider
     * @param {any} transform - Its `Transform3D` (or anything with `position`).
     * @returns {any} The entry.
     */
    Add(collider: Collider3D, transform: any): any;
    /**
     * A capsule (or a sphere, with one anchor) that follows anchors (bones, nodes): a character's
     * limbs and torso for its cape and hair.
     * @param {PbdAnchor} a @param {PbdAnchor|null} b
     * @param {number} radius
     * @param {Object} [options]
     * @param {number[]} [options.offsetA=[0,0,0]] - Point in a's frame.
     * @param {number[]} [options.offsetB=[0,0,0]] - Point in b's frame.
     * @param {number} [options.friction=0.4]
     * @returns {any} The entry.
     */
    AddBoneCapsule(a: PbdAnchor, b: PbdAnchor | null, radius: number, { offsetA, offsetB, friction }?: {
        offsetA?: number[];
        offsetB?: number[];
        friction?: number;
    }): any;
    /** Places every shape for the coming fixed step (call from the solver's `beforeStep`). */
    Update(): void;
    #private;
}
import { MeshCollider3D } from "../Physics/MeshCollider3D.js";
import { HeightfieldCollider3D } from "../Physics/HeightfieldCollider3D.js";
import { ConvexCollider3D } from "../Physics/ConvexCollider3D.js";
import type { PbdSolver } from "../../core/Pbd/PbdSolver.js";
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import type { PbdAnchor } from "./PbdAnchors3D.js";
import { Collider3D } from "../Physics/Collider3D.js";
