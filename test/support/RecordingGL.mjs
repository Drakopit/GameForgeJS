/**
 * A WebGL2 stand-in for renderer tests: every call succeeds; uniform uploads are counted by name,
 * the last value of each uniform is kept, and draw calls are logged in order.
 */
export function RecordingGL() {
    const uploads = new Map(), values = new Map(), draws = [];
    let id = 0, program = null;
    return new Proxy({ uploads, values, draws, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            if (key.startsWith("create")) return () => ({ id: ++id, kind: key });
            if (key === "useProgram") return p => { program = p; };
            if (key === "getShaderParameter" || key === "getProgramParameter") return (_, name) => name === "ACTIVE_UNIFORMS" ? 0 : true;
            if (key === "getUniformLocation") return (_, name) => ({ name });
            if (key === "checkFramebufferStatus") return () => "FRAMEBUFFER_COMPLETE";
            if (key.startsWith("uniform")) return (location, ...args) => {
                if (!location) return;
                uploads.set(location.name, (uploads.get(location.name) ?? 0) + 1);
                values.set(location.name, args.length === 1 ? args[0] : args.at(-1));
            };
            if (key.startsWith("draw")) return () => draws.push({ call: key, program });
            return () => null;
        },
    });
}
