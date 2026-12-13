// CAN-18: every public export has a declaration in types/. For each package entry point
// (package.json "exports"), the names the runtime module exports must be the names its
// `types` file declares, and every module a public entry re-exports from has its .d.ts at the
// mirrored path (src/X.js -> types/X.d.ts). Zero dependencies: the .d.ts files are read with the
// small export parser below, not with the TypeScript compiler.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// The same stub the CI "Import every package export" step uses (Audio reads window at load).
globalThis.window ??= { AudioContext: null, webkitAudioContext: null, addEventListener() {}, removeEventListener() {} };

const entries = Object.entries(pkg.exports)
    .filter(([, entry]) => typeof entry === "object" && entry?.default?.endsWith(".js"))
    .map(([specifier, entry]) => ({ specifier, source: join(root, entry.default), types: entry.types ? join(root, entry.types) : null }));

const rel = file => relative(root, file).replace(/\\/g, "/");
const mirror = file => join(root, "types", relative(join(root, "src"), file)).replace(/\.js$/, ".d.ts");
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
/** `./X.js` from a .d.ts names `./X.d.ts` (TypeScript keeps the runtime specifier). */
const declarationOf = (from, specifier) => resolve(dirname(from), specifier.replace(/\.js$/, ".d.ts"));

/**
 * The names a .d.ts file exports, following `export { } from` and `export * from`.
 * Value names (class, function, const, enum, ...) and type-only names (type, interface) apart.
 * @returns {{ values: Set<string>, types: Set<string>, missing: string[] }}
 */
function declaredExports(file, seen = new Map()) {
    if (seen.has(file)) return seen.get(file);
    const result = { values: new Set(), types: new Set(), missing: [] };
    seen.set(file, result);
    if (!existsSync(file)) { result.missing.push(rel(file)); return result; }
    const text = stripComments(readFileSync(file, "utf8"));
    const local = { values: new Set(), types: new Set() };
    for (const [, kind, name] of text.matchAll(/^\s*(?:export\s+)?(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(class|function|const|let|var|enum|namespace|type|interface)\s+([A-Za-z_$][\w$]*)/gm)) {
        (kind === "type" || kind === "interface" ? local.types : local.values).add(name);
    }
    for (const [, kind, name] of text.matchAll(/^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(class|function|const|let|var|enum|namespace|type|interface)\s+([A-Za-z_$][\w$]*)/gm)) {
        (kind === "type" || kind === "interface" ? result.types : result.values).add(name);
    }
    for (const [, typeOnly, list, from] of text.matchAll(/export\s+(type\s+)?\{([^}]*)\}\s*(?:from\s*["']([^"']+)["'])?/g)) {
        const target = from ? declaredExports(declarationOf(file, from), seen) : null;
        if (target) result.missing.push(...target.missing);
        for (const item of list.split(",").map(part => part.trim()).filter(Boolean)) {
            const [name, alias = name] = item.replace(/^type\s+/, "").split(/\s+as\s+/).map(part => part.trim());
            const source = target ?? local;
            const isValue = !typeOnly && !/^type\s/.test(item) && source.values.has(name);
            (isValue ? result.values : result.types).add(alias);
        }
    }
    for (const [, name, from] of text.matchAll(/export\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']/g)) {
        result.missing.push(...declaredExports(declarationOf(file, from), seen).missing);
        result.values.add(name);
    }
    for (const [, from] of text.matchAll(/export\s+\*\s+from\s*["']([^"']+)["']/g)) {
        const target = declaredExports(declarationOf(file, from), seen);
        result.missing.push(...target.missing);
        for (const name of target.values) result.values.add(name);
        for (const name of target.types) result.types.add(name);
    }
    return result;
}

/** The modules a runtime file re-exports from (`export { } from`, `export * from`), transitively. */
function reexportedModules(file, seen = new Set()) {
    if (seen.has(file) || !existsSync(file)) return seen;
    seen.add(file);
    const text = stripComments(readFileSync(file, "utf8"));
    for (const [, from] of text.matchAll(/export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*["'](\.[^"']+)["']/g)) reexportedModules(resolve(dirname(file), from), seen);
    return seen;
}

test("types: every package entry point names a types file at the mirrored path", () => {
    assert.ok(entries.length >= 2, "package.json exports entry points");
    for (const { specifier, source, types } of entries) {
        assert.ok(types, `${specifier} has a "types" condition`);
        assert.equal(rel(types), rel(mirror(source)), `${specifier}: types mirror src`);
        assert.ok(existsSync(types), `${specifier}: ${rel(types)} exists`);
    }
});

test("types: every module a public entry point re-exports from has a .d.ts", () => {
    const missing = [];
    for (const { source } of entries) {
        for (const module of reexportedModules(source)) if (!existsSync(mirror(module))) missing.push(`${rel(module)} -> ${rel(mirror(module))}`);
    }
    assert.deepEqual([...new Set(missing)], [], "public modules without a declaration file");
});

for (const { specifier, source, types } of entries) {
    test(`types: ${specifier} declares exactly its runtime exports`, async () => {
        const runtime = Object.keys(await import(pathToFileURL(source).href)).filter(name => name !== "default");
        const declared = declaredExports(types);
        assert.deepEqual([...new Set(declared.missing)], [], "re-exported declaration files exist");
        const undeclared = runtime.filter(name => !declared.values.has(name) && !declared.types.has(name));
        assert.deepEqual(undeclared, [], `exported by ${rel(source)} but not declared in ${rel(types)}`);
        const stale = [...declared.values].filter(name => !runtime.includes(name));
        assert.deepEqual(stale, [], `declared as values in ${rel(types)} but not exported by ${rel(source)}`);
    });
}
