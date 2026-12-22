/**
 * The fragment sampler budget of the built-in lit programs (WebGL2 guarantees 16 texture image
 * units per stage: MAX_TEXTURE_IMAGE_UNITS; ANGLE on D3D11 reports exactly 16).
 *
 * `FragmentSamplers` lists the samplers a composed fragment stage declares in its active
 * preprocessor branches (`#ifdef` / `#if defined(...)` / `#else` / `#elif` / `#endif`, with the
 * stage's own `#define`s) and that its code reads, so the renderer can size a program before it
 * links. `ShareAbsentMaterialSamplers` is the lossless packing the renderer applies to a lit
 * program past the budget: the material maps the drawn material does not have (their `uHas*Map`
 * is false, so the program never samples them) stop being samplers of their own and become
 * aliases of `uAlbedoMap`, which every lit program keeps (white when the material has no albedo
 * map). A terrain with no base maps frees 7 units; nothing it draws changes.
 */

/**
 * The material samplers of the built-in lit fragment, in mask bit order: the seven
 * StandardMaterial maps and the planar reflection (`uPlanarMap`, read with `planarReflection` or
 * by a wet material's puddles). Bit 0 (`uAlbedoMap`) is the host the absent ones alias.
 */
export const MATERIAL_SAMPLERS = Object.freeze(["uAlbedoMap", "uNormalMap", "uRoughnessMap", "uAoMap", "uEmissiveMap", "uOrmMap", "uHeightMap", "uPlanarMap"]);
/** A material sampler mask with every map present (no sharing: the program as master built it). */
export const ALL_MATERIAL_SAMPLERS = (1 << MATERIAL_SAMPLERS.length) - 1;
const MATERIAL_FIELDS = Object.freeze(["albedoMap", "normalMap", "roughnessMap", "aoMap", "emissiveMap", "ormMap", "heightMap"]);

/**
 * The material samplers a lit material can read: bit i set when MATERIAL_SAMPLERS[i] may hold
 * one of its textures (the renderer sets `uHas<Map>` exactly for these). `uAlbedoMap` is always
 * set (the host); the planar reflection when the material has `planarReflection` or a puddle mask.
 * @param {object} material - A StandardMaterial (or a subclass: terrain, foliage, water, toon).
 * @returns {number}
 */
export function MaterialSamplerMask(material) {
    let mask = 1;
    for (let i = 1; i < MATERIAL_FIELDS.length; i++) if (material?.[MATERIAL_FIELDS[i]]) mask |= 1 << i;
    if (material?.planarReflection || material?.puddleMask) mask |= 1 << 7;
    return mask;
}

const SAMPLER_DECLARATION = /^\s*uniform\s+(?:(?:lowp|mediump|highp)\s+)?([iu]?sampler(?:2D|3D|Cube|2DArray|2DShadow|2DArrayShadow|CubeShadow))\s+(\w+)\s*(?:\[\s*(\d+)\s*\])?\s*;/;

/** Evaluates a `#if` / `#elif` expression: defined(X), macros, integers, ! && || == != < > <= >= and parentheses. */
function Evaluate(expression, macros) {
    const tokens = expression.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_, a, b) => (macros.has(a ?? b) ? " 1 " : " 0 "))
        .match(/\d+|\w+|&&|\|\||[=!<>]=|[!<>()]/g) ?? [];
    let at = 0;
    const value = token => (/^\d+$/.test(token) ? Number(token) : Number(macros.get(token)) || 0);
    const primary = () => {
        const token = tokens[at++];
        if (token === "!") return primary() ? 0 : 1;
        if (token === "(") { const v = or(); at++; return v; }
        return value(token);
    };
    const compare = () => {
        let left = primary();
        while (/^([=!<>]=|[<>])$/.test(tokens[at] ?? "")) {
            const op = tokens[at++], right = primary();
            left = Number(op === "==" ? left === right : op === "!=" ? left !== right : op === "<" ? left < right
                : op === ">" ? left > right : op === "<=" ? left <= right : left >= right);
        }
        return left;
    };
    const and = () => { let v = compare(); while (tokens[at] === "&&") { at++; const r = compare(); v = v && r ? 1 : 0; } return v; };
    const or = () => { let v = and(); while (tokens[at] === "||") { at++; const r = and(); v = v || r ? 1 : 0; } return v; };
    return or() !== 0;
}

/**
 * The lines of a GLSL stage in its active preprocessor branches (`#define`s applied in order).
 * @param {string} source - A stage with includes expanded.
 * @returns {string[]}
 */
export function ActiveLines(source) {
    return Preprocess(source).lines;
}

