/**
 * MF-04/MF-06: the cut-out depth pre-pass of the colour pass, as two forms of a composed lit program
 * (every variant edit already applied), so the alpha decision is the same source text:
 *
 * - CUTOUT_PREPASS (1): the program stops right after its alpha decision (the plain alpha test, or
 *   FoliageMaterial's coverage / hashed test) and writes depth only. Everything after is dead code.
 * - CUTOUT_EQUAL (2): the same program without the discard; the renderer draws it with depth
 *   EQUAL and no depth write, so only the fragment the pre-pass kept in front is shaded.
 *
 * Both declare `invariant gl_Position`, so the two programs place every vertex at the same depth.
 * Alpha-to-coverage cut-outs (MSAA) are not drawn this way: their coverage is per sample.
 */

export const CUTOUT_PREPASS = 1;
export const CUTOUT_EQUAL = 2;

const PLAIN_TEST = "    if (baseColor.a < uAlphaTest) discard;\n";
const FOLIAGE_TEST = "    baseColor.a = gfFoliageAlpha(baseColor.a, surfaceUv);\n";
const FOLIAGE_DISCARD = "    if (coverage < mix(0.5, gfFoliageThreshold(), clamp(mip - 0.5, 0.0, 1.0))) discard;\n";
const STOP = "    outColor = vec4(0.0);\n    return;\n";

const once = (text, find) => { const at = text.indexOf(find); return at >= 0 && text.indexOf(find, at + 1) < 0 ? at : -1; };

/**
 * The vertex and fragment of a cut-out pass `mode` (CUTOUT_PREPASS / CUTOUT_EQUAL) of a composed lit
 * program, or null when its edit points are not there exactly once.
 * @param {string} vertex
 * @param {string} fragment
 * @param {number} mode
 * @returns {[string, string]|null}
 */
export function CutoutPassSources(vertex, fragment, mode) {
    const main = once(vertex, "\nvoid main()");
    if (main < 0 || vertex.includes("invariant gl_Position")) return null;
    const invariantVertex = vertex.slice(0, main) + "\ninvariant gl_Position;" + vertex.slice(main);
    const foliage = once(fragment, FOLIAGE_TEST);
    if (foliage >= 0) {
        if (mode === CUTOUT_PREPASS) {
            const at = foliage + FOLIAGE_TEST.length;
            return [invariantVertex, fragment.slice(0, at) + STOP + fragment.slice(at)];
        }
        const discard = once(fragment, FOLIAGE_DISCARD);
        if (discard < 0) return null;
        return [invariantVertex, fragment.slice(0, discard) + fragment.slice(discard + FOLIAGE_DISCARD.length)];
    }
    const plain = once(fragment, PLAIN_TEST);
    if (plain < 0) return null;
    if (mode === CUTOUT_PREPASS) {
        const at = plain + PLAIN_TEST.length;
        // Past the #endif that closes GF_ALPHA_TEST.
        const end = fragment.indexOf("#endif\n", at);
        if (end !== at) return null;
        return [invariantVertex, fragment.slice(0, at + 7) + STOP + fragment.slice(at + 7)];
    }
    return [invariantVertex, fragment.slice(0, plain) + fragment.slice(plain + PLAIN_TEST.length)];
}
