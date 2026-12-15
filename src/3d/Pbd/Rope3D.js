import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { PbdBuild } from "../../core/Pbd/PbdBuild.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { StandardMaterial } from "../Render3D/Material/StandardMaterial.js";
import { PbdBody3D, PBD_COMMON_FIELDS, pbdField } from "./PbdBody3D.js";
import { FixedAnchor, PbdAnchor, TransformAnchor } from "./PbdAnchors3D.js";
import { PbdTube3D } from "./PbdTube3D.js";
import { PbdDebugMesh3D } from "./PbdDebugMesh3D.js";

/** The scene component name (`node.components.Rope`). */
export const ROPE_COMPONENT = "Rope";

/**
 * @typedef {Object} RopeEnd - What one end of a rope is tied to.
 * @property {PbdAnchor|null} [anchor] - A frame it follows (a node, a bone; `TransformAnchor`, `BoneAnchor`).
 * @property {any} [body] - A `PhysicsWorld3D` body record: the end follows its transform and, if it
 *   is a dynamic rigid body, the rope pulls it (`pullBodies`).
 * @property {number[]} [offset=[0,0,0]] - The point in the anchor's / body's frame.
 * @property {number[]} [position] - A fixed world point (no anchor or body).
 */

/**
 * A rope, chain or cable simulated with XPBD (PHY-01): a chain of particles with stretch and
 * bending constraints, rendered as a tube. Either end may be tied to a node, a bone, a fixed point
 * or a rigid body of the physics world, which the rope then pulls (`pullBodies`: during the rope's
 * step the end particle carries the body's mass and velocity, and the velocity change the rope's
 * constraints give it goes back to the body as an impulse); a free end hangs. It
 * collides with the world's colliders (particles of `radius`) and moves in the scene's wind.
 *
 * @example
 * const rope = new Rope3D({ length: 4, segments: 32 }, { start: { anchor: new TransformAnchor(post.transform) }, end: { body: crate }, world, scene });
 * scene.Add(rope.mesh);
 * level.AddEntity(rope);
 */