function Preprocess(source) {
    const macros = new Map(), stack = [], lines = [];
    let active = true;
    for (const line of String(source ?? "").split("\n")) {
        const directive = /^\s*#\s*(\w+)\s*(.*)$/.exec(line);
        if (!directive) { if (active) lines.push(line); continue; }
        const [, name, rest] = directive;
        const expression = rest.replace(/\/\/.*$/, "").trim();
        if (name === "ifdef" || name === "ifndef" || name === "if") {
            const test = name === "if" ? Evaluate(expression, macros) : macros.has(expression.split(/\s/)[0]) === (name === "ifdef");
            stack.push({ parent: active, taken: test });
            active = active && test;
        } else if (name === "elif") {
            const top = stack.at(-1);
            if (!top) continue;
            const test = !top.taken && Evaluate(expression, macros);
            top.taken ||= test;
            active = top.parent && test;
        } else if (name === "else") {
            const top = stack.at(-1);
            if (!top) continue;
            active = top.parent && !top.taken;
            top.taken = true;
        } else if (name === "endif") {
            active = stack.pop()?.parent ?? true;
        } else if (active && name === "define") {
            const [, macro, value = ""] = /^(\w+)\s*(.*)$/.exec(expression) ?? [];
            if (macro) macros.set(macro, value.trim());
        } else if (active && name === "undef") {
            macros.delete(expression);
        }
    }
    return { lines, macros };
}

/**
 * The top-level functions of a stage (comments removed): name -> bodies (overloads), and the text
 * outside them.
 */
function Functions(text) {
    const functions = new Map();
    let global = "", depth = 0, start = 0, name = null;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === "{") {
            if (depth === 0) {
                const head = /(\w+)\s*\([^()]*\)\s*$/.exec(text.slice(start, i));
                name = head ? head[1] : null;
                global += name ? text.slice(start, start + head.index) : text.slice(start, i + 1);
                start = i + 1;
            }
            depth++;
        } else if (c === "}") {
            depth--;
            if (depth === 0) {
                if (name) (functions.get(name) ?? functions.set(name, []).get(name)).push(text.slice(start, i));
                else global += text.slice(start, i + 1);
                start = i + 1;
                name = null;
            }
        }
    }
    return { functions, global: global + text.slice(start) };
}

/**
 * The samplers of a fragment stage that cost a texture unit: declared in an active branch and read
 * by code the stage runs (main, the functions it calls, global initializers): what the GLSL
 * linker reports as active. Each entry is `{ name, type, units }` (an array of samplers takes one
 * unit per element).
 * @param {string} source - A fragment stage with includes expanded.
 * @returns {{ name: string, type: string, units: number }[]}
 */
export function FragmentSamplers(source) {
    const { lines, macros } = Preprocess(source), declared = new Map(), body = [];
    for (const line of lines) {
        const match = SAMPLER_DECLARATION.exec(line);
        if (match) declared.set(match[2], { name: match[2], type: match[1], units: Number(match[3] ?? 1) });
        else body.push(line);
    }
    const text = body.join("\n").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
    const { functions, global } = Functions(text);
    // Reachable code: main and what it calls (by name; overloads together).
    const reached = new Set(["main"]), queue = ["main"], words = new Set(global.match(/\w+/g) ?? []);
    while (queue.length) {
        for (const code of functions.get(queue.pop()) ?? []) {
            for (const word of code.match(/\w+/g) ?? []) {
                words.add(word);
                if (functions.has(word) && !reached.has(word)) { reached.add(word); queue.push(word); }
            }
        }
    }
    // A macro naming a sampler (ShareAbsentMaterialSamplers' aliases) reads the sampler it names.
    for (const [macro, value] of macros) if (words.has(macro)) words.add(value);
    return [...declared.values()].filter(({ name }) => words.has(name));
}

/**
 * The texture units a fragment stage needs (see FragmentSamplers).
 * @param {string} source - A fragment stage with includes expanded.
 * @returns {number}
 */
export function FragmentSamplerUnits(source) {
    let units = 0;
    for (const sampler of FragmentSamplers(source)) units += sampler.units;
    return units;
}

/**
 * A lit fragment where the material samplers missing from `mask` alias `uAlbedoMap` (one
 * `#define` each, declarations removed; `uAlbedoMap` is declared first, before any read). The
 * program then needs one unit for all of them. Exact for every material with that mask: an absent
 * map's `uHas<Map>` (or `uHasPlanarReflection`) is false, so its texture is never read.
 * Null when nothing is absent or the stage lacks a declaration (a project's own `standard_fs`).
 * @param {string} fragment - A composed lit fragment stage.
 * @param {number} mask - MaterialSamplerMask of the materials that draw with it.
 * @returns {string|null}
 */
export function ShareAbsentMaterialSamplers(fragment, mask) {
    const absent = MATERIAL_SAMPLERS.filter((name, bit) => bit > 0 && !(mask & (1 << bit)));
    if (!absent.length) return null;
    let text = String(fragment ?? "");
    const declaration = name => new RegExp(`^uniform sampler2D ${name};\\n`, "m");
    for (const name of [MATERIAL_SAMPLERS[0], ...absent]) {
        const pattern = declaration(name), match = pattern.exec(text);
        if (!match || pattern.exec(text.slice(match.index + match[0].length))) return null;
        text = text.slice(0, match.index) + text.slice(match.index + match[0].length);
    }
    const precision = /^precision highp float;\n/m.exec(text);
    if (!precision) return null;
    const at = precision.index + precision[0].length;
    const shared = `// Absent material maps share uAlbedoMap's unit (never read: their uHas* flag is false).\nuniform sampler2D ${MATERIAL_SAMPLERS[0]};\n`
        + absent.map(name => `#define ${name} ${MATERIAL_SAMPLERS[0]}\n`).join("");
    return text.slice(0, at) + shared + text.slice(at);
}
