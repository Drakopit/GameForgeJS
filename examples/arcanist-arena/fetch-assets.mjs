import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const checkout = process.argv[2];
if (!checkout) {
    console.error("Usage: node examples/arcanist-arena/fetch-assets.mjs <HighlandTactics3D checkout>");
    process.exit(1);
}
const revision = "b632fcd0aa19266c089ea1e7384efb86eb308a3a";
const sources = [
    "highland-characters/ht_arcanist_f.glb",
    "highland-characters/ht_arcanist_f_staff.glb",
    "kaykit-animations/Rig_Medium_General.glb",
    "kaykit-animations/Rig_Medium_CombatRanged.glb",
];
try {
    // Read the pinned objects from a checkout that the operator can already access.
    const assets = sources.map(source => execFileSync("git", [
        "-C", checkout, "show", `${revision}:assets/${source}`,
    ], { maxBuffer: 32 * 1024 * 1024 }));
    const destination = new URL("./assets/", import.meta.url);
    mkdirSync(destination, { recursive: true });
    for (const [i, source] of sources.entries()) {
        writeFileSync(new URL(source.split("/").at(-1), destination), assets[i]);
    }
    console.log(`Staged Highland assets at ${fileURLToPath(destination)}`);
} catch (error) {
    console.error(`Cannot read Highland assets at ${revision}. Check the checkout path and fetch the pinned revision.`);
    process.exitCode = 1;
}