export class Rope3D extends PbdBody3D {
    /** The `Rope` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Rope",
        fields: Object.freeze([
            pbdField({ key: "length", type: "number", min: 0.01, max: 1000, step: 0.01, default: 3, unit: "m", description: "Rest length (0 below the distance between the ends: it starts taut)." }),
            pbdField({ key: "segments", type: "number", min: 1, max: 512, step: 1, default: 24, description: "Segments (particles − 1)." }),
            pbdField({ key: "radius", type: "number", min: 0.001, max: 1, step: 0.001, default: 0.015, unit: "m", description: "Thickness (drawing and collisions)." }),
            pbdField({ key: "mass", type: "number", min: 0.001, max: 1000, step: 0.01, default: 0.2, unit: "kg/m", description: "Mass per metre." }),
            pbdField({ key: "stretchCompliance", type: "number", min: 0, max: 1, step: 0.000001, default: 0, unit: "m/N", description: "Give along the rope (0 = inextensible, larger = elastic)." }),
            pbdField({ key: "bendCompliance", type: "number", min: 0, max: 10, step: 0.0001, default: 0.5, unit: "m/N", description: "Give of the bending constraints (small = stiff cable)." }),
            pbdField({ key: "start", type: "string", default: "", description: "Node the start is tied to (empty: this node)." }),
            pbdField({ key: "startOffset", type: "vec3", default: [0, 0, 0], unit: "m", description: "Point of the start in that node's frame." }),
            pbdField({ key: "end", type: "string", default: "", description: "Node the end is tied to (empty: the end hangs free)." }),
            pbdField({ key: "endOffset", type: "vec3", default: [0, 0, 0], unit: "m", description: "Point of the end in its node's frame." }),
            pbdField({ key: "pullBodies", type: "boolean", default: true, description: "A dynamic rigid body an end is tied to is pulled by the rope's tension." }),
            pbdField({ key: "sides", type: "number", min: 3, max: 32, step: 1, default: 8, description: "Vertices around the tube." }),
            pbdField({ key: "color", type: "color", default: "#8a6a44", description: "Base colour of the rope's own material." }),
            pbdField({ key: "castShadow", type: "boolean", default: true, description: "Casts shadows." }),
            ...PBD_COMMON_FIELDS,
        ]),
    });

    /** A `Rope` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Rope3D.schema.fields, values);
    }

    /**
     * @param {Record<string, any>|undefined} values - `Rope` component values.
     * @param {Object} [options]
     * @param {RopeEnd} [options.start] - The start (default: the world origin).
     * @param {RopeEnd|null} [options.end] - The end (null: free, hanging below the start).
     * @param {any} [options.material] - Render material (default: a StandardMaterial of `color`).
     * @param {any} [options.world] - `PhysicsWorld3D`: gravity, colliders, bodies to pull.
     * @param {any} [options.scene] - Its wind.
     */
    constructor(values, { start = {}, end = null, material = null, world = null, scene = null } = {}) {
        const settings = Rope3D.Resolve(values);
        super(settings, { world, scene });
        const solver = this.solver;
        /** @type {Array<{ anchor: PbdAnchor, body: any, local: number[], attachment: number, particle: number, tension: Float64Array, start: Float64Array }>} */
        this.ends = [];
        const resolve = spec => {
            if (!spec) return null;
            const offset = spec.offset ?? [0, 0, 0];
            if (spec.body) return { anchor: new TransformAnchor(spec.body.object?.transform ?? spec.body.object), body: spec.body, offset };
            if (spec.anchor) return { anchor: spec.anchor, body: null, offset };
            return { anchor: new FixedAnchor(spec.position ?? [0, 0, 0]), body: null, offset: [0, 0, 0] };
        };
        const a = resolve(start) ?? { anchor: new FixedAnchor([0, 0, 0]), body: null, offset: [0, 0, 0] };
        const b = resolve(end);
        const pa = [0, 0, 0], pb = [0, 0, 0];
        a.anchor.Point(a.offset, pa, 0);
        if (b) b.anchor.Point(b.offset, pb, 0);
        const span = b ? Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) : 0;
        const length = Math.max(settings.length, span, 1e-3);
        if (!b) { pb[0] = pa[0]; pb[1] = pa[1] - length; pb[2] = pa[2]; }
        const n = Math.max(2, settings.segments + 1);
        const points = Rope3D.InitialShape(pa, pb, length, n);
        const build = PbdBuild.Chain(solver, points, {
            mass: (settings.mass * length) / n, radius: settings.radius,
            stretchCompliance: settings.stretchCompliance, bendCompliance: settings.bendCompliance,
        });
        // The solver keeps the rest lengths of the shape: set them to length / segments.
        const segment = length / (n - 1);
        for (let k = 0; k < n - 1; k++) solver.dRest[solver.dSlot[build.stretch + k]] = segment;
        for (let c = build.bend; c < solver.distanceCount; c++) {
            const slot = solver.dSlot[c], span2 = Math.abs(solver.dJ[slot] - solver.dI[slot]);
            solver.dRest[slot] = segment * span2;
        }
        this.first = build.first;
        this.count = n;
        for (const [spec, particle] of [[a, build.first], [b, build.first + n - 1]]) {
            if (!spec) continue;
            const pull = Boolean(spec.body?.rigidbody && !spec.body.rigidbody.isKinematic && settings.pullBodies);
            const x = solver.x, o = particle * 3;
            // A pulled body is the end particle itself during the rope's step (its mass, its
            // velocity); the velocity the rope's constraints give it goes back to the body.
            // Anything else pins the end (kinematic attachment).
            if (pull) solver.w[particle] = 1 / Math.max(1e-6, spec.body.rigidbody.mass);
            else solver.w[particle] = 0;
            const attachment = pull ? -1 : solver.AddAttachment(particle, x[o], x[o + 1], x[o + 2], 0);
            this.ends.push({ anchor: spec.anchor, body: pull ? spec.body : null, local: spec.offset, attachment, particle, tension: new Float64Array(3), start: new Float64Array(3) });
        }
        // The bodies the rope is tied to do not collide with it.
        const tied = new Set([start?.body, end?.body].filter(Boolean));
        if (tied.size) this.colliders.filter = body => !tied.has(body);
        if (this.ends.length) PbdBuild.Tethers(solver, build.first, n, 1.0);
        this.beforeStep.push(() => this.#UpdateEnds());
        this.afterStep.push(() => this.#PushBodies());
        this.#UpdateEnds();
        for (const end of this.ends) {
            if (end.attachment < 0) continue;
            const o = end.attachment * 3;
            solver.aPrev[o] = solver.aTarget[o]; solver.aPrev[o + 1] = solver.aTarget[o + 1]; solver.aPrev[o + 2] = solver.aTarget[o + 2];
        }
        solver.Prepare();
        /** Interpolated positions (scratch). */
        this.positions = new Float64Array(solver.count * 3);
        /** The tube drawn around the rope. */
        this.tube = new PbdTube3D([n], { sides: settings.sides, radius: settings.radius });
        /** The rope's render mesh (world space; add it to the scene). */
        this.mesh = new Mesh({ name: "Rope", geometry: this.tube.geometry, material: material ?? new StandardMaterial({ albedoColor: settings.color, roughness: 0.9 }), castShadow: settings.castShadow, frustumCulled: false });
        if (settings.debug) this.debugMesh = new PbdDebugMesh3D(solver);
        this.Sync(1);
    }

    /**
     * Points of a rope of `length` hung between a and b: a parabolic sag in the vertical plane
     * through both ends (scaled so the arc length is `length`), or straight when taut.
     * @param {number[]} a @param {number[]} b @param {number} length @param {number} n - Points.
     * @returns {Float64Array}
     */
    static InitialShape(a, b, length, n) {
        const out = new Float64Array(n * 3);
        const span = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const arc = sag => {
            let total = 0, px = a[0], py = a[1], pz = a[2];
            for (let k = 1; k < 64; k++) {
                const t = k / 63, dip = 4 * sag * t * (1 - t);
                const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t - dip, z = a[2] + (b[2] - a[2]) * t;
                total += Math.hypot(x - px, y - py, z - pz); px = x; py = y; pz = z;
            }
            return total;
        };
        let lo = 0, hi = length;
        if (length > span * (1 + 1e-6)) for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (arc(mid) < length) lo = mid; else hi = mid; }
        else hi = lo = 0;
        const sag = (lo + hi) / 2;
        for (let k = 0; k < n; k++) {
            const t = k / (n - 1), dip = 4 * sag * t * (1 - t);
            out[k * 3] = a[0] + (b[0] - a[0]) * t; out[k * 3 + 1] = a[1] + (b[1] - a[1]) * t - dip; out[k * 3 + 2] = a[2] + (b[2] - a[2]) * t;
        }
        return out;
    }

