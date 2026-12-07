// Shared fakes for the UI tests: a recording 2D context and drawable images (no DOM).

/** A loaded image of a size (what drawImage needs). */
export function fakeImage(width, height, name = "image") {
    return { name, width, height, naturalWidth: width, naturalHeight: height, complete: true };
}

/** A 2D context that records every call; `measureText` is 6 units per character. */
export function fakeContext(width = 960, height = 540, ratio = 1) {
    const calls = [];
    const canvas = {
        width: width * ratio, height: height * ratio, gameforgeRatio: ratio, listeners: {},
        addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
        removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter(item => item !== fn); },
        getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    };
    const ctx = {
        canvas, calls, fillStyle: "", strokeStyle: "", font: "", textAlign: "start", textBaseline: "alphabetic", lineWidth: 1, lineJoin: "miter",
        imageSmoothingEnabled: false, globalCompositeOperation: "source-over", shadowColor: "", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
        measureText: text => ({ width: String(text).length * 6 }),
    };
    const stack = [];
    const state = () => ({ fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, font: ctx.font, textAlign: ctx.textAlign, textBaseline: ctx.textBaseline, imageSmoothingEnabled: ctx.imageSmoothingEnabled, globalCompositeOperation: ctx.globalCompositeOperation, lineWidth: ctx.lineWidth, shadowColor: ctx.shadowColor });
    for (const name of ["setTransform", "beginPath", "rect", "roundRect", "ellipse", "fill", "stroke", "clip", "clearRect", "fillRect", "strokeRect"]) {
        ctx[name] = (...args) => calls.push([name, ...args]);
    }
    ctx.save = () => { stack.push(state()); calls.push(["save"]); };
    ctx.restore = () => { Object.assign(ctx, stack.pop() ?? {}); calls.push(["restore"]); };
    ctx.drawImage = (image, ...args) => calls.push(["drawImage", image?.name ?? image, ...args, { smoothing: ctx.imageSmoothingEnabled }]);
    ctx.fillText = (text, x, y, maxWidth) => calls.push(["fillText", text, x, y, maxWidth, ctx.font, ctx.fillStyle, ctx.textAlign]);
    ctx.strokeText = (text, x, y, maxWidth) => calls.push(["strokeText", text, x, y, maxWidth, ctx.strokeStyle, ctx.lineWidth]);
    return ctx;
}

/** Only the drawImage calls, without the smoothing note. */
export function drawImages(ctx) {
    return ctx.calls.filter(call => call[0] === "drawImage").map(call => call.slice(1, 10));
}
