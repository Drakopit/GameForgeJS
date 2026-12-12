import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const checkout = process.argv[2];
if (!checkout) {
    console.error("Usage: node examples/arcanist-arena/fetch-assets.mjs <HighlandTactics3D checkout>");
    process.exit(1);
}
// The pinned revision and files live in fixture.json, so the fixture report names what it rendered.
const { assets: pin } = JSON.parse(readFileSync(new URL("./fixture.json", import.meta.url), "utf8"));
const { revision, sources } = pin;
try {
    // Read the pinned objects from a checkout that the operator can already access.
    const assets = sources.map(source => execFileSync("git", [
        "-C", checkout, "show", `${revision}:assets/${source}`,
    ], { maxBuffer: 32 * 1024 * 1024 }));
    const destination = new URL("./assets/", import.meta.url);
    mkdirSync(destination, { recursive: true });
    const files = [];
    for (const [i, source] of sources.entries()) {
        const name = source.split("/").at(-1);
        writeFileSync(new URL(name, destination), assets[i]);
        files.push({ name, source: `assets/${source}`, bytes: assets[i].length,
            sha256: createHash("sha256").update(assets[i]).digest("hex") });
    }
    // Read by the fixture runner (?fixture) to report the staged revision. Ignored like the GLBs.
    writeFileSync(new URL("manifest.json", destination), `${JSON.stringify({
        repository: pin.repository, revision, files,
    }, null, 2)}\n`);
    console.log(`Staged Highland assets at ${fileURLToPath(destination)}`);
} catch (error) {
    console.error(`Cannot read Highland assets at ${revision}. Check the checkout path and fetch the pinned revision.`);
    process.exitCode = 1;
}
