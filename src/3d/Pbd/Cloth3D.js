import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { PbdBuild } from "../../core/Pbd/PbdBuild.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { StandardMaterial } from "../Render3D/Material/StandardMaterial.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { PbdBody3D, PBD_COMMON_FIELDS, pbdField } from "./PbdBody3D.js";
import { SkinnedVertices, TransformAnchor } from "./PbdAnchors3D.js";
import { PbdDebugMesh3D } from "./PbdDebugMesh3D.js";
/** @import { PbdAnchor } from "./PbdAnchors3D.js" */
/** @import { PbdClothBuild } from "../../core/Pbd/PbdBuild.js" */

/** The scene component name (`node.components.Cloth`). */
export const CLOTH_COMPONENT = "Cloth";
/** Where a cloth's geometry comes from. */
export const CLOTH_SOURCES = Object.freeze(["grid", "mesh"]);
/** Which particles of a cloth are pinned. */
export const CLOTH_PINS = Object.freeze(["top", "left", "topCorners", "corners", "vertexColor", "none"]);

/**
 * Cloth simulated with XPBD (PHY-01): a flag, a cape, a skirt, a curtain, a hammock. Built from a
 * grid or from any triangle mesh (vertices at the same position are welded into one particle, so
 * UV seams and hard edges do not split it); the edges are stretch constraints, the distance across
 * each interior edge a bending constraint, and the long-range attachments (tethers) keep it from
 * stretching under its own weight.
 *
 * Pins (`pin`): a set of vertices that follow an anchor instead of falling: the node's transform
 * (`attachTo`), a bone of an animated character (`BoneAnchor`), or, for a skinned mesh (a skirt
 * modelled on the character), each vertex's own skinned position (`skinned`). With
 * `pin: "vertexColor"` the red channel of COLOR_0 is a painted weight: ≥ `pinThreshold` pins the
 * vertex, and below it the vertex may move at most `(1 - weight) × maxDistance` from its skinned
 * or anchored position (a motion constraint), so a painted gradient blends from rigid to free.
 *
 * The result is a dynamic mesh (`mesh`, world-space positions and smooth normals, two-sided by
 * default: a back layer with flipped normals so any `StandardMaterial` lights both sides) that casts
 * and receives shadows. Its positions are rewritten each fixed step; WebGL3DRenderer keeps the
 * previous upload for TAA motion vectors, so a moving cloth does not smear.
 *
 * Optional: self-collision (a spatial hash), tearing (edges break past `tearFactor` × their rest
 * length, the triangles along a torn edge disappear).
 *
 * @example
 * const flag = new Cloth3D({ width: 1.5, height: 1, resolution: 24, pin: "left" }, { transform: pole.transform, scene, world });
 * scene.Add(flag.mesh);
 * level.AddEntity(flag); // steps at OnFixedUpdate
 */
