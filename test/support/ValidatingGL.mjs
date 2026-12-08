/**
 * A WebGL2 stand-in that validates program state the way the browser does and records every
 * error it would report (WebGL "INVALID_OPERATION" console messages):
 *   - useProgram on a deleted program: "attempt to use a deleted object";
 *   - uniform* with a location of another program than the one in use (or none):
 *     "location is not from the associated program";
 *   - draw* with no program in use: "no valid shader program in use".
 * `errors` lists them as "<call>: <message>"; `programsCreated` counts linked programs.
 */
export function ValidatingGL() {
    const errors = [];
    const deleted = new WeakSet();
    let id = 0, current = null, programsCreated = 0;
    const state = { errors, get programsCreated() { return programsCreated; }, get current() { return current; }, drawingBufferWidth: 320, drawingBufferHeight: 180 };
    return new Proxy(state, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            if (key === "createProgram") return () => { programsCreated++; return { id: ++id, kind: key }; };
            if (key.startsWith("create")) return () => ({ id: ++id, kind: key });
            if (key === "deleteProgram") return program => { if (program) deleted.add(program); };
            if (key === "useProgram") return program => {
                if (program && deleted.has(program)) { errors.push("useProgram: attempt to use a deleted object"); return; }
                current = program ?? null;
            };
            if (key === "getShaderParameter" || key === "getProgramParameter") return (_, name) => name === "ACTIVE_UNIFORMS" ? 0 : true;
            if (key === "getUniformLocation") return (program, name) => ({ program, name });
            if (key === "checkFramebufferStatus") return () => "FRAMEBUFFER_COMPLETE";
            if (key === "isContextLost") return () => false;
            if (key.startsWith("uniform")) return location => {
                if (location && location.program !== current) errors.push(`${key}: location is not from the associated program (${location.name})`);
            };
            if (/^draw(Arrays|Elements)/.test(key)) return () => { if (!current) errors.push(`${key}: no valid shader program in use`); };
            return () => null;
        },
    });
}
