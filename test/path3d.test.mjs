// SC2-01: the canonical Path3D node (spline). Arc length against a high-resolution numeric
// integration, closed-loop continuity, rotation-minimizing frames with no flips, ClosestT accuracy,
// and the cost of SampleAt / ClosestT on a 1 km path. Measured numbers are printed as diagnostics.
import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { SceneComponents, SceneNodeTypes } from "../src/core/index.js";
import { NODE_COMPONENT_SCHEMAS, PATH_COMPONENT, PATH_NODE_TYPE, Path3D, SceneManifest3D } from "../src/3d/index.js";

/** Deterministic PRNG (mulberry32). */
function rng(seed) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a, b) => Math.acos(Math.min(1, Math.max(-1, dot(a, b))));

/** A winding ~1 km race track: `count` points on a perturbed loop with hills. */
function track(count = 48, seed = 7) {
    const random = rng(seed), points = [];
    for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const r = 150 + 30 * Math.sin(3 * a) + 10 * (random() - 0.5);
        points.push({ position: [r * Math.cos(a), 6 * Math.sin(2 * a) + 2 * random(), r * Math.sin(a)], width: 10 + 4 * random(), tilt: 8 * (random() - 0.5) });
    }
    return points;
}

/**
 * Reference length: the chord sum of `n` positions (each exactly on the curve), Richardson-
 * extrapolated from n and 2n (the chord error is O(h^2)).
 */
function referenceLength(path, n = 200000) {
    const chords = count => {
        let total = 0, previous = path.SampleAt(0);
        const point = [0, 0, 0];
        for (let i = 1; i <= count; i++) {
            path.SampleAt(i === count && path.closed ? 1 - 1e-15 : i / count, point);
            total += dist(point, previous);
            previous[0] = point[0]; previous[1] = point[1]; previous[2] = point[2];
        }
        if (path.closed) total += dist(previous, path.SampleAt(0));
        return total;
    };
    const coarse = chords(n / 2), fine = chords(n);
    return fine + (fine - coarse) / 3;
}

/** An independent reference: Simpson's rule on |C'(u)| of a cubic Bézier, 20000 steps. */
function bezierLength(b0, b1, b2, b3, steps = 20000) {
    const speed = u => {
        const v = 1 - u, d = [0, 0, 0];
        for (let c = 0; c < 3; c++) d[c] = 3 * v * v * (b1[c] - b0[c]) + 6 * v * u * (b2[c] - b1[c]) + 3 * u * u * (b3[c] - b2[c]);
        return Math.hypot(...d);
    };
    let sum = speed(0) + speed(1);
    for (let i = 1; i < steps; i++) sum += (i % 2 ? 4 : 2) * speed(i / steps);
    return sum / (3 * steps);
}

test("Path3D is a canonical node with a `Path` component the editor can show", () => {
    assert.equal(PATH_NODE_TYPE, "Path3D");
    assert.equal(PATH_COMPONENT, "Path");
    assert.equal(NODE_COMPONENT_SCHEMAS.Path, Path3D.schema);
    assert.deepEqual(SceneNodeTypes.Components("Path3D"), { Path: {} });
    assert.deepEqual(Path3D.schema.fields.map(field => field.key), ["points", "interpolation", "closed", "width", "frame", "alpha", "samples"]);
    assert.ok(Object.isFrozen(Path3D.schema) && Object.isFrozen(Path3D.schema.fields));
    const resolved = Path3D.Resolve({ interpolation: "nurbs", samples: 9999, width: -3 });
    assert.equal(resolved.interpolation, "catmullRom");
    assert.equal(resolved.samples, 256);
    assert.equal(resolved.width, 0);
    assert.deepEqual(Path3D.Resolve(), SceneComponents.ResolveFields(Path3D.schema.fields, {}));
    // A default node builds a 20 m straight path.
    const path = new Path3D();
    assert.ok(Math.abs(path.Length() - 20) < 1e-9, String(path.Length()));
});

