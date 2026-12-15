/**
 * The 2D side of PHY-01's position-based dynamics: a `PbdSolver` in the plane z = 0, in pixels
 * with y down, stepped at the engine's fixed rate (`OnFixedUpdate`), colliding with circles and
 * lines (`AddCircle`, `AddGround`, `AddWall`), drawn on a canvas (`Draw`).
 */
export class PbdBody2D {
    /** The 2D context of a canvas context, a `Draw`, a `Screen` or anything with `Context`. @param {any} target */
    static Context(target: any): any;
    /** @param {Record<string, any>} settings @param {Object} [solver] - Extra `PbdSolver` options. */
    constructor(settings: Record<string, any>, solver?: any);
    settings: Record<string, any>;
    /** The simulation (z = 0). */
    solver: PbdSolver;
    /** @type {Array<{ slot: number, circle?: { x: number, y: number, radius: number } }>} */
    shapes: Array<{
        slot: number;
        circle?: {
            x: number;
            y: number;
            radius: number;
        };
    }>;
    enabled: boolean;
    /**
     * A circle particles collide with (move it by changing the returned object).
     * @param {number} x @param {number} y @param {number} radius @param {number} [friction=0.3]
     * @returns {{ x: number, y: number, radius: number }}
     */
    AddCircle(x: number, y: number, radius: number, friction?: number): {
        x: number;
        y: number;
        radius: number;
    };
    /**
     * A line particles stay above (y down: below `y` is solid ground).
     * @param {number} y @param {number} [friction=0.5]
     */
    AddGround(y: number, friction?: number): void;
    /**
     * A vertical wall: particles stay on the side of `side` (−1: left of x, +1: right of x).
     * @param {number} x @param {number} side @param {number} [friction=0.2]
     */
    AddWall(x: number, side: number, friction?: number): void;
    /** Advances by `dt` seconds (whole fixed steps). @param {number} dt @returns {number} */
    Step(dt: number): number;
    /** GameObject / level entity hook. @param {number} dt */
    OnFixedUpdate(dt: number): void;
    #private;
}
/**
 * A rope or chain in 2D (PHY-01, the same XPBD core as `Rope3D`): pinned at its start (and
 * optionally its end) to points that may move (`start`, `end`), hanging and swinging, colliding
 * with circles and ground lines.
 *
 * @example
 * const rope = new Rope2D({ length: 200, segments: 20 }, { start: [320, 40] });
 * rope.AddCircle(330, 200, 30);
 * level.AddEntity(rope); // OnFixedUpdate
 * rope.Draw(context);
 */
export class Rope2D extends PbdBody2D {
    static schema: Readonly<{
        label: "Rope 2D";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any>|undefined} values
     * @param {Object} [options]
     * @param {number[]} [options.start=[0,0]] - Pinned start (px); move it with `start[0] = …`.
     * @param {number[]|null} [options.end=null] - Pinned end, or null (hangs).
     */
    constructor(values: Record<string, any> | undefined, { start, end }?: {
        start?: number[];
        end?: number[] | null;
    });
    start: number[];
    end: number[];
    startAttachment: number;
    endAttachment: number;
    count: any;
    /**
     * Draws the rope as a polyline.
     * @param {any} target - A CanvasRenderingContext2D, a `Draw` or a `Screen`.
     */
    Draw(target: any): void;
    /** GameObject hook (draws when the component was given a context: `rope.context = …`). */
    OnDrawn(): void;
}
/**
 * A cloth in 2D (PHY-01): a grid of particles seen face-on (a banner, a curtain, a net), pinned
 * along its top row (or its corners), drawn as a mesh of lines or filled cells, colliding with
 * circles and ground lines.
 *
 * @example
 * const banner = new Cloth2D({ width: 160, height: 100, columns: 16, rows: 10 }, { origin: [100, 50] });
 * banner.Draw(context);
 */
export class Cloth2D extends PbdBody2D {
    static schema: Readonly<{
        label: "Cloth 2D";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any>|undefined} values
     * @param {Object} [options]
     * @param {number[]} [options.origin=[0,0]] - Top-left corner (px); the pins follow it (`origin[0] = …`).
     */
    constructor(values: Record<string, any> | undefined, { origin }?: {
        origin?: number[];
    });
    origin: number[];
    build: import("../../core/Pbd/PbdBuild.js").PbdClothBuild;
    columns: any;
    rows: any;
    locals: Float64Array<ArrayBuffer>;
    /**
     * Draws the cloth: filled cells (the triangles left after tearing) or its links.
     * @param {any} target - A CanvasRenderingContext2D, a `Draw` or a `Screen`.
     */
    Draw(target: any): void;
    /** GameObject hook (draws when the component was given a context: `cloth.context = …`). */
    OnDrawn(): void;
    #private;
}
import { PbdSolver } from "../../core/Pbd/PbdSolver.js";
