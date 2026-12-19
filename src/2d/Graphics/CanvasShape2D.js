/** A scene rectangle, polygon or ellipse, with optional gradient and local detail rectangles. */
export class CanvasShape2D {
    /** Draw an item from SceneDocument.Item in world coordinates. Returns false for non-shapes. */
    static Draw(context, item, time = 0) {
        const shape = item?.canvasShape;
        if (!shape || !["rect", "ellipse", "polygon"].includes(shape.kind)) return false;
        const { x, y, width, height } = item;
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return false;
        context.save();
        try {
            context.translate(x, y);
            const [w, h] = Array.isArray(shape.viewBox) && shape.viewBox.length === 2 &&
                shape.viewBox.every(n => Number.isFinite(n) && n > 0) ? shape.viewBox : [width, height];
            context.scale(width / w, height / h);
            if (Number.isFinite(shape.rotation) && shape.rotation !== 0) {
                context.translate(w / 2, h / 2);
                context.rotate(shape.rotation);
                context.translate(-w / 2, -h / 2);
            }
            if (Number.isFinite(shape.opacity)) context.globalAlpha *= Math.max(0, Math.min(1, shape.opacity));
            let fill = shape.fill;
            if (Array.isArray(shape.stops)) {
                const radial = shape.radial;
                fill = Array.isArray(radial) && radial.length === 4 && radial.every(Number.isFinite) && radial[2] >= 0 && radial[3] > 0
                    ? context.createRadialGradient(radial[0], radial[1], radial[2], radial[0], radial[1], radial[3])
                    : context.createLinearGradient(0, 0, 0, h);
                for (const stop of shape.stops) {
                    if (!Array.isArray(stop) || !Number.isFinite(stop[0]) || stop[0] < 0 || stop[0] > 1 || typeof stop[1] !== "string") continue;
                    try { fill.addColorStop(stop[0], stop[1]); } catch { /* Ignore incomplete colours during editing. */ }
                }
            }
            const rounded = shape.kind === "rect" && Number.isFinite(shape.radius) && shape.radius > 0;
            const path = rounded || shape.kind !== "rect";
            if (rounded) {
                context.beginPath();
                context.roundRect(0, 0, w, h, shape.radius);
            } else if (shape.kind === "polygon") {
                const points = shape.points;
                if (!Array.isArray(points) || points.length < 6 || points.length % 2 || !points.every(Number.isFinite)) return false;
                context.beginPath();
                context.moveTo(points[0], points[1]);
                for (let i = 2; i < points.length; i += 2) context.lineTo(points[i], points[i + 1]);
                context.closePath();
            } else if (shape.kind === "ellipse") {
                const offset = Number.isFinite(shape.angularVelocity) ? time * shape.angularVelocity : 0;
                const from = Number.isFinite(shape.startAngle) ? shape.startAngle : 0;
                const to = Number.isFinite(shape.endAngle) ? shape.endAngle : Math.PI * 2;
                context.beginPath();
                context.ellipse(w / 2, h / 2, w / 2, h / 2, 0, from + offset, to + offset);
            }
            if (fill) {
                context.fillStyle = fill;
                if (path) context.fill();
                else context.fillRect(0, 0, w, h);
            }
            if (shape.stroke) {
                context.strokeStyle = shape.stroke;
                context.lineWidth = shape.lineWidth ?? 1;
                if (path) context.stroke();
                else context.strokeRect(0, 0, w, h);
            }
            for (const [colour, rects] of Object.entries(shape.rects ?? {})) {
                if (!Array.isArray(rects)) continue;
                context.fillStyle = colour;
                for (let i = 0; i + 3 < rects.length; i += 4) {
                    context.fillRect(rects[i], rects[i + 1], rects[i + 2], rects[i + 3]);
                }
            }
            const pattern = shape.checker;
            if (pattern && Number.isFinite(pattern.step) && pattern.step > 0) {
                const step = pattern.step;
                const maxCells = 16384;
                if (Math.ceil(w / step) * Math.ceil(h / step) <= maxCells) {
                    context.fillStyle = pattern.color;
                    for (let row = 0; row * step < h; row++) {
                        for (let x = (1 - row % 2) * step; x < w; x += 2 * step) {
                            const y = row * step;
                            context.fillRect(x, y, Math.min(step, w - x), Math.min(step, h - y));
                        }
                    }
                }
            }
            const grid = shape.grid;
            if (grid && Number.isFinite(grid.step) && grid.step > 0) {
                // Guard interactive edits with tiny fractional cell sizes.
                const maxLines = 4096;
                if ((w + h) / grid.step <= maxLines) {
                    context.strokeStyle = grid.color;
                    context.lineWidth = grid.lineWidth ?? 1;
                    context.beginPath();
                    for (let x = grid.step; x < w; x += grid.step) {
                        context.moveTo(x, 0);
                        context.lineTo(x, h);
                    }
                    for (let y = grid.step; y < h; y += grid.step) {
                        context.moveTo(0, y);
                        context.lineTo(w, y);
                    }
                    context.stroke();
                }
            }
            if (typeof shape.label === "string") {
                context.font = shape.font ?? "14px system-ui";
                context.textBaseline = "middle";
                context.textAlign = "center";
                context.fillStyle = shape.textColor ?? "#fff";
                context.fillText(shape.label, w / 2, h / 2, w);
            }
            return true;
        } finally { context.restore(); }
    }
}