test("Length = numeric integration within 0.1% (Catmull-Rom and Bézier, open and closed)", t => {
    const random = rng(1);
    const cases = [];
    for (const interpolation of ["catmullRom", "bezier"]) {
        for (const closed of [false, true]) {
            const points = [];
            for (let i = 0; i < 9; i++) {
                const point = { position: [random() * 200 - 100, random() * 30, random() * 200 - 100] };
                if (interpolation === "bezier" && i % 3 === 1) point.out = [random() * 40 - 20, random() * 10 - 5, random() * 40 - 20];
                points.push(point);
            }
            cases.push({ name: `${interpolation} ${closed ? "closed" : "open"}`, path: new Path3D({ points, interpolation, closed }) });
        }
    }
    cases.push({ name: "1 km track (closed)", path: new Path3D({ points: track(), closed: true }) });
    let worst = 0;
    for (const { name, path } of cases) {
        const reference = referenceLength(path);
        const error = Math.abs(path.Length() - reference) / reference;
        worst = Math.max(worst, error);
        t.diagnostic(`${name}: Length ${path.Length().toFixed(6)} vs reference ${reference.toFixed(6)}, relative error ${error.toExponential(2)}`);
        assert.ok(error < 1e-3, `${name}: ${error}`);
    }
    // Independent of the arc-length parameterization: one Bézier segment against Simpson's rule.
    const b = [[0, 0, 0], [30, 20, 0], [40, -10, 25], [80, 5, 10]];
    const single = new Path3D({ points: [{ position: b[0], out: b[1] }, { position: b[3], in: [b[2][0] - b[3][0], b[2][1] - b[3][1], b[2][2] - b[3][2]] }], interpolation: "bezier" });
    const simpson = bezierLength(...b);
    const error = Math.abs(single.Length() - simpson) / simpson;
    t.diagnostic(`single Bézier: Length ${single.Length().toFixed(9)} vs Simpson ${simpson.toFixed(9)}, relative error ${error.toExponential(2)}; worst of all ${Math.max(worst, error).toExponential(2)}`);
    assert.ok(error < 1e-6, String(error));
    // A straight line is exact, and t is arc length (uniform steps are uniform distances).
    const line = new Path3D({ points: [[0, 0, 0], [3, 0, 0], [10, 0, 0], [30, 0, 0]] });
    assert.ok(Math.abs(line.Length() - 30) < 1e-9);
    for (let i = 0; i <= 10; i++) assert.ok(Math.abs(line.SampleAt(i / 10)[0] - 3 * i) < 1e-7, String(i));
});

test("t is normalized arc length: SampleAtDistance steps are equal distances", t => {
    const path = new Path3D({ points: track(), closed: true });
    const L = path.Length(), steps = 5000, step = L / steps;
    let worst = 0;
    const a = path.SampleAtDistance(0), b = [0, 0, 0];
    for (let i = 1; i <= steps; i++) {
        path.SampleAtDistance(i * step, b);
        // The chord of a short arc is shorter than it by about L k^2 h^3 / 24: negligible at 0.2 m.
        worst = Math.max(worst, Math.abs(dist(a, b) - step));
        a[0] = b[0]; a[1] = b[1]; a[2] = b[2];
    }
    t.diagnostic(`1 km track, ${steps} steps of ${step.toFixed(4)} m: max |chord - step| = ${worst.toExponential(2)} m`);
    assert.ok(worst < 1e-5, String(worst));
    assert.ok(Math.abs(path.DistanceAt(0.25) - L / 4) < 1e-9);
    assert.ok(Math.abs(path.DistanceAt(1.25) - path.DistanceAt(0.25)) < 1e-9);
});

