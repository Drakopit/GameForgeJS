import { PbdSolver } from "../../core/Pbd/PbdSolver.js";
import { PbdBuild } from "../../core/Pbd/PbdBuild.js";
import { PbdColliders } from "../../core/Pbd/PbdColliders.js";
import { SceneComponents } from "../../core/Scene/SceneComponents.js";

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

/** Fields shared by `Rope2D` and `Cloth2D` (pixels, y down). */
const COMMON_FIELDS = Object.freeze([
    field({ key: "substeps", type: "number", min: 1, max: 32, step: 1, default: 8, description: "Substeps per fixed step (1/60 s)." }),
    field({ key: "gravity", type: "number", min: -10000, max: 10000, step: 1, default: 980, unit: "px/s²", description: "Downward acceleration (y down)." }),
    field({ key: "damping", type: "number", min: 0, max: 10, step: 0.01, default: 0.2, unit: "1/s", description: "Share of the velocity lost per second." }),
    field({ key: "wind", type: "vec2", default: [0, 0], unit: "px/s", description: "Wind velocity." }),
    field({ key: "drag", type: "number", min: 0, max: 20, step: 0.01, default: 0.1, unit: "1/s", description: "Air drag towards the wind velocity." }),
    field({ key: "gust", type: "number", min: 0, max: 2, step: 0.01, default: 0.3, description: "Share of the wind that comes and goes in waves." }),
    field({ key: "radius", type: "number", min: 0, max: 100, step: 0.5, default: 3, unit: "px", description: "Collision radius of the particles." }),
    field({ key: "color", type: "color", default: "#d8c8a0", description: "Line colour." }),
    field({ key: "lineWidth", type: "number", min: 0.5, max: 50, step: 0.5, default: 2, unit: "px", description: "Line width." }),
    field({ key: "seed", type: "number", min: 0, max: 1000000, step: 1, default: 1, description: "Seed of the gust phases." }),
]);

/**
 * The 2D side of PHY-01's position-based dynamics: a `PbdSolver` in the plane z = 0, in pixels
 * with y down, stepped at the engine's fixed rate (`OnFixedUpdate`), colliding with circles and
 * lines (`AddCircle`, `AddGround`, `AddWall`), drawn on a canvas (`Draw`).
 */
export class PbdBody2D {
    /** @param {Record<string, any>} settings @param {Object} [solver] - Extra `PbdSolver` options. */
    constructor(settings, solver = {}) {
        this.settings = settings;
        const wind = settings.wind ?? [0, 0];
        /** The simulation (z = 0). */
        this.solver = new PbdSolver({
            gravity: [0, settings.gravity, 0], substeps: settings.substeps, damping: settings.damping,
            drag: settings.drag, gust: settings.gust, seed: settings.seed, wind: [wind[0], wind[1], 0], maxSpeed: 100000, ...solver,
        });
        /** @type {Array<{ slot: number, circle?: { x: number, y: number, radius: number } }>} */
        this.shapes = [];
        this.solver.beforeStep = () => this.#UpdateShapes();
        this.enabled = true;
    }

    /**
     * A circle particles collide with (move it by changing the returned object).
     * @param {number} x @param {number} y @param {number} radius @param {number} [friction=0.3]
     * @returns {{ x: number, y: number, radius: number }}
     */
    AddCircle(x, y, radius, friction = 0.3) {
        const circle = { x, y, radius };
        this.shapes.push({ slot: this.solver.colliders.Add(PbdColliders.SPHERE, friction), circle });
        this.#UpdateShapes();
        return circle;
    }

    /**
     * A line particles stay above (y down: below `y` is solid ground).
     * @param {number} y @param {number} [friction=0.5]
     */
    AddGround(y, friction = 0.5) {
        const slot = this.solver.colliders.Add(PbdColliders.PLANE, friction);
        this.solver.colliders.SetPlane(slot, 0, -1, 0, -y);
    }

    /**
     * A vertical wall: particles stay on the side of `side` (−1: left of x, +1: right of x).
     * @param {number} x @param {number} side @param {number} [friction=0.2]
     */
    AddWall(x, side, friction = 0.2) {
        const slot = this.solver.colliders.Add(PbdColliders.PLANE, friction);
        this.solver.colliders.SetPlane(slot, side, 0, 0, side * x);
    }

