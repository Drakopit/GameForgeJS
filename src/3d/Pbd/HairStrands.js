import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { PbdBuild } from "../../core/Pbd/PbdBuild.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { PbdBody3D, PBD_COMMON_FIELDS, pbdField } from "./PbdBody3D.js";
import { FixedAnchor, TransformAnchor } from "./PbdAnchors3D.js";
import { HairMaterial } from "./HairMaterial.js";
import { PbdDebugMesh3D } from "./PbdDebugMesh3D.js";
/** @import { PbdAnchor } from "./PbdAnchors3D.js" */

/** The scene component name (`node.components.HairStrands`). */
export const HAIR_STRANDS_COMPONENT = "HairStrands";
/** How guide strands are laid out on the head. */
export const HAIR_LAYOUTS = Object.freeze(["scalp", "ponytail", "hang"]);

/** A small deterministic generator (mulberry32). @param {number} seed */
function random(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Hair simulated as guide strands (PHY-01): each guide is a chain of particles rooted on a head
 * (its first two particles follow the head's anchor: a node or a bone such as a skinned
 * character's `Head`), with stretch and bending constraints, optional shape stiffness (each
 * particle softly held at its rest place in the head's frame, weaker towards the tip, so a styled
 * cut keeps its shape) and optional follow-the-leader (`followTheLeader`, DFTL: exact lengths).
 * It collides with a sphere around the head and the physics world's colliders, and moves in the
 * scene's wind.
 *
 * Drawn as ribbons (cards facing away from the head) for the guides and `children` interpolated
 * strands per guide (between the guide and its nearest neighbour, offset in the head's frame and
 * clumped towards the tip), with `HairMaterial`: Kajiya-Kay with two shifted specular lobes, a
 * root-to-tip colour and alpha-tested strand coverage. Positions, normals and tangents (the strand
 * direction) are rewritten once per frame in which a fixed step ran (`OnLateUpdate`), with the
 * ribbons' bounds, so the renderer culls the hair; the UVs are sent once. TAA reads the previous
 * upload. Out of view for `offscreenSleep` seconds (or beyond `simulationDistance`) it stops
 * simulating (`PbdBody3D.Awake`).
 *
 * Layouts (`layout`): `scalp` (guides spread over a spherical cap of `headRadius`, falling around
 * the head), `ponytail` (guides from a tie point behind the head, `tie`) or `hang` (#189: guides
 * hanging straight down from a level disc of `spread` around `tie`, roots staggered a little in
 * height: moss and lichen hanging from a branch, tassels, a strand curtain; the head sphere still
 * collides, so give a branch a small `headRadius`). Custom guides: pass
 * `guides` (polylines in the anchor's frame) to the constructor.
 *
 * @example
 * const hair = new HairStrands({ layout: "ponytail", length: 0.45 }, { anchor: new BoneAnchor(animator, "Head"), scene, world });
 * scene.Add(hair.mesh);
 * level.AddEntity(hair);
 */
export class HairStrands extends PbdBody3D {
    /** The `HairStrands` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Hair Strands",
        fields: Object.freeze([
            pbdField({ key: "layout", type: "select", options: HAIR_LAYOUTS, default: "scalp", description: "Guides over the scalp, a ponytail from a tie point, or hanging straight down from a disc around the tie point (moss from a branch, tassels)." }),
            pbdField({ key: "guides", type: "number", min: 1, max: 512, step: 1, default: 32, description: "Simulated guide strands." }),
            pbdField({ key: "segments", type: "number", min: 2, max: 64, step: 1, default: 10, description: "Segments per guide." }),
            pbdField({ key: "length", type: "number", min: 0.01, max: 5, step: 0.01, default: 0.3, unit: "m", description: "Strand length." }),
            pbdField({ key: "attachTo", type: "string", default: "", description: "Node the roots follow (empty: this node)." }),
            pbdField({ key: "bone", type: "string", default: "", description: "Bone of that node's animated model the roots follow (e.g. Head; empty: the node's transform)." }),
            pbdField({ key: "headRadius", type: "number", min: 0.01, max: 2, step: 0.005, default: 0.11, unit: "m", description: "Radius of the head sphere (scalp roots, collisions)." }),
            pbdField({ key: "center", type: "vec3", default: [0, 0, 0], unit: "m", description: "Head centre in the anchor's frame." }),
            pbdField({ key: "coverage", type: "range", min: 10, max: 180, step: 1, default: 105, unit: "deg", description: "Scalp: polar angle the roots cover from the crown." }),
            pbdField({ key: "tie", type: "vec3", default: [0, 0.04, -0.1], unit: "m", description: "Ponytail and hang: the tie point in the anchor's frame." }),
            pbdField({ key: "spread", type: "number", min: 0, max: 2, step: 0.001, default: 0.02, unit: "m", description: "Ponytail and hang: radius of the bundle at the tie." }),
            pbdField({ key: "mass", type: "number", min: 0.00001, max: 1, step: 0.0001, default: 0.002, unit: "kg", description: "Mass per particle." }),
            pbdField({ key: "stretchCompliance", type: "number", min: 0, max: 1, step: 0.000001, default: 0, unit: "m/N", description: "Give along a strand." }),
            pbdField({ key: "bendCompliance", type: "number", min: 0, max: 10, step: 0.0001, default: 0.02, unit: "m/N", description: "Give of the bending constraints (small = stiff, springy hair)." }),
            pbdField({ key: "shapeCompliance", type: "number", min: 0, max: 10, step: 0.0001, default: 0, unit: "m/N", description: "Pull towards the rest shape in the head's frame (0 = off), weaker towards the tip." }),
            pbdField({ key: "followTheLeader", type: "boolean", default: false, description: "Restore segment lengths from the root each substep (DFTL): exactly inextensible strands." }),
            pbdField({ key: "thickness", type: "number", min: 0.001, max: 0.1, step: 0.001, default: 0.006, unit: "m", description: "Collision radius of the particles." }),
            pbdField({ key: "children", type: "number", min: 0, max: 64, step: 1, default: 6, description: "Interpolated strands drawn per guide." }),
            pbdField({ key: "childSpread", type: "number", min: 0, max: 0.2, step: 0.001, default: 0.012, unit: "m", description: "How far children sit from their guides at the root." }),
            pbdField({ key: "clump", type: "range", min: 0, max: 1, step: 0.01, default: 0.5, description: "How much children gather towards their guide at the tip." }),
            pbdField({ key: "width", type: "number", min: 0.0005, max: 0.2, step: 0.0005, default: 0.012, unit: "m", description: "Ribbon width at the root." }),
            pbdField({ key: "tipWidth", type: "range", min: 0, max: 1, step: 0.01, default: 0.35, description: "Ribbon width at the tip (share of the root's)." }),
            pbdField({ key: "drawGuides", type: "boolean", default: true, description: "Draw the guides as well as the children." }),
            pbdField({ key: "rootColor", type: "color", default: "#2a170c", description: "Colour at the root." }),
            pbdField({ key: "tipColor", type: "color", default: "#6b4526", description: "Colour at the tip." }),
            pbdField({ key: "specular", type: "number", min: 0, max: 4, step: 0.01, default: 0.6, description: "Strength of the Kajiya-Kay highlights." }),
            pbdField({ key: "castShadow", type: "boolean", default: true, description: "Casts shadows." }),
            ...PBD_COMMON_FIELDS.map(field => field.key === "damping" ? pbdField({ ...field, default: 1.5 }) : field.key === "drag" ? pbdField({ ...field, default: 0.6 }) : field),
        ]),
    });

    /** A `HairStrands` component's values over the schema defaults. @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(HairStrands.schema.fields, values);
    }

    /**
     * Guide polylines in the head's frame for a layout.
     * @param {Record<string, any>} settings - Resolved values.
     * @returns {Float64Array[]} One polyline (XYZ per point, `segments + 1` points) per guide.
     */
    static Layout(settings) {
        const n = settings.segments + 1, step = settings.length / settings.segments, R = settings.headRadius, c = settings.center;
        const rand = random(settings.seed * 7919 + 17);
        const guides = [];
        const grow = (root, direction, curl) => {
            const out = new Float64Array(n * 3);
            let [x, y, z] = root, [dx, dy, dz] = direction;
            for (let k = 0; k < n; k++) {
                out[k * 3] = x; out[k * 3 + 1] = y; out[k * 3 + 2] = z;
                // Turn gradually downwards (gravity's rest shape) and around the head.
                const t = Math.min(1, (k + 1) / (n * curl));
                dx *= 1 - t * 0.5; dz *= 1 - t * 0.5; dy = dy * (1 - t) - t;
                const l = Math.hypot(dx, dy, dz) || 1;
                dx /= l; dy /= l; dz /= l;
                // Keep outside the head sphere.
                let px = x + dx * step - c[0], py = y + dy * step - c[1], pz = z + dz * step - c[2];
                const d = Math.hypot(px, py, pz);
                if (d < R * 1.04) { const s = (R * 1.04) / d; px *= s; py *= s; pz *= s; }
                x = px + c[0]; y = py + c[1]; z = pz + c[2];
            }
            return out;
        };
        if (settings.layout === "hang") {
            // Straight down (the rest shape gravity leaves), roots on a level disc around the tie.
            const tie = settings.tie;
            for (let g = 0; g < settings.guides; g++) {
                const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * settings.spread, drop = rand() * settings.spread * 0.3;
                const out = new Float64Array(n * 3);
                for (let k = 0; k < n; k++) {
                    let px = tie[0] + Math.cos(a) * r - c[0], py = tie[1] - drop - k * step - c[1], pz = tie[2] + Math.sin(a) * r - c[2];
                    // Keep outside the head sphere, as the other layouts do (it still collides).
                    const d = Math.hypot(px, py, pz);
                    if (d < R * 1.04) { const f = (R * 1.04) / Math.max(d, 1e-6); px *= f; py *= f; pz *= f; }
                    out[k * 3] = px + c[0]; out[k * 3 + 1] = py + c[1]; out[k * 3 + 2] = pz + c[2];
                }
                guides.push(out);
            }
            return guides;
        }
        if (settings.layout === "ponytail") {
            const tie = settings.tie;
            for (let g = 0; g < settings.guides; g++) {
                const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * settings.spread;
                const root = [tie[0] + Math.cos(a) * r, tie[1] + Math.sin(a) * r, tie[2]];
                const out = [tie[0] - c[0], tie[1] - c[1], tie[2] - c[2]];
                const l = Math.hypot(out[0], out[1], out[2]) || 1;
                guides.push(grow(root, [out[0] / l * 0.6, 0.3, out[2] / l * 0.6 - 0.2], 0.6));
            }
            return guides;
        }
        const cap = (settings.coverage * Math.PI) / 180;
        // A Fibonacci spiral over the cap (y up), leaving the face (+z, low) open.
        let g = 0;
        for (let k = 0; g < settings.guides && k < settings.guides * 4; k++) {
            const u = (k + 0.5) / (settings.guides * 1.6);
            const polar = Math.acos(1 - u * (1 - Math.cos(cap))), azimuth = k * 2.399963229728653;
            if (polar > cap) break;
            const nx = Math.sin(polar) * Math.sin(azimuth), ny = Math.cos(polar), nz = Math.sin(polar) * Math.cos(azimuth);
            if (nz > 0.35 && ny < 0.55) continue; // the face
            guides.push(grow([c[0] + nx * R, c[1] + ny * R, c[2] + nz * R], [nx, ny, nz], 0.35));
            g++;
        }
        return guides;
    }

    /**
     * @param {Record<string, any>|undefined} values - `HairStrands` component values.
     * @param {Object} [options]
     * @param {PbdAnchor|null} [options.anchor] - The head's frame (a `BoneAnchor`, a `TransformAnchor`).
     * @param {any} [options.transform] - Or the head node's transform.
     * @param {Float64Array[]|Array<number[]>|null} [options.guides] - Custom guide polylines (XYZ per point) in the anchor's frame.
     * @param {any} [options.material] - Render material (default: `HairMaterial` from the colours).
     * @param {any} [options.world] - `PhysicsWorld3D`: gravity and colliders.
     * @param {any} [options.scene] - Its wind.
     */
    constructor(values, { anchor = null, transform = null, guides = null, material = null, world = null, scene = null } = {}) {
        const settings = HairStrands.Resolve(values);
        super(settings, { world, scene });
        const solver = this.solver;
        /** The head's frame. */
        this.anchor = anchor ?? (transform ? new TransformAnchor(transform) : new FixedAnchor([0, 0, 0]));
        const local = (guides ?? HairStrands.Layout(settings)).map(points => Float64Array.from(points));
        /** Guide polylines at rest, in the anchor's frame. */
        this.restGuides = local;
        const counts = local.map(points => points.length / 3);
        /** First particle of each guide. */
        this.guideFirst = new Int32Array(local.length);
        this.guideCount = Int32Array.from(counts);
        const world3 = new Float64Array(Math.max(...counts, 2) * 3);
        /** @type {number[]} Local rest point of each attachment (3 each). */
        const attachLocal = [];
        local.forEach((points, g) => {
            this.anchor.Points(points, counts[g], world3);
            const chain = PbdBuild.Chain(solver, world3.subarray(0, counts[g] * 3), {
                mass: settings.mass, radius: settings.thickness, stretchCompliance: settings.stretchCompliance,
                bendCompliance: settings.bendCompliance, bendSpan: 3,
            });
            this.guideFirst[g] = chain.first;
            for (let k = 0; k < counts[g]; k++) {
                const p = chain.first + k, o = k * 3;
                const pinned = k < 2;
                if (pinned) solver.w[p] = 0;
                else if (settings.shapeCompliance <= 0) continue;
                // Root pins, and the shape stiffness: softer towards the tip.
                const along = k / Math.max(1, counts[g] - 1);
                solver.AddAttachment(p, world3[o], world3[o + 1], world3[o + 2], pinned ? 0 : settings.shapeCompliance * (1 + 30 * along * along));
                attachLocal.push(points[o], points[o + 1], points[o + 2]);
            }
            if (settings.followTheLeader) solver.AddChain(chain.first, counts[g]);
        });
        this.attachLocal = Float64Array.from(attachLocal);
        this.attachTargets = new Float64Array(this.attachLocal.length);
        // The head: a sphere following the anchor.
        this.colliders.AddBoneCapsule(this.anchor, null, settings.headRadius * 0.98, { offsetA: settings.center, friction: 0.3 });
        this.beforeStep.push(() => this.#UpdateRoots());
        this.#UpdateRoots();
        solver.Teleport();
        solver.Prepare();
        this.#BuildRender(material);
        if (settings.debug) this.debugMesh = new PbdDebugMesh3D(solver);
        this.Sync(1);
    }

    #UpdateRoots() {
        const count = this.attachLocal.length / 3;
        if (!count) return;
        const t = this.anchor.Points(this.attachLocal, count, this.attachTargets), solver = this.solver;
        for (let a = 0; a < count; a++) {
            solver.SetAttachmentTarget(a, t[a * 3], t[a * 3 + 1], t[a * 3 + 2]);
            const i = solver.aI[a];
            if (solver.w[i] === 0 && !solver.aSeen[a]) { solver.x[i * 3] = t[a * 3]; solver.x[i * 3 + 1] = t[a * 3 + 1]; solver.x[i * 3 + 2] = t[a * 3 + 2]; }
        }
    }

    /** The ribbons: guides (optional) and children, `(points) × 2` vertices each. */
    #BuildRender(material) {
        const s = this.settings, guides = this.restGuides.length, rand = random(s.seed * 104729 + 3);
        const strands = [];
        // Each child: its guide, a neighbour guide (nearest root), the blend and an offset in the head's frame.
        const roots = this.restGuides.map(points => [points[0], points[1], points[2]]);
        for (let g = 0; g < guides; g++) {
            if (s.drawGuides) strands.push({ a: g, b: g, t: 0, offset: [0, 0, 0] });
            let near = g, best = Infinity;
            for (let h = 0; h < guides; h++) {
                if (h === g) continue;
                const d = Math.hypot(roots[h][0] - roots[g][0], roots[h][1] - roots[g][1], roots[h][2] - roots[g][2]);
                if (d < best) { best = d; near = h; }
            }
            for (let k = 0; k < s.children; k++) {
                const angle = rand() * Math.PI * 2, r = Math.sqrt(rand()) * s.childSpread;
                strands.push({ a: g, b: near, t: rand() * 0.5, offset: [Math.cos(angle) * r, (rand() - 0.5) * r, Math.sin(angle) * r] });
            }
        }
        this.strands = strands;
        this.strandA = Int32Array.from(strands.map(item => item.a));
        this.strandB = Int32Array.from(strands.map(item => item.b));
        this.strandT = Float64Array.from(strands.map(item => item.t));
        this.strandOffset = Float64Array.from(strands.flatMap(item => item.offset));
        let vertices = 0, triangles = 0;
        for (const item of strands) { const n = this.guideCount[item.a]; vertices += n * 2; triangles += (n - 1) * 2; }
        const indices = new Uint32Array(triangles * 3), uvs = new Float32Array(vertices * 2);
        let v = 0, o = 0;
        strands.forEach((item, index) => {
            const n = this.guideCount[item.a];
            // u: 2 × strand + 0..1 across (HairMaterial's per-strand shade), v: root to tip.
            for (let k = 0; k < n; k++) {
                uvs[(v + k * 2) * 2] = index * 2; uvs[(v + k * 2) * 2 + 1] = k / (n - 1);
                uvs[(v + k * 2 + 1) * 2] = index * 2 + 1; uvs[(v + k * 2 + 1) * 2 + 1] = k / (n - 1);
                if (k + 1 < n) {
                    const a = v + k * 2;
                    indices.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], o);
                    o += 6;
                }
            }
            v += n * 2;
        });
        const geometry = new Geometry3D({
            positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3), uvs,
            tangents: new Float32Array(vertices * 4), indices,
        });
        this.positions = new Float64Array(this.solver.count * 3);
        /** The hair's render mesh (world space; add it to the scene). */
        this.mesh = new Mesh({
            name: "Hair", geometry, castShadow: s.castShadow,
            material: material ?? HairMaterial({ uRootColor: s.rootColor, uTipColor: s.tipColor, uSpecular: s.specular }),
        });
    }

    /** Writes the ribbons from the simulation. @param {number} [alpha=1] */
    Sync(alpha = 1) {
        const s = this.settings, x = this.solver.Interpolate(this.positions, alpha);
        const g = this.mesh.geometry, P = g.positions, N = g.normals, T = g.tangents;
        const m = this.anchor.Matrix(this.anchor.matrix), c = s.center;
        // The head centre, world.
        const hx = m[0] * c[0] + m[4] * c[1] + m[8] * c[2] + m[12], hy = m[1] * c[0] + m[5] * c[1] + m[9] * c[2] + m[13], hz = m[2] * c[0] + m[6] * c[1] + m[10] * c[2] + m[14];
        const halfRoot = s.width / 2, clump = s.clump;
        // The ribbons' bounds, kept as they are written (the renderer culls the hair with them).
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        let v = 0;
        for (let k = 0; k < this.strandA.length; k++) {
            const a = this.guideFirst[this.strandA[k]], b = this.guideFirst[this.strandB[k]], t = this.strandT[k], n = this.guideCount[this.strandA[k]];
            const nb = this.guideCount[this.strandB[k]];
            const ox = this.strandOffset[k * 3], oy = this.strandOffset[k * 3 + 1], oz = this.strandOffset[k * 3 + 2];
            // The offset turns with the head.
            const wx = m[0] * ox + m[4] * oy + m[8] * oz, wy = m[1] * ox + m[5] * oy + m[9] * oz, wz = m[2] * ox + m[6] * oy + m[10] * oz;
            for (let i = 0; i < n; i++) {
                const along = i / (n - 1), j = Math.min(i, nb - 1), keep = 1 - clump * along;
                const pa = (a + i) * 3, pb = (b + j) * 3;
                const px = x[pa] + (x[pb] - x[pa]) * t + wx * keep, py = x[pa + 1] + (x[pb + 1] - x[pa + 1]) * t + wy * keep, pz = x[pa + 2] + (x[pb + 2] - x[pa + 2]) * t + wz * keep;
                // Strand direction (central differences of the guide).
                const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
                let tx = x[(a + i1) * 3] - x[(a + i0) * 3], ty = x[(a + i1) * 3 + 1] - x[(a + i0) * 3 + 1], tz = x[(a + i1) * 3 + 2] - x[(a + i0) * 3 + 2];
                const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
                tx /= tl; ty /= tl; tz /= tl;
                // Ribbon faces away from the head: side = T × outward, normal = side × T.
                const ex = px - hx, ey = py - hy, ez = pz - hz;
                let sx = ty * ez - tz * ey, sy = tz * ex - tx * ez, sz = tx * ey - ty * ex;
                let sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
                if (sl < 1e-9) { sx = 1; sy = 0; sz = 0; sl = 1; }
                sx /= sl; sy /= sl; sz /= sl;
                const nx = sy * tz - sz * ty, ny = sz * tx - sx * tz, nz = sx * ty - sy * tx;
                const half = halfRoot * (1 - (1 - s.tipWidth) * along);
                const o0 = (v + i * 2) * 3, o1 = o0 + 3;
                P[o0] = px - sx * half; P[o0 + 1] = py - sy * half; P[o0 + 2] = pz - sz * half;
                P[o1] = px + sx * half; P[o1 + 1] = py + sy * half; P[o1 + 2] = pz + sz * half;
                const rx = Math.abs(sx * half), ry = Math.abs(sy * half), rz = Math.abs(sz * half);
                if (px - rx < minX) minX = px - rx; if (px + rx > maxX) maxX = px + rx;
                if (py - ry < minY) minY = py - ry; if (py + ry > maxY) maxY = py + ry;
                if (pz - rz < minZ) minZ = pz - rz; if (pz + rz > maxZ) maxZ = pz + rz;
                N[o0] = N[o1] = nx; N[o0 + 1] = N[o1 + 1] = ny; N[o0 + 2] = N[o1 + 2] = nz;
                const q0 = (v + i * 2) * 4, q1 = q0 + 4;
                T[q0] = T[q1] = tx; T[q0 + 1] = T[q1 + 1] = ty; T[q0 + 2] = T[q1 + 2] = tz; T[q0 + 3] = T[q1 + 3] = 1;
            }
            v += n * 2;
        }
        // The UVs (strand index, root to tip) never change: they are not sent again.
        g.MarkUpdated(["positions", "normals", "tangents"]);
        if (minX <= maxX) g.SetBounds(minX, minY, minZ, maxX, maxY, maxZ);
        this.debugMesh?.Update();
        this.dirty = false;
    }
}