test("closed: SampleAt(0) = SampleAt(1) bit for bit; position, frame, tilt and width are continuous across the seam", t => {
    for (const interpolation of ["catmullRom", "bezier"]) {
        for (const frame of ["rmf", "up"]) {
            const path = new Path3D({ points: track(), closed: true, interpolation, frame });
            assert.deepEqual(path.SampleAt(1), path.SampleAt(0));
            assert.deepEqual(path.FrameAt(1), path.FrameAt(0));
            const before = path.FrameAt(1 - 1e-9), after = path.FrameAt(0);
            const gap = dist(before.position, after.position);
            const twist = Math.max(angle(before.normal, after.normal), angle(before.tangent, after.tangent), angle(before.binormal, after.binormal));
            t.diagnostic(`${interpolation}/${frame}: seam gap ${gap.toExponential(2)} m, frame angle ${twist.toExponential(2)} rad, tilt ${Math.abs(before.tilt - after.tilt).toExponential(2)}, width ${Math.abs(before.width - after.width).toExponential(2)}`);
            assert.ok(gap < 1e-5, String(gap));
            assert.ok(twist < 1e-6, String(twist));
            assert.ok(Math.abs(before.tilt - after.tilt) < 1e-6 && Math.abs(before.width - after.width) < 1e-6);
        }
    }
    // Wrapping: t outside 0..1 on a loop; clamping on an open path.
    const loop = new Path3D({ points: track(12), closed: true });
    assert.deepEqual(loop.SampleAt(1.3), loop.SampleAt(0.3 + 1 - 1));
    assert.deepEqual(loop.SampleAt(-0.25), loop.SampleAt(0.75));
    const open = new Path3D({ points: track(12) });
    assert.deepEqual(open.SampleAt(1.5), open.SampleAt(1));
    assert.deepEqual(open.SampleAt(-1), open.SampleAt(0));
    assert.deepEqual(open.SampleAt(0), track(12)[0].position);
});

/** Sample `count` frames; measure the largest angle between consecutive frames and the twist rate. */
function frameStats(path, count = 20000) {
    let maxStep = 0, maxTwist = 0, minDot = 1, maxOrtho = 0;
    let previous = path.FrameAt(0);
    const h = path.Length() / count;
    for (let i = 1; i <= count; i++) {
        const frame = path.FrameAt(path.closed && i === count ? 1 - 1e-12 : i / count);
        const step = Math.max(angle(frame.normal, previous.normal), angle(frame.binormal, previous.binormal));
        maxStep = Math.max(maxStep, step);
        minDot = Math.min(minDot, dot(frame.normal, previous.normal));
        // Rotation about the tangent per metre (zero for a rotation-minimizing frame).
        maxTwist = Math.max(maxTwist, Math.abs(dot(frame.normal, previous.binormal)) / h);
        maxOrtho = Math.max(maxOrtho, Math.abs(dot(frame.normal, frame.tangent)), Math.abs(dot(frame.binormal, frame.tangent)), Math.abs(dot(frame.normal, frame.binormal)),
            Math.abs(Math.hypot(...frame.normal) - 1), Math.abs(Math.hypot(...frame.binormal) - 1), Math.abs(Math.hypot(...frame.tangent) - 1));
        previous = frame;
    }
    return { maxStep, maxTwist, minDot, maxOrtho, h };
}

test("rotation-minimizing frames: continuous, orthonormal, no flips on a helix, a vertical loop and a closed track", t => {
    const helix = [];
    for (let i = 0; i <= 72; i++) {
        const a = (i / 24) * Math.PI * 2;  // 3 turns, radius 30, 12 m rise per turn
        helix.push([30 * Math.cos(a), (12 * i) / 24, 30 * Math.sin(a)]);
    }
    const loop = [[-60, 0, 0], [-30, 0, 0], [0, 0, 0]];
    for (let i = 1; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;  // loop-the-loop of radius 15 in the x-y plane, drifting 8 m sideways
        loop.push([15 * Math.sin(a), 15 - 15 * Math.cos(a), (8 * i) / 16]);
    }
    loop.push([0, 0, 8], [30, 0, 8], [60, 0, 8]);
    const cases = [
        ["helix (3 turns)", new Path3D({ points: helix })],
        ["vertical loop", new Path3D({ points: loop })],
        ["closed 1 km track", new Path3D({ points: track().map(p => ({ ...p, tilt: 0 })), closed: true })],
    ];
    for (const [name, path] of cases) {
        const stats = frameStats(path);
        t.diagnostic(`${name}: length ${path.Length().toFixed(2)} m, step ${stats.h.toFixed(4)} m; max angle between consecutive frames ${stats.maxStep.toExponential(2)} rad, min normal.dot ${stats.minDot.toFixed(9)}, twist ${stats.maxTwist.toExponential(2)} rad/m, orthonormality error ${stats.maxOrtho.toExponential(2)}`);
        assert.ok(stats.minDot > 0.99, `${name}: flip (${stats.minDot})`);
        assert.ok(stats.maxStep < 0.01, `${name}: ${stats.maxStep}`);
        assert.ok(stats.maxOrtho < 1e-9, `${name}: ${stats.maxOrtho}`);
        if (name !== "closed 1 km track") assert.ok(stats.maxTwist < 1e-3, `${name}: twist ${stats.maxTwist}`);
    }
    // The loop goes through vertical: its top frame's normal points down (inside the loop).
    const top = cases[1][1].ClosestT([0, 30, 4]);
    const frame = cases[1][1].FrameAt(top);
    assert.ok(frame.normal[1] < -0.9, JSON.stringify(frame.normal));
});