    #UpdateShapes() {
        const C = this.solver.colliders;
        for (const shape of this.shapes) if (shape.circle) C.SetSphere(shape.slot, shape.circle.x, shape.circle.y, 0, shape.circle.radius);
    }

    /** Advances by `dt` seconds (whole fixed steps). @param {number} dt @returns {number} */
    Step(dt) {
        return this.enabled ? this.solver.Step(dt) : 0;
    }

    /** GameObject / level entity hook. @param {number} dt */
    OnFixedUpdate(dt) {
        this.Step(dt);
    }

    /** The 2D context of a canvas context, a `Draw`, a `Screen` or anything with `Context`. @param {any} target */
    static Context(target) {
        if (typeof target?.beginPath === "function") return target;
        return target?.screen?.Context ?? target?.Context ?? null;
    }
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
    static schema = Object.freeze({
        label: "Rope 2D",
        fields: Object.freeze([
            field({ key: "length", type: "number", min: 1, max: 100000, step: 1, default: 200, unit: "px", description: "Rest length." }),
            field({ key: "segments", type: "number", min: 1, max: 512, step: 1, default: 20, description: "Segments." }),
            field({ key: "stiffness", type: "number", min: 0, max: 1, step: 0.01, default: 0.2, description: "Bending stiffness (0 = limp rope, 1 = stiff cable)." }),
            ...COMMON_FIELDS,
        ]),
    });

    /** @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Rope2D.schema.fields, values);
    }

    /**
     * @param {Record<string, any>|undefined} values
     * @param {Object} [options]
     * @param {number[]} [options.start=[0,0]] - Pinned start (px); move it with `start[0] = …`.
     * @param {number[]|null} [options.end=null] - Pinned end, or null (hangs).
     */
    constructor(values, { start = [0, 0], end = null } = {}) {
        const settings = Rope2D.Resolve(values);
        super(settings);
        this.start = start;
        this.end = end;
        const n = settings.segments + 1, solver = this.solver;
        const b = end ?? [start[0], start[1] + settings.length];
        const points = new Float64Array(n * 3);
        for (let k = 0; k < n; k++) { const t = k / (n - 1); points[k * 3] = start[0] + (b[0] - start[0]) * t; points[k * 3 + 1] = start[1] + (b[1] - start[1]) * t; }
        // Bending compliance from a 0..1 stiffness: 1e-3 (stiff) .. 10 (limp), per pixel-scaled mass.
        const bend = settings.stiffness >= 1 ? 0 : 10 ** (1 - 5 * settings.stiffness);
        const chain = PbdBuild.Chain(solver, points, { mass: 1, radius: settings.radius, bendCompliance: bend });
        const rest = settings.length / (n - 1);
        for (let k = 0; k < n - 1; k++) solver.dRest[chain.stretch + k] = rest;
        for (let c = chain.bend; c < solver.distanceCount; c++) solver.dRest[c] = rest * Math.abs(solver.dJ[c] - solver.dI[c]);
        solver.w[chain.first] = 0;
        this.startAttachment = solver.AddAttachment(chain.first, start[0], start[1], 0);
        this.endAttachment = -1;
        if (end) {
            solver.w[chain.first + n - 1] = 0;
            this.endAttachment = solver.AddAttachment(chain.first + n - 1, end[0], end[1], 0);
        }
        PbdBuild.Tethers(solver, chain.first, n, 1);
        const shapes = solver.beforeStep;
        solver.beforeStep = (h, s) => {
            shapes?.(h, s);
            s.SetAttachmentTarget(this.startAttachment, this.start[0], this.start[1], 0);
            if (this.end && this.endAttachment >= 0) s.SetAttachmentTarget(this.endAttachment, this.end[0], this.end[1], 0);
        };
        this.count = n;
    }

    /**
     * Draws the rope as a polyline.
     * @param {any} target - A CanvasRenderingContext2D, a `Draw` or a `Screen`.
     */
    Draw(target) {
        const context = PbdBody2D.Context(target);
        if (!context) return;
        const x = this.solver.x;
        context.save();
        context.strokeStyle = this.settings.color;
        context.lineWidth = this.settings.lineWidth;
        context.lineJoin = "round";
        context.beginPath();
        context.moveTo(x[0], x[1]);
        for (let k = 1; k < this.count; k++) context.lineTo(x[k * 3], x[k * 3 + 1]);
        context.stroke();
        context.restore();
    }

    /** GameObject hook (draws when the component was given a context: `rope.context = …`). */
    OnDrawn() {
        if (this.context) this.Draw(this.context);
    }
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
    static schema = Object.freeze({
        label: "Cloth 2D",
        fields: Object.freeze([
            field({ key: "width", type: "number", min: 1, max: 100000, step: 1, default: 160, unit: "px", description: "Width." }),
            field({ key: "height", type: "number", min: 1, max: 100000, step: 1, default: 100, unit: "px", description: "Height." }),
            field({ key: "columns", type: "number", min: 1, max: 128, step: 1, default: 16, description: "Cells across." }),
            field({ key: "rows", type: "number", min: 1, max: 128, step: 1, default: 10, description: "Cells down." }),
            field({ key: "pin", type: "select", options: ["top", "topCorners", "none"], default: "top", description: "Pinned particles." }),
            field({ key: "fill", type: "boolean", default: true, description: "Fill the cells (else draw the lines)." }),
            field({ key: "tearing", type: "boolean", default: false, description: "Links tear when stretched past `tearFactor`." }),
            field({ key: "tearFactor", type: "number", min: 1.05, max: 10, step: 0.01, default: 2, description: "Stretch at which a link tears." }),
            ...COMMON_FIELDS,
        ]),
    });

    /** @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Cloth2D.schema.fields, values);
    }

    /**
     * @param {Record<string, any>|undefined} values
     * @param {Object} [options]
     * @param {number[]} [options.origin=[0,0]] - Top-left corner (px); the pins follow it (`origin[0] = …`).
     */
    constructor(values, { origin = [0, 0] } = {}) {
        const settings = Cloth2D.Resolve(values);
        super(settings, { tearFactor: settings.tearing ? settings.tearFactor : 0 });
        this.origin = origin;
        const C = settings.columns + 1, R = settings.rows + 1, solver = this.solver;
        const grid = PbdBuild.Grid(C, R, [0, 0, 0], [settings.width, 0, 0], [0, settings.height, 0]);
        for (let k = 0; k < grid.positions.length; k += 3) { grid.positions[k] += origin[0]; grid.positions[k + 1] += origin[1]; }
        const pinned = v => settings.pin === "top" ? v < C : settings.pin === "topCorners" ? v === 0 || v === C - 1 : false;
        // A flat cloth seen face-on: stretch only along the edges (the diagonals are shear, the
        // opposite corners keep it from folding onto itself).
        this.build = PbdBuild.Cloth(solver, grid.positions, grid.indices, { density: 1e-3, radius: settings.radius, bendCompliance: 0.5, tearable: settings.tearing, pinned });
        this.columns = C; this.rows = R;
        /** @type {number[]} Local offset of each pinned particle from `origin`. */
        const locals = [];
        for (let i = 0; i < this.build.count; i++) {
            const p = this.build.first + i;
            if (solver.w[p] !== 0) continue;
            solver.AddAttachment(p, solver.x[p * 3], solver.x[p * 3 + 1], 0);
            locals.push(solver.x[p * 3] - origin[0], solver.x[p * 3 + 1] - origin[1]);
        }
        this.locals = Float64Array.from(locals);
        if (!settings.tearing) PbdBuild.Tethers(solver, this.build.first, this.build.count, 1.01);
        const shapes = solver.beforeStep;
        solver.beforeStep = (h, s) => {
            shapes?.(h, s);
            for (let a = 0; a < this.locals.length / 2; a++) s.SetAttachmentTarget(a, this.origin[0] + this.locals[a * 2], this.origin[1] + this.locals[a * 2 + 1], 0);
        };
    }

    /**
     * Draws the cloth: filled cells (the triangles left after tearing) or its links.
     * @param {any} target - A CanvasRenderingContext2D, a `Draw` or a `Screen`.
     */
    Draw(target) {
        const context = PbdBody2D.Context(target);
        if (!context) return;
        const s = this.solver, x = s.x, settings = this.settings;
        context.save();
        context.strokeStyle = settings.color;
        context.fillStyle = settings.color;
        context.lineWidth = settings.lineWidth;
        context.beginPath();
        if (settings.fill) {
            const T = this.build.triangles, edges = this.build.edges;
            // A triangle is drawn while none of its edges tore.
            const torn = this.#TornTriangles(edges);
            for (let t = 0; t < T.length / 3; t++) {
                if (torn && torn[t]) continue;
                const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
                context.moveTo(x[a], x[a + 1]); context.lineTo(x[b], x[b + 1]); context.lineTo(x[c], x[c + 1]); context.closePath();
            }
            context.fill();
            context.stroke();
        } else {
            for (let c = 0; c < s.distanceCount; c++) {
                const slot = s.dSlot[c];
                if (s.dKind[slot] !== 0 || s.IsBroken(c)) continue;
                const i = s.dI[slot] * 3, j = s.dJ[slot] * 3;
                context.moveTo(x[i], x[i + 1]); context.lineTo(x[j], x[j + 1]);
            }
            context.stroke();
        }
        context.restore();
    }

    /** 1 per triangle with a torn edge (null when nothing tore). */
    #TornTriangles(edges) {
        if (!this.solver.torn) return null;
        this.torn ??= new Uint8Array(this.build.triangles.length / 3);
        this.torn.fill(0);
        for (let e = 0; e < edges.length / 3; e++) {
            if (!this.solver.IsBroken(edges[e * 3])) continue;
            if (edges[e * 3 + 1] >= 0) this.torn[edges[e * 3 + 1]] = 1;
            if (edges[e * 3 + 2] >= 0) this.torn[edges[e * 3 + 2]] = 1;
        }
        return this.torn;
    }

    /** GameObject hook (draws when the component was given a context: `cloth.context = …`). */
    OnDrawn() {
        if (this.context) this.Draw(this.context);
    }
}
