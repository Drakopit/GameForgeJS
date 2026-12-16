// SC1-05: the canonical schema of a scene `Material` (standard, toon, surface, water), the one an
// editor builds the material inspector from. Its defaults are the classes' own, so a scene written
// with them draws exactly as one without them. Also the fields it brought to the classes:
// `wetness` (GF_WET on ggx standard materials), `emissiveIntensity` and water `planarReflection`.
import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../src/3d/index.js";
import {
    MaterialSchema, MATERIAL_TYPES, MATERIAL_SLOT_COLOR_SPACES, SceneManifest3D,
    StandardMaterial, ToonMaterial, SurfaceMaterial, WaterMaterial, FoliageMaterial,
} from "../src/3d/index.js";
import { WET_EDIT, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { LEGACY_TEXTURED, MaterialFrames, MaterialScene, Resolver } from "./support/MaterialScene.mjs";

const CLASSES = { standard: StandardMaterial, toon: ToonMaterial, surface: SurfaceMaterial, water: WaterMaterial, foliage: FoliageMaterial };
const FIELD_TYPES = ["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "json", "image"];
/** Keys `SceneManifest3D` reads around the class (SC1-04), not constructor options. */
const SCENE_KEYS = ["type", "colorSpace", "anisotropy", "import"];
/** Options toon and water accept through StandardMaterial but ignore: they keep their own lighting. */
const OWN_LIGHTING = ["brdf", "ormOcclusion", "wetness", "wetResponse", "puddleMask", "puddleScale", "puddleRipples", "puddleRippleScale", "interior"];
/** SC2-10: puddles are GF_WET's; a surface material draws its own wet look (it has wetness and wetResponse). */
const NO_PUDDLES = ["puddleMask", "puddleScale", "puddleRipples", "puddleRippleScale", "interior"];
/** AAA-04: foliage moves in the scene's wind (not StandardMaterial's `wind` sway) and has no wet look. */
const FOLIAGE_IGNORED = ["wind", "wetness", "wetResponse", "puddleMask", "puddleScale", "puddleRipples", "puddleRippleScale", "interior"];

/** The option names a constructor destructures (`constructor({ a = 1, b = 2, ...rest } = {})`). */
function constructorOptions(Class) {
    const source = Class.toString();
    const start = source.indexOf("constructor({");
    assert.ok(start >= 0, `${Class.name} has a destructured constructor`);
    let depth = 0, end = start + "constructor(".length;
    for (; end < source.length; end++) {
        if ("{[(".includes(source[end])) depth++;
        else if ("}])".includes(source[end]) && --depth === 0) break;
    }
    const body = source.slice(start + "constructor({".length, end);
    const names = [];
    let level = 0, token = "";
    for (const char of body + ",") {
        if ("{[(".includes(char)) level++;
        else if ("}])".includes(char)) level--;
        if (char === "," && level === 0) {
            const name = token.trim().split("=")[0].trim();
            if (name && !name.startsWith("...")) names.push(name);
            token = "";
        } else token += char;
    }
    return names;
}

/** A class's options: its own plus StandardMaterial's (subclasses pass `...options` to it). */
const optionsOf = Class => [...new Set([...constructorOptions(Class), ...(Class === StandardMaterial ? [] : constructorOptions(StandardMaterial))])];
const snapshot = material => JSON.parse(JSON.stringify(material));
const create = values => SceneManifest3D.CreateMaterial(values, Resolver(engine.Texture));

test("material schema: one field list per type, every field typed, ranged, defaulted and described", () => {
    assert.deepEqual(MaterialSchema.Types(), [...MATERIAL_TYPES]);
    assert.deepEqual(MATERIAL_TYPES, ["standard", "toon", "surface", "water", "foliage"]);
    assert.equal(MaterialSchema.COMPONENT, "Material");
    for (const type of MATERIAL_TYPES) {
        const fields = MaterialSchema.Fields(type);
        assert.equal(fields[0].key, "type", `${type}: the type select comes first`);
        assert.deepEqual(fields[0].options, MATERIAL_TYPES);
        assert.equal(new Set(fields.map(item => item.key)).size, fields.length, `${type}: keys are unique`);
        for (const item of fields) {
            const where = `${type}.${item.key}`;
            assert.ok(FIELD_TYPES.includes(item.type), `${where}: known field type ${item.type}`);
            assert.ok(typeof item.description === "string" && item.description.length > 8, `${where}: described`);
            assert.ok("default" in item, `${where}: has a default`);
            if (item.type === "number" || item.type === "range") {
                assert.equal(typeof item.min, "number", `${where}: has a minimum`);
                assert.ok(item.default >= item.min && item.default <= (item.max ?? Infinity), `${where}: default within range`);
            }
            if (item.type === "range") assert.equal(typeof item.max, "number", `${where}: a slider has a maximum`);
            if (item.type === "select") assert.ok(item.options.includes(item.default), `${where}: default is an option`);
            if (item.type === "color") assert.equal(item.default.length, item.alpha === false ? 3 : 4, `${where}: RGB or RGBA`);
            assert.ok(Object.isFrozen(item), `${where}: frozen`);
        }
        assert.ok(Object.isFrozen(fields));
    }
    // The slots, each with the colour space it is uploaded in under ggx (SC1-04).
    const slots = MaterialSchema.Slots("standard");
    // AAA-10: flowMap is a water slot (linear).
    const { flowMap, ...standardSpaces } = MATERIAL_SLOT_COLOR_SPACES;
    assert.equal(flowMap, "linear");
    assert.deepEqual(Object.fromEntries(slots.filter(item => !item.reserved).map(item => [item.key, item.colorSpace])), standardSpaces);
    assert.equal(MaterialSchema.Slots("water").find(item => item.key === "flowMap")?.colorSpace, "linear");
    for (const key of ["albedoMap", "normalMap", "ormMap", "aoMap", "emissiveMap", "heightMap"]) assert.ok(slots.some(item => item.key === key), key);
    const byKey = type => Object.fromEntries(MaterialSchema.Fields(type).map(item => [item.key, item]));
    const standard = byKey("standard");
    assert.deepEqual(standard.brdf.options, ["legacy", "ggx"]);
    for (const key of ["albedoColor", "metallic", "roughness", "emissiveColor", "emissiveIntensity", "ormOcclusion", "normalScale", "wind", "alphaTest"]) assert.ok(standard[key], key);
    assert.deepEqual([standard.wetness.when, standard.ormOcclusion.when, standard.puddleMask.when], [{ brdf: "ggx" }, { brdf: "ggx" }, { brdf: "ggx" }]);
    // SC2-10: the puddle mask is drawn now (no longer reserved), with its own repeats; wetResponse feeds the weather in.
    assert.equal(standard.puddleMask.reserved, undefined);
    assert.equal(standard.puddleMask.colorSpace, "linear");
    assert.deepEqual([standard.puddleScale.default, standard.puddleScale.when, standard.wetResponse.when], [[1, 1], { brdf: "ggx" }, { brdf: "ggx" }]);
    assert.equal(byKey("surface").wetResponse.when, undefined);
    assert.equal(byKey("surface").puddleMask, undefined);
    assert.equal(standard.import.scope, "model");
    assert.equal(standard.emissiveColor.alpha, false);
    assert.equal(byKey("toon").bands.step, 1);
    for (const type of ["surface", "water"]) assert.equal(byKey(type).planarReflection.type, "boolean", `${type}.planarReflection`);
    for (const key of ["style", "flow", "speed", "scale", "ripple", "deepColor", "shoreColor", "shoreWidth", "banks", "foamColor", "foam", "reflection"]) assert.ok(byKey("water")[key], `water.${key}`);
    for (const type of ["toon", "water"]) for (const key of OWN_LIGHTING) assert.equal(byKey(type)[key], undefined, `${type} has no ${key}`);
    // Unknown types read as standard; types without a schema pass through Resolve.
    assert.equal(MaterialSchema.Fields("plastic"), MaterialSchema.Fields("standard"));
    assert.equal(MaterialSchema.TypeOf({}), "standard");
    assert.equal(MaterialSchema.Has("unlit"), false);
    assert.equal(MaterialSchema.Label("surface"), "Surface preset");
});

test("material schema introspection: every constructor option of every material class has a field", () => {
    for (const [type, Class] of Object.entries(CLASSES)) {
        const options = optionsOf(Class);
        assert.ok(options.length >= 20, `${Class.name}: options parsed (${options})`);
        const keys = MaterialSchema.Fields(type).map(item => item.key);
        const ignored = type === "toon" || type === "water" ? OWN_LIGHTING : type === "surface" ? NO_PUDDLES : type === "foliage" ? FOLIAGE_IGNORED : [];
        for (const option of options) if (!ignored.includes(option)) assert.ok(keys.includes(option), `${Class.name}({ ${option} }) has a ${type} schema field`);
        // And the schema invents nothing besides the scene keys and the reserved puddle mask.
        for (const item of MaterialSchema.Fields(type)) {
            if (SCENE_KEYS.includes(item.key) || item.reserved) continue;
            assert.ok(options.includes(item.key), `${type}.${item.key} is a ${Class.name} option`);
        }
    }
});

test("material schema defaults are the classes' defaults: Resolve({ type }) builds new XMaterial()", () => {
    for (const [type, Class] of Object.entries(CLASSES)) {
        const expected = snapshot(new Class());
        assert.deepEqual(snapshot(create(MaterialSchema.Resolve({ type }))), expected, `${type}: Resolve`);
        assert.deepEqual(snapshot(create(MaterialSchema.Defaults(type))), expected, `${type}: Defaults`);
        for (const item of MaterialSchema.Fields(type)) {
            if (SCENE_KEYS.includes(item.key) || item.slot) continue;
            const value = new Class()[item.key];
            if (item.key === "wind") assert.equal(value, null);
            else if (item.key === "scale" && type === "surface") assert.equal(new Class().surfaceScale, item.default);
            else if (item.key === "preset") assert.equal(new Class().preset, item.default);
            else if (value !== undefined) assert.deepEqual(value, item.default, `${type}.${item.key}`);
        }
    }
    assert.deepEqual(snapshot(create(MaterialSchema.Resolve({}))), snapshot(new StandardMaterial()));
});

test("Resolve(defaults) draws the same GL calls as the bare material, for every type", () => {
    const bare = MaterialFrames(engine, MaterialScene([undefined, ...MATERIAL_TYPES.map(type => ({ type }))]));
    const resolved = MaterialFrames(engine, MaterialScene([MaterialSchema.Resolve({}), ...MATERIAL_TYPES.map(type => MaterialSchema.Resolve({ type }))]));
    const defaults = MaterialFrames(engine, MaterialScene([MaterialSchema.Defaults("standard"), ...MATERIAL_TYPES.map(type => MaterialSchema.Defaults(type))]));
    assert.equal(resolved.hash, bare.hash, "Resolve");
    assert.equal(defaults.hash, bare.hash, "Defaults");
    // A textured ggx material with every other field at its default: same calls as without them.
    const ggx = { ...LEGACY_TEXTURED, brdf: "ggx" };
    assert.equal(MaterialFrames(engine, MaterialScene([MaterialSchema.Resolve(ggx)])).hash, MaterialFrames(engine, MaterialScene([ggx])).hash, "ggx");
});

test("material schema Resolve: values over the defaults, clamped, optional fields left to the class", () => {
    const values = MaterialSchema.Resolve({ brdf: "ggx", roughness: 3, metallic: -1, wetness: 2, normalScale: "x", brdfMode: "kept", game: { tag: 1 } });
    assert.equal(values.type, "standard");
    assert.equal(values.roughness, 1);
    assert.equal(values.metallic, 0);
    assert.equal(values.wetness, 1);
    assert.equal(values.normalScale, 1);
    assert.deepEqual([values.brdfMode, values.game], ["kept", { tag: 1 }]);
    assert.equal("emissiveColor" in values || "name" in values, false, "optional fields stay out");
    assert.equal(MaterialSchema.Resolve({ brdf: "metal" }).brdf, "legacy");
    // A surface preset keeps its colour, roughness and reflection when they are not written.
    const metal = create(MaterialSchema.Resolve({ type: "surface", preset: "metal" }));
    assert.deepEqual(snapshot(metal), snapshot(new SurfaceMaterial({ preset: "metal" })));
    assert.deepEqual(MaterialSchema.Defaults("surface", { preset: "wood" }).roughness, 0.67);
    assert.equal(MaterialSchema.Defaults("surface", { preset: "wood" }).name, "wood surface");
    // ggx with an emissive map: the class turns emissiveColor white; Defaults says so.
    assert.deepEqual(MaterialSchema.Defaults("standard", { brdf: "ggx", emissiveMap: "glow" }).emissiveColor, [1, 1, 1]);
    // Types without a schema are not touched.
    assert.deepEqual(MaterialSchema.Resolve({ type: "unlit", color: [1, 0, 0, 1] }), { type: "unlit", color: [1, 0, 0, 1] });
    // Defaults are fresh copies.
    const a = MaterialSchema.Defaults("water");
    a.flow[0] = 9;
    assert.equal(MaterialSchema.Defaults("water").flow[0], 1);
});

test("wetness: GF_WET only on wet ggx standard materials; dry ggx keeps its program", () => {
    const programs = log => log.filter(line => line.startsWith("shaderSource(")).join("\n");
    const dry = MaterialFrames(engine, MaterialScene([{ brdf: "ggx", roughness: 0.6 }]));
    const zero = MaterialFrames(engine, MaterialScene([{ brdf: "ggx", roughness: 0.6, wetness: 0 }]));
    assert.equal(zero.hash, dry.hash, "wetness 0 is a no-op");
    const wet = MaterialFrames(engine, MaterialScene([{ brdf: "ggx", roughness: 0.6, wetness: 0.7 }]));
    assert.match(programs(wet.log), /#define GF_WET/);
    assert.ok(programs(wet.log).includes("roughness = mix(roughness, 0.1, uWetness * 0.75);"));
    assert.ok(wet.log.some(line => line.startsWith("uniform1f(#u:uWetness,0.7)")));
    // Legacy and surface materials never take the variant (surface applies its own wetness).
    for (const material of [{ wetness: 0.7 }, { type: "surface", brdf: "ggx", wetness: 0.7 }]) {
        assert.doesNotMatch(programs(MaterialFrames(engine, MaterialScene([material])).log), /GF_WET/, JSON.stringify(material));
    }
    // The edit applies once to the GF_PBR fragment; a source without the edit point is refused.
    assert.equal(WetFragment("void main() {}"), null);
    assert.ok(WET_EDIT.replace.startsWith(WET_EDIT.find));
    assert.throws(() => new StandardMaterial({ wetness: 1.5 }), /wetness must be a number from 0 to 1/);
});

test("emissiveIntensity scales the emitted colour; 1 uploads emissiveColor as before", () => {
    const glow = { brdf: "ggx", emissiveColor: [0.5, 0.25, 0] };
    const plain = MaterialFrames(engine, MaterialScene([glow]));
    assert.equal(MaterialFrames(engine, MaterialScene([{ ...glow, emissiveIntensity: 1 }])).hash, plain.hash);
    const bright = MaterialFrames(engine, MaterialScene([{ ...glow, emissiveIntensity: 4 }]));
    assert.ok(bright.log.some(line => line === "uniform3fv(#u:uEmissiveColor,[2,1,0])"), "x4");
    assert.deepEqual(create({ ...glow, emissiveIntensity: 4 }).emissiveColor, [0.5, 0.25, 0], "the authored colour is kept");
    assert.throws(() => new StandardMaterial({ emissiveIntensity: -1 }), /emissiveIntensity must be a non-negative number/);
});

test("water planarReflection: the material samples the scene's reflection like a surface", () => {
    assert.equal(new WaterMaterial().planarReflection, false);
    assert.equal(create({ type: "water", planarReflection: true }).planarReflection, true);
});