test("frame `up` keeps the normal as close to the world up as the tangent allows (no roll on a climbing turn)", t => {
    const helix = [];
    for (let i = 0; i <= 48; i++) {
        const a = (i / 24) * Math.PI * 2;
        helix.push([30 * Math.cos(a), (6 * i) / 24, 30 * Math.sin(a)]);
    }
    const up = new Path3D({ points: helix, frame: "up" }), rmf = new Path3D({ points: helix });
    let worstUp = 0, worstRmf = 0;
    for (let i = 0; i <= 1000; i++) {
        worstUp = Math.max(worstUp, Math.abs(up.FrameAt(i / 1000).binormal[1]));
        worstRmf = Math.max(worstRmf, Math.abs(rmf.FrameAt(i / 1000).binormal[1]));
    }
    t.diagnostic(`climbing helix: max |binormal.y| up ${worstUp.toExponential(2)}, rmf ${worstRmf.toFixed(4)} (the roll parallel transport accumulates)`);
    assert.ok(worstUp < 1e-9, String(worstUp));
    assert.ok(worstRmf > 0.05);
    assert.ok(frameStats(up).minDot > 0.99);
});

test("tilt rolls the frame about the tangent; width and tilt interpolate between points (C1)", () => {
    const path = new Path3D({ points: [
        { position: [0, 0, 0], tilt: 30, width: 6 }, { position: [0, 0, -50], tilt: 30, width: 6 },
        { position: [0, 0, -100], tilt: 30, width: 6 }, { position: [0, 0, -150], tilt: -10, width: 14 },
    ] });
    const frame = path.FrameAt(1 / 6);
    // Travelling along -z the right is +x; positive tilt leans the normal toward it, the right edge drops.
    assert.ok(Math.abs(frame.tilt - 30) < 1e-9, String(frame.tilt));
    assert.ok(Math.abs(frame.normal[1] - Math.cos(30 * Math.PI / 180)) < 1e-9, JSON.stringify(frame.normal));
    assert.ok(Math.abs(frame.normal[0] - 0.5) < 1e-9 && Math.abs(frame.binormal[1] + 0.5) < 1e-9, JSON.stringify(frame));
    assert.ok(Math.abs(path.WidthAt(1 / 3) - 6) < 1e-9 && Math.abs(path.WidthAt(1) - 14) < 1e-9);
    assert.ok(Math.abs(path.TiltAt(1) + 10) < 1e-9);
    // C1: the width's slope is the same on both sides of the third point.
    const h = 1e-6, m = 2 / 3, left = (path.WidthAt(m) - path.WidthAt(m - h)) / h, right = (path.WidthAt(m + h) - path.WidthAt(m)) / h;
    assert.ok(Math.abs(left - right) < 1e-3 * Math.max(1, Math.abs(left)), `${left} ${right}`);
    // A point without width takes the component's.
    assert.equal(new Path3D({ points: [[0, 0, 0], [5, 0, 0]], width: 3 }).WidthAt(0.5), 3);
});

test("bezier: handles shape the curve, one handle mirrors to the other, none gives the Catmull-Rom tangent", () => {
    const points = [[0, 0, 0], { position: [20, 0, 0], out: [0, 0, -10] }, [40, 0, 0]];
    const path = new Path3D({ points, interpolation: "bezier" });
    const at = path.FrameAt(path.ClosestT([20, 0, 0]));
    assert.ok(dist(at.position, [20, 0, 0]) < 1e-6);
    assert.ok(at.tangent[2] < -0.999, JSON.stringify(at.tangent));  // along the out handle, both sides
    const plain = new Path3D({ points: [[0, 0, 0], [20, 5, 0], [40, 0, 3]], interpolation: "bezier" });
    const cr = new Path3D({ points: [[0, 0, 0], [20, 5, 0], [40, 0, 3]] });
    for (let i = 0; i <= 10; i++) assert.ok(dist(plain.SampleAt(i / 10), cr.SampleAt(i / 10)) < 1e-9);
});