export class Cloth3D extends PbdBody3D {
    /** The `Cloth` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Cloth",
        fields: Object.freeze([
            pbdField({ key: "source", type: "select", options: CLOTH_SOURCES, default: "grid", description: "A grid of `width` × `height` metres, or the node's own mesh (welded by position)." }),
            pbdField({ key: "width", type: "number", min: 0.01, max: 100, step: 0.01, default: 1.5, unit: "m", description: "Grid: size along the node's X." }),
            pbdField({ key: "height", type: "number", min: 0.01, max: 100, step: 0.01, default: 1, unit: "m", description: "Grid: size down the node's −Y (vertical) or along its Z (horizontal)." }),
            pbdField({ key: "resolution", type: "number", min: 1, max: 128, step: 1, default: 24, description: "Grid: cells along the longer side." }),
            pbdField({ key: "orientation", type: "select", options: ["vertical", "horizontal"], default: "vertical", description: "Grid: hanging from the node's origin, or lying in its XZ plane." }),
            pbdField({ key: "pin", type: "select", options: CLOTH_PINS, default: "top", description: "Vertices that follow the anchor: the top row, the left column (a flag), corners, the painted weights of COLOR_0's red channel, or none." }),
            pbdField({ key: "pinThreshold", type: "number", min: 0, max: 1, step: 0.01, default: 0.99, description: "Painted weight from which a vertex is pinned." }),
            pbdField({ key: "maxDistance", type: "number", min: 0, max: 10, step: 0.01, default: 0, unit: "m", description: "Painted vertices below the threshold stay within (1 − weight) × this of their anchored position (0 = free)." }),
            pbdField({ key: "attachTo", type: "string", default: "", description: "Node the pins follow (empty: this node)." }),
            pbdField({ key: "bone", type: "string", default: "", description: "Bone of that node's animated model the pins follow (empty: the node's transform)." }),
            pbdField({ key: "density", type: "number", min: 0.001, max: 50, step: 0.01, default: 0.3, unit: "kg/m²", description: "Mass per square metre." }),
            pbdField({ key: "stretchCompliance", type: "number", min: 0, max: 1, step: 0.000001, default: 0, unit: "m/N", description: "Give of the edges (0 = inextensible)." }),
            pbdField({ key: "bendCompliance", type: "number", min: 0, max: 10, step: 0.0001, default: 0.05, unit: "m/N", description: "Give of the bending constraints (larger = softer folds)." }),
            pbdField({ key: "tethers", type: "boolean", default: true, description: "Long-range attachments to the pins (no sagging stretch)." }),
            pbdField({ key: "thickness", type: "number", min: 0.001, max: 0.5, step: 0.001, default: 0.02, unit: "m", description: "Collision radius of the particles." }),
            pbdField({ key: "lift", type: "number", min: 0, max: 5, step: 0.01, default: 0.4, unit: "kg/m³", description: "Aerodynamic pressure on the triangles (½ ρ C)." }),
            pbdField({ key: "selfCollision", type: "boolean", default: false, description: "Particles of the cloth collide with each other (spatial hash)." }),
            pbdField({ key: "selfThickness", type: "number", min: 0.001, max: 0.5, step: 0.001, default: 0.02, unit: "m", description: "Closest two particles may get (self-collision)." }),
            pbdField({ key: "tearing", type: "boolean", default: false, description: "Edges tear when stretched past `tearFactor`." }),
            pbdField({ key: "tearFactor", type: "number", min: 1.05, max: 10, step: 0.01, default: 1.8, description: "Stretch (× rest length) at which an edge tears." }),
            pbdField({ key: "doubleSided", type: "boolean", default: true, description: "Draw a back layer with flipped normals (both sides lit)." }),
            pbdField({ key: "castShadow", type: "boolean", default: true, description: "Casts shadows." }),
            pbdField({ key: "color", type: "color", default: "#b03030", description: "Base colour of the cloth's own material (a grid without a material)." }),
            ...PBD_COMMON_FIELDS.map(field => field.key === "drag" ? pbdField({ ...field, default: 1 }) : field),
        ]),
    });

    /** A `Cloth` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Cloth3D.schema.fields, values);
    }

    /**
     * @param {Record<string, any>|undefined} values - `Cloth` component values (undefined = defaults).
     * @param {Object} [options]
     * @param {any} [options.transform] - The node's transform: places a grid, and the default anchor.
     * @param {any} [options.source] - Source mesh (`source: "mesh"`): a Render3D `Mesh` (its world
     *   transform applied). A skinned one needs `animator`.
     * @param {any} [options.animator] - The `SkeletalAnimator` of a skinned source mesh, or of the
     *   model a `bone` belongs to.
     * @param {PbdAnchor|null} [options.anchor] - What the pins follow (default: `transform`).
     * @param {ArrayLike<number>|null} [options.weights] - Pin weights per source vertex (0..1),
     *   in place of COLOR_0 (with `pin: "vertexColor"`).
     * @param {any} [options.material] - Render material (default: a StandardMaterial of `color`,
     *   or the source mesh's).
     * @param {any} [options.world] - `PhysicsWorld3D`: gravity and colliders.
     * @param {any} [options.scene] - Its wind.
     * @param {boolean} [options.hideSource=true] - Hide the source mesh (the cloth replaces it).
     */
    constructor(values, { transform = null, source = null, animator = null, anchor = null, weights = null, material = null, world = null, scene = null, hideSource = true } = {}) {
        const settings = Cloth3D.Resolve(values);
        super(settings, {
            world, scene,
            solver: { lift: settings.lift, selfCollision: settings.selfCollision, selfThickness: settings.selfThickness, tearFactor: settings.tearing ? settings.tearFactor : 0 },
        });
        this.transform = transform;
        this.source = source;
        this.animator = animator;
        const skinned = settings.source === "mesh" && source?.modelPart?.skin && animator;
        // 1. The source geometry in world space.
        let positions, uvs, indices, colors = null;
        if (settings.source === "mesh") {
            if (!source?.geometry) throw new Error("Cloth3D: `source: \"mesh\"` needs a source mesh.");
            const g = source.geometry;
            indices = g.indices ?? null;
            uvs = g.uvs?.length ? g.uvs : null;
            colors = g.colors ?? null;
            const n = g.vertexCount;
            positions = new Float32Array(n * 3);
            if (skinned) {
                /** Every source vertex's skinned position (skinned source). */
                this.skin = new SkinnedVertices(source, animator, Int32Array.from({ length: n }, (_, i) => i));
                this.skin.Positions(positions);
            } else {
                const m = source.transform?.GetMatrix ? source.transform.GetMatrix() : Mat4.create();
                const p = g.positions;
                for (let i = 0; i < n; i++) {
                    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
                    positions[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
                    positions[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
                    positions[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
                }
            }
            if (hideSource) source.visible = false;
        } else {
            const W = settings.width, H = settings.height, R = settings.resolution;
            const columns = W >= H ? R + 1 : Math.max(2, Math.round((R * W) / H) + 1);
            const rows = W >= H ? Math.max(2, Math.round((R * H) / W) + 1) : R + 1;
            const vertical = settings.orientation === "vertical";
            const grid = PbdBuild.Grid(columns, rows, vertical ? [-W / 2, 0, 0] : [-W / 2, 0, -H / 2], [W, 0, 0], vertical ? [0, -H, 0] : [0, 0, H]);
            const m = transform?.GetMatrix ? transform.GetMatrix() : Mat4.create();
            positions = grid.positions;
            for (let i = 0; i < positions.length; i += 3) {
                const x = positions[i], y = positions[i + 1], z = positions[i + 2];
                positions[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
                positions[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
                positions[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
            }
            uvs = grid.uvs;
            indices = grid.indices;
            /** Grid size in vertices. */
            this.grid = { columns, rows };
        }
        const vertexCount = positions.length / 3;
        // 2. Pin weights per source vertex.
        const weight = new Float32Array(vertexCount);
        const pin = settings.pin;
        if (this.grid) {
            const { columns, rows } = this.grid;
            for (let v = 0; v < vertexCount; v++) {
                const i = v % columns, j = Math.floor(v / columns);
                const corner = (i === 0 || i === columns - 1) && (j === 0 || j === rows - 1);
                weight[v] = pin === "top" ? Number(j === 0) : pin === "left" ? Number(i === 0) : pin === "topCorners" ? Number(j === 0 && (i === 0 || i === columns - 1))
                    : pin === "corners" ? Number(corner) : 0;
            }
        } else if (pin === "vertexColor") {
            const stride = colors ? colors.length / vertexCount : 0;
            for (let v = 0; v < vertexCount; v++) weight[v] = weights ? Number(weights[v]) || 0 : stride ? colors[v * stride] : 0;
        } else if (pin !== "none") {
            // A mesh: the highest vertices (top), the lowest x (left), or the bounding corners.
            let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
            for (let v = 0; v < vertexCount; v++) {
                minY = Math.min(minY, positions[v * 3 + 1]); maxY = Math.max(maxY, positions[v * 3 + 1]);
                minX = Math.min(minX, positions[v * 3]); maxX = Math.max(maxX, positions[v * 3]);
            }
            const ey = (maxY - minY) * 0.01 + 1e-5, ex = (maxX - minX) * 0.01 + 1e-5;
            for (let v = 0; v < vertexCount; v++) {
                const top = positions[v * 3 + 1] >= maxY - ey, left = positions[v * 3] <= minX + ex, right = positions[v * 3] >= maxX - ex;
                weight[v] = pin === "top" ? Number(top) : pin === "left" ? Number(left) : Number(top && (left || right) || (pin === "corners" && positions[v * 3 + 1] <= minY + ey && (left || right)));
            }
        }
        if (weights && pin !== "vertexColor") for (let v = 0; v < vertexCount; v++) weight[v] = Math.max(weight[v], Number(weights[v]) || 0);
        this.weights = weight;
        // 3. The particles and constraints.
        const threshold = settings.pinThreshold;
        const solver = this.solver;
        /** @type {PbdClothBuild} */
        this.build = PbdBuild.Cloth(solver, positions, indices, {
            density: settings.density, stretchCompliance: settings.stretchCompliance, bendCompliance: settings.bendCompliance,
            radius: settings.thickness, tearable: settings.tearing, pinned: v => weight[v] >= threshold,
        });
        const build = this.build;
        // 4. Anchors: pinned particles (kinematic) and motion constraints (painted, below the threshold).
        this.anchor = anchor ?? (transform ? new TransformAnchor(transform) : null);
        /** @type {number[]} Source vertex of each attachment (skinned) — or -1. */
        const attachVertex = [];
        /** @type {number[][]} Local point of each attachment in the anchor's frame. */
        const attachLocal = [];
        const seen = new Uint8Array(build.count);
        for (let v = 0; v < vertexCount; v++) {
            const particle = build.vertexParticle[v], k = particle - build.first;
            if (seen[k]) continue;
            const w = weight[v];
            const pinned = w >= threshold, moving = !pinned && settings.maxDistance > 0 && w > 0;
            if (!pinned && !moving) continue;
            if (!this.skin && !this.anchor) continue;
            seen[k] = 1;
            const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
            solver.AddAttachment(particle, x, y, z, 0, pinned ? 0 : (1 - w) * settings.maxDistance);
            attachVertex.push(v);
            attachLocal.push(this.skin ? [0, 0, 0] : this.anchor.Local([x, y, z]));
        }
        // Pins without an anchor stay where they are (kinematic, no attachment needed).
        this.attachVertex = Int32Array.from(attachVertex);
        this.attachLocal = Float64Array.from(attachLocal.flat());
        if (this.skin) this.skin = new SkinnedVertices(source, animator, this.attachVertex, this.skin.bind);
        /** Attachment targets of this step (scratch). */
        this.attachTargets = new Float64Array(this.attachVertex.length * 3);
        if (settings.tethers) PbdBuild.Tethers(solver, build.first, build.count);
        this.beforeStep.push(() => this.#UpdateAttachments());
        solver.Prepare();
        // 5. The render mesh: the source vertices (seams kept), plus a flipped back layer.
        const layers = settings.doubleSided ? 2 : 1;
        const kept = build.triangleSource.length;
        this.vertexCount = vertexCount;
        this.layers = layers;
        const sourceIndices = indices ?? Uint32Array.from({ length: vertexCount - (vertexCount % 3) }, (_, i) => i);
        /** Source vertex corners of each kept triangle. */
        this.corners = new Int32Array(kept * 3);
        for (let t = 0; t < kept; t++) for (let c = 0; c < 3; c++) this.corners[t * 3 + c] = sourceIndices[build.triangleSource[t] * 3 + c];
        /** 1 = triangle torn away. */
        this.hidden = new Uint8Array(kept);
        const renderUvs = new Float32Array(vertexCount * 2 * layers);
        if (uvs) for (let l = 0; l < layers; l++) renderUvs.set(uvs.subarray ? uvs.subarray(0, vertexCount * 2) : Array.from(uvs).slice(0, vertexCount * 2), l * vertexCount * 2);
        const geometry = new Geometry3D({
            positions: new Float32Array(vertexCount * 3 * layers), normals: new Float32Array(vertexCount * 3 * layers), uvs: renderUvs,
            indices: this.#Indices(),
        });
        /** Interpolated particle positions and normals (scratch). */
        this.particlePositions = new Float64Array(solver.count * 3);
        this.particleNormals = new Float32Array(build.count * 3);
        const surface = material ?? (settings.source === "mesh" && source?.material ? source.material : new StandardMaterial({ albedoColor: settings.color, roughness: 0.85 }));
        /** The cloth's render mesh (world space; add it to the scene). */
        this.mesh = new Mesh({ name: "Cloth", geometry, material: surface, castShadow: settings.castShadow, receiveShadow: true });
        // Start where the anchors are now.
        this.#UpdateAttachments(true);
        solver.Teleport();
        if (settings.debug) this.debugMesh = new PbdDebugMesh3D(solver);
        // Tears are handled after the step that made them (the solver lists only the last step's);
        // the mesh is written once per frame (Sync).
        this.afterStep.push(() => { if (this.solver.brokenCount) this.#Tear(); });
        this.Sync(1);
    }

    /** The index buffer of the visible triangles (front layer, then the flipped back layer). */
    #Indices() {
        const kept = this.hidden.length, layers = this.layers, n = this.vertexCount;
        let visible = 0;
        for (let t = 0; t < kept; t++) if (!this.hidden[t]) visible++;
        const out = new Uint32Array(visible * 3 * layers);
        let o = 0;
        for (let t = 0; t < kept; t++) {
            if (this.hidden[t]) continue;
            const a = this.corners[t * 3], b = this.corners[t * 3 + 1], c = this.corners[t * 3 + 2];
            out[o++] = a; out[o++] = b; out[o++] = c;
            if (layers === 2) { out[visible * 3 + o - 3] = n + a; out[visible * 3 + o - 2] = n + c; out[visible * 3 + o - 1] = n + b; }
        }
        return out;
    }

    /** Sets the attachment targets from the anchor or the skinned pose. @param {boolean} [now=false] - Teleport them. */
    #UpdateAttachments(now = false) {
        const solver = this.solver, count = this.attachVertex.length;
        if (!count) return;
        if (this.skin || this.anchor) {
            const t = this.skin ? this.skin.Positions(this.attachTargets) : /** @type {any} */ (this.anchor).Points(this.attachLocal, count, this.attachTargets);
            for (let a = 0; a < count; a++) {
                solver.SetAttachmentTarget(a, t[a * 3], t[a * 3 + 1], t[a * 3 + 2]);
                if (now) this.#Place(a, t[a * 3], t[a * 3 + 1], t[a * 3 + 2]);
            }
        }
    }

    /** Puts an attachment's particle and target at a point (no sweep). */
    #Place(a, x, y, z) {
        const solver = this.solver, i = solver.aI[a] * 3, o = a * 3;
        if (solver.w[solver.aI[a]] === 0 || solver.aMax[a] === 0) { solver.x[i] = x; solver.x[i + 1] = y; solver.x[i + 2] = z; }
        solver.aTarget[o] = solver.aPrev[o] = x; solver.aTarget[o + 1] = solver.aPrev[o + 1] = y; solver.aTarget[o + 2] = solver.aPrev[o + 2] = z;
    }

    /**
     * Writes the render mesh from the simulation (interpolated by `alpha`), recomputing normals
     * (tears were applied after their step).
     * @param {number} [alpha=1] - 1 = the last fixed step; `solver.alpha` = between the last two.
     */
    Sync(alpha = 1) {
        const solver = this.solver, build = this.build;
        const x = solver.Interpolate(this.particlePositions, alpha);
        PbdBuild.Normals(x, build.triangles, build.first, build.count, this.particleNormals, this.hidden);
        const g = this.mesh.geometry, P = g.positions, N = g.normals, map = build.vertexParticle, n = this.vertexCount, nn = this.particleNormals;
        for (let v = 0; v < n; v++) {
            const p = map[v], o = v * 3, q = p * 3, r = (p - build.first) * 3;
            P[o] = x[q]; P[o + 1] = x[q + 1]; P[o + 2] = x[q + 2];
            N[o] = nn[r]; N[o + 1] = nn[r + 1]; N[o + 2] = nn[r + 2];
        }
        if (this.layers === 2) {
            P.copyWithin(n * 3, 0, n * 3);
            for (let k = 0; k < n * 3; k++) N[n * 3 + k] = -N[k];
        }
        g.MarkUpdated(["positions", "normals"]);
        this.debugMesh?.Update();
        this.dirty = false;
    }

    /** Hides the triangles along the edges that tore this step, and their bends. */
    #Tear() {
        const solver = this.solver, edges = this.build.edges, bends = this.build.bends;
        if (!this.edgeOf) {
            /** Edge of each stretch constraint. */
            this.edgeOf = new Map();
            for (let e = 0; e < edges.length / 3; e++) this.edgeOf.set(edges[e * 3], e);
        }
        let changed = false;
        for (let k = 0; k < solver.brokenCount; k++) {
            const e = this.edgeOf.get(solver.broken[k]);
            if (e === undefined) continue;
            for (const t of [edges[e * 3 + 1], edges[e * 3 + 2]]) if (t >= 0 && !this.hidden[t]) { this.hidden[t] = 1; changed = true; }
            for (let b = 0; b < bends.length; b += 2) if (bends[b + 1] === e) solver.SetBroken(bends[b]);
        }
        solver.brokenCount = 0;
        if (!changed) return;
        // New topology: a new geometry over the same vertex arrays.
        const g = this.mesh.geometry;
        this.mesh.geometry = new Geometry3D({ positions: g.positions, normals: g.normals, uvs: g.uvs, tangents: g.tangents, indices: this.#Indices() });
    }
}