    /** Ends follow their anchors; a pulled body's end takes its point and velocity. */
    #UpdateEnds() {
        const solver = this.solver, s = SCRATCH;
        for (const end of this.ends) {
            end.anchor.Point(end.local, s, 0);
            if (end.attachment >= 0) { solver.SetAttachmentTarget(end.attachment, s[0], s[1], s[2]); continue; }
            const rb = end.body.rigidbody, o = end.particle * 3, v = rb.velocity;
            let vx = v[0], vy = v[1], vz = v[2];
            if (rb.rotates) {
                // v + w × (p − centre of mass)
                const w = rb.angularVelocity, c = rb.worldCenterOfMass;
                const rx = s[0] - c[0], ry = s[1] - c[1], rz = s[2] - c[2];
                vx += w[1] * rz - w[2] * ry; vy += w[2] * rx - w[0] * rz; vz += w[0] * ry - w[1] * rx;
            }
            solver.x[o] = s[0]; solver.x[o + 1] = s[1]; solver.x[o + 2] = s[2];
            solver.v[o] = vx; solver.v[o + 1] = vy; solver.v[o + 2] = vz;
            end.start[0] = vx; end.start[1] = vy; end.start[2] = vz;
        }
    }

    /** The velocity change the rope gave a pulled body's end (beyond gravity) goes to the body as an impulse. */
    #PushBodies() {
        const solver = this.solver, h = solver.fixedStep, g = solver.gravity;
        for (const end of this.ends) {
            if (end.attachment >= 0 || !this.enabled) continue;
            const rb = end.body.rigidbody, o = end.particle * 3, m = rb.mass;
            for (let c = 0; c < 3; c++) {
                const dv = solver.v[o + c] - end.start[c] - g[c] * h;
                end.tension[c] = (m * dv) / h;
                IMPULSE[c] = m * dv;
                POINT[c] = solver.x[o + c];
            }
            if (rb.rotates && typeof rb.AddImpulseAtPosition === "function") rb.AddImpulseAtPosition(IMPULSE, POINT);
            else for (let c = 0; c < 3; c++) rb.velocity[c] += IMPULSE[c] / m;
        }
    }

    /** The force the rope exerted on each pulled rigid body during the last step (N, world). @returns {number[][]} */
    get tensions() {
        return this.ends.filter(end => end.body).map(end => Array.from(end.tension));
    }

    /** Writes the tube from the simulation. @param {number} [alpha=1] */
    Sync(alpha = 1) {
        const x = this.solver.Interpolate(this.positions, alpha);
        this.tube.Update(this.first ? x.subarray(this.first * 3, (this.first + this.count) * 3) : x);
        this.debugMesh?.Update();
        this.dirty = false;
    }
}

const SCRATCH = new Float64Array(3);
/** Scratch impulse and point handed to a body (`Rigidbody3D` reads them at once). */
const IMPULSE = [0, 0, 0], POINT = [0, 0, 0];