test("ClosestT: global search + refinement within 1e-3 m of a brute-force reference on random points", t => {
    const path = new Path3D({ points: track(), closed: true });
    const L = path.Length();
    // Brute force: 200k samples (5 mm apart) then golden-section refinement on the distance.
    const n = 200000, samples = new Float64Array(n * 3), p = [0, 0, 0];
    for (let i = 0; i < n; i++) { path.SampleAtDistance((i / n) * L, p); samples.set(p, i * 3); }
    const reference = (q, planar) => {
        let best = Infinity, index = 0;
        for (let i = 0; i < n; i++) {
            const dx = samples[i * 3] - q[0], dy = planar ? 0 : samples[i * 3 + 1] - q[1], dz = samples[i * 3 + 2] - q[2];
            const d = dx * dx + dy * dy + dz * dz;
            if (d < best) { best = d; index = i; }
        }
        const f = s => { const x = path.SampleAtDistance(s); return Math.hypot(x[0] - q[0], planar ? 0 : x[1] - q[1], x[2] - q[2]); };
        let a = ((index - 1) / n) * L, b = ((index + 1) / n) * L;
        const g = (Math.sqrt(5) - 1) / 2;
        for (let i = 0; i < 80; i++) {
            const c = b - g * (b - a), d = a + g * (b - a);
            if (f(c) < f(d)) b = d; else a = c;
        }
        const s = (a + b) / 2;
        return { gap: f(s), position: path.SampleAtDistance(s) };
    };
    const random = rng(42);
    let worstGap = 0, worstPosition = 0, worstPlanar = 0;
    for (let i = 0; i < 200; i++) {
        const base = path.SampleAt(random());
        const q = [base[0] + (random() - 0.5) * 60, base[1] + (random() - 0.5) * 20, base[2] + (random() - 0.5) * 60];
        const result = path.Closest(q);
        const ref = reference(q, false);
        worstGap = Math.max(worstGap, result.gap - ref.gap);
        // The point itself (when the closest point is unique: the reference's gap is not tied).
        worstPosition = Math.max(worstPosition, dist(result.position, ref.position));
        assert.ok(Math.abs(dist(path.SampleAt(result.t), result.position)) < 1e-6);
        const planar = path.Closest(q, { planar: true }), refPlanar = reference(q, true);
        worstPlanar = Math.max(worstPlanar, planar.gap - refPlanar.gap);
    }
    t.diagnostic(`200 random points within 30 m of the 1 km track: max (gap - reference gap) ${worstGap.toExponential(2)} m, max |position - reference| ${worstPosition.toExponential(2)} m, planar max gap excess ${worstPlanar.toExponential(2)} m`);
    assert.ok(worstGap < 1e-6, String(worstGap));
    assert.ok(worstPosition < 1e-3, String(worstPosition));
    assert.ok(worstPlanar < 1e-6, String(worstPlanar));
    // A point on the curve maps back to its own t.
    let worstT = 0;
    for (let i = 0; i < 200; i++) {
        const s = random();
        const back = path.ClosestT(path.SampleAt(s));
        let d = Math.abs(back - s) * L;
        d = Math.min(d, L - d);
        worstT = Math.max(worstT, d);
    }
    t.diagnostic(`points on the curve: max |ClosestT(SampleAt(t)) - t| = ${worstT.toExponential(2)} m of arc`);
    assert.ok(worstT < 1e-6, String(worstT));
});

test("ClosestT `near` keeps a tracked point on its own branch where the path passes close to itself", () => {
    // A figure-eight in plan with a bridge: both branches cross over (0, 0) at heights 0 and 8.
    const points = [];
    for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        points.push([100 * Math.sin(a), 4 - 4 * Math.cos(a), 50 * Math.sin(2 * a)]);
    }
    const path = new Path3D({ points, closed: true });
    const crossing = [0, 0, 0];
    // Without a window, planar search may land on either branch; with one, it stays near the hint.
    const t0 = path.ClosestT(crossing);
    assert.ok(path.FrameAt(t0).position[1] < 1);  // nearest in 3D: the low branch
    const high = path.ClosestT(crossing, { planar: true, near: 0.5, range: 30 });
    assert.ok(Math.abs(high - 0.5) < 0.01 && path.FrameAt(high).position[1] > 7, String(high));
    const low = path.ClosestT(crossing, { planar: true, near: 0.02, range: 30 });
    assert.ok((low < 0.01 || low > 0.99) && path.FrameAt(low).position[1] < 1, String(low));
});

