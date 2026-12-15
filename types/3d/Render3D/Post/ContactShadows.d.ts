/**
 * Checks a `contactShadows` value: `undefined`, `null`, a boolean or an object of CONTACT_SHADOW_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateContactShadows(value: unknown, path: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
/**
 * The settings a renderer keeps: null for `undefined` / `null` / `false` (off), the defaults for
 * `true`, else the object over the defaults. Throws on an invalid value.
 * @param {unknown} value
 * @returns {ContactShadowSettings|null}
 */
export function ResolveContactShadows(value: unknown): ContactShadowSettings | null;
/**
 * The mask pass (full resolution, RGBA8): r the directional light, g / b / a up to three local lights.
 * @param {number} steps
 * @returns {string}
 */
export function ContactShadowFragment(steps: number): string;
/**
 * The GF_CONTACT_SHADOWS form of a lit fragment source (includes expanded, #defines added): the
 * chunk before gfLighting(), and the directional light's shadow multiplied by the mask's r channel
 * (local lights read theirs in GF_LOCAL_SHADOWS). Null when gfLighting() is not there exactly once
 * or its directional term was edited.
 * @param {string} fragment
 * @returns {string|null}
 */
export function ContactShadowLitFragment(fragment: string): string | null;
/**
 * AAA-09 (H7): screen-space contact shadows. Shadow maps miss what is smaller than a texel: a foot
 * on the ground, a pebble on the grass, a cup on a table. Contact shadows march a short ray from
 * every pixel towards the light through the depth of the frame and darken the pixel when something
 * in front of the ray (within `thickness`) covers it.
 *
 * - **Opt-in:** `WebGL3DRenderer({ contactShadows })`, `renderer.contactShadows`,
 *   `settings.render.contactShadows`. Off (the default) nothing runs and nothing is allocated.
 * - **Depth pre-pass, not the previous frame:** the opaque meshes of the view are drawn once more,
 *   depth only, at full resolution (`DEPTH_COMPONENT32F`, the shadow casters' depth programs:
 *   skinning, instancing, wind, foliage and grass cut-outs; with TAA's jitter), so the mask is
 *   ready **before** the colour pass, whose opaque lit programs read it (GF_CONTACT_SHADOWS).
 * - **Mask:** a full-screen pass writes RGBA8: r for the main directional light (with its
 *   `contactShadows`, true by default), g, b, a for up to three local lights with
 *   `contactShadows: true` (the largest on screen). Each march is `steps` samples over `length`
 *   world units (shorter near a local light), jittered per pixel (rotated per frame under TAA),
 *   faded at the screen edges and towards `maxDistance`.
 * - **Only direct light:** the directional term (and its `gfKeyLightColor`) and the local lights'
 *   shadow factor; ambient, hemisphere and IBL are untouched. Transparent meshes do not read it.
 */
/** Defaults of `contactShadows: true` (and of the keys an object leaves out). */
export const CONTACT_SHADOW_DEFAULTS: Readonly<{
    enabled: true;
    length: 0.3;
    thickness: 0.15;
    steps: 12;
    intensity: 1;
    maxDistance: 40;
    localLights: true;
}>;
/** Bounds of `steps`. */
export const CONTACT_MIN_STEPS: 4;
export const CONTACT_MAX_STEPS: 32;
/** Local lights the mask holds at most (its g, b and a channels). */
export const CONTACT_MAX_LOCAL: 3;
/**
 * The contact-shadow settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.contactShadows` and of `WebGL3DRenderer({ contactShadows })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const CONTACT_SHADOW_FIELDS: readonly Readonly<SchemaField>[];
/** The GF_CONTACT_SHADOWS chunk of the lit programs: the mask at this pixel. */
export const CONTACT_LIT_CHUNK: "// GF_CONTACT_SHADOWS (AAA-09): the frame's contact-shadow mask (Post/ContactShadows.js).\nuniform highp sampler2D uContactShadowMap;   // r: directional light, g / b / a: local lights\nfloat gfContactShadow(int channel) {\n    vec4 m = texelFetch(uContactShadowMap, ivec2(gl_FragCoord.xy), 0);\n    return channel == 0 ? m.r : channel == 1 ? m.g : channel == 2 ? m.b : m.a;\n}\n";
/**
 * Contact shadows as the renderer keeps them (`ResolveContactShadows`, `renderer.contactShadows`).
 */
export type ContactShadowSettings = {
    /**
     * - Draw them (false keeps the values for later).
     */
    enabled: boolean;
    /**
     * - World length of each ray.
     */
    length: number;
    /**
     * - Assumed thickness of what the ray passes behind (world units).
     */
    thickness: number;
    /**
     * - Samples per ray (4 … 32).
     */
    steps: number;
    /**
     * - Light removed by a contact shadow (0 … 1).
     */
    intensity: number;
    /**
     * - View distance where they have faded out.
     */
    maxDistance: number;
    /**
     * - Up to three local lights with `contactShadows` get theirs too.
     */
    localLights: boolean;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