test("cost of SampleAt, FrameAt and ClosestT on a 1 km path", t => {
    const path = new Path3D({ points: track(), closed: true });
    const random = rng(3);
    const inputs = Array.from({ length: 4096 }, () => random());
    const queries = inputs.map(v => { const p = path.SampleAt(v); return [p[0] + (random() - 0.5) * 40, p[1] + 2, p[2] + (random() - 0.5) * 40]; });
    const time = (count, run) => {
        for (let i = 0; i < Math.min(count, 2000); i++) run(i);  // warm-up
        const start = performance.now();
        for (let i = 0; i < count; i++) run(i);
        return ((performance.now() - start) * 1000) / count;
    };
    const out = [0, 0, 0], frame = path.FrameAt(0);
    const build = time(50, () => new Path3D({ points: track(), closed: true }));
    const sample = time(200000, i => path.SampleAt(inputs[i & 4095], out));
    const frames = time(100000, i => path.FrameAt(inputs[i & 4095], frame));
    const closest = time(20000, i => path.ClosestT(queries[i & 4095]));
    const near = time(20000, i => path.ClosestT(queries[i & 4095], { near: inputs[i & 4095], range: 50 }));
    t.diagnostic(`1 km track (${path.points.length} points, ${path.segments} segments, Length ${path.Length().toFixed(1)} m): build ${build.toFixed(1)} us, SampleAt ${sample.toFixed(3)} us, FrameAt ${frames.toFixed(3)} us, ClosestT ${closest.toFixed(2)} us (global), ${near.toFixed(2)} us (near, 50 m window)`);
    // Loose bounds (shared CI machines): orders of magnitude, not targets.
    assert.ok(sample < 50 && frames < 100 && closest < 2000, `${sample} ${frames} ${closest}`);
});

test("compact serialization, malformed points, degenerate paths and determinism", () => {
    const values = { points: [[0, 0, 0], { position: [10, 0, 0], tilt: 5 }, { position: [20, 0, 0], width: 8 }, { position: [30, 0, 0], width: 4, out: [1, 0, 0] }, "bad", { position: [1, NaN, 0] }], width: 8, interpolation: "bezier" };
    const path = new Path3D(values);
    assert.equal(path.points.length, 4);
    const json = path.ToJSON();
    assert.deepEqual(json.points, [[0, 0, 0], { position: [10, 0, 0], tilt: 5 }, [20, 0, 0], { position: [30, 0, 0], width: 4, out: [1, 0, 0] }]);
    const again = new Path3D(JSON.parse(JSON.stringify(json)));
    assert.deepEqual(again.ToJSON(), json);
    assert.equal(again.Length(), path.Length());
    for (let i = 0; i <= 20; i++) assert.deepEqual(again.FrameAt(i / 20), path.FrameAt(i / 20));
    // Degenerate: no point, one point, two equal points: no throw, zero length.
    for (const points of [[], [[1, 2, 3]], [[1, 2, 3], [1, 2, 3]]]) {
        for (const closed of [false, true]) {
            const p = new Path3D({ points, closed });
            assert.equal(p.Length(), 0);
            const f = p.FrameAt(0.5);
            assert.ok(f.position.every(Number.isFinite) && f.normal.every(Number.isFinite));
            assert.ok(Number.isFinite(p.ClosestT([5, 5, 5])));
        }
    }
});

test("SceneManifest3D builds a Path3D node's path (and draws nothing for it)", () => {
    const result = SceneManifest3D.BuildObject({ nodeType: "Path3D", name: "Track", components: { Path: { points: track(8), closed: true } } });
    assert.equal(result.meshes.length, 0);
    assert.ok(result.path instanceof Path3D);
    assert.equal(result.path.name, "Track");
    assert.equal(result.path.closed, true);
    assert.equal(result.path.transform, result.root);
});
