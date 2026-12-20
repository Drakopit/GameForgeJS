// @ts-check
import { Component } from "../Component.js";
import { SceneComponents } from "../Scene/SceneComponents.js";

/** Schema family of a 2D skeleton document. */
export const SKELETON2D_SCHEMA_FAMILY = "gameforge.skeleton2d";
/** The 2D skeleton document version this runtime writes and reads. */
export const SKELETON2D_SCHEMA_VERSION = 1;
/** `gameforge.skeleton2d/1`. */
export const SKELETON2D_SCHEMA = `${SKELETON2D_SCHEMA_FAMILY}/${SKELETON2D_SCHEMA_VERSION}`;

/**
 * A bone: rest transform relative to its parent (radians; y down, like the 2D screen: a positive
 * rotation turns +x toward +y), and its length along local +x (IK, debug drawing).
 * @typedef {{name: string, parent?: string|null, x?: number, y?: number, rotation?: number, scaleX?: number, scaleY?: number, length?: number}} Bone2DData
 */
/**
 * An image region drawn on a bone: centred at (x, y) in the bone's space, `width` × `height`,
 * rotated and scaled; `frame` [x, y, w, h] in the image (default: the whole image).
 * @typedef {{type?: "region", image?: string, frame?: number[], x?: number, y?: number, rotation?: number, scaleX?: number, scaleY?: number, width: number, height: number}} RegionAttachment
 */
/**
 * A textured triangle mesh: `uvs` (0..1 in the frame), `triangles` (indices), and either
 * `vertices` [x, y, …] in the slot bone's space or `weights` (skinned): per vertex a list of
 * `[bone, x, y, weight]` (bone name or index; x, y in that bone's space; weights sum to 1).
 * @typedef {{type: "mesh", image?: string, frame?: number[], uvs: number[], triangles: number[], vertices?: number[], weights?: Array<Array<[string|number, number, number, number]>>}} MeshAttachment
 */
/**
 * A drawing slot: the bone it follows, the attachment shown (by name, from the skin; null: none),
 * its colour (RGBA 0..1; the renderer applies alpha, RGB tints only where the canvas supports
 * filters) and blending.
 * @typedef {{name: string, bone: string, attachment?: string|null, color?: number[], blend?: "normal"|"additive"}} Slot2DData
 */
/**
 * IK: `twoBone` (bones [parent, child]: the child's tip reaches the target bone; `bendPositive`
 * picks the bend side) or `ccd` (a chain of bones, `iterations` passes from the tip). `mix`
 * blends between the animated pose (0) and the solved one (1).
 * @typedef {{name: string, type?: "twoBone"|"ccd", bones: string[], target: string, mix?: number, bendPositive?: boolean, iterations?: number}} IK2DData
 */

/**
 * A 2D skeleton (engine-owned format, `gameforge.skeleton2d/1`): a bone hierarchy, slots in draw
 * order with region or skinned-mesh attachments, skins (attachment sets to swap), IK (two-bone
 * and CCD) and named animations (AnimationClip JSON). The pose is plain numbers; `SkeletonRenderer2D`
 * (gameforgejs/2d) draws it. Clips animate it through the same `AnimationMixer` as everything else:
 *
 * | path | value |
 * | --- | --- |
 * | `bones/<b>.position` / `.x` / `.y` | vec2 / number, local translation |
 * | `bones/<b>.rotation` | number, local rotation (radians) |
 * | `bones/<b>.scale` / `.scaleX` / `.scaleY` | vec2 / number |
 * | `slots/<s>.color` | color (RGBA) |
 * | `slots/<s>.attachment` | discrete: attachment name (null hides) |
 * | `ik/<c>.mix` | number; `ik/<c>.bendPositive` discrete |
 * | `drawOrder` | discrete: slot names in drawing order |
 * | `skin` | discrete: skin name |
 *
 * ```json
 * { "schema": "gameforge.skeleton2d/1", "name": "hero", "image": "hero_atlas", "imageScale": 1,
 *   "bones": [{ "name": "root" }, { "name": "hip", "parent": "root", "y": -40 }, { "name": "arm", "parent": "hip", "x": 10, "y": -30, "rotation": 1.57, "length": 24 }],
 *   "slots": [{ "name": "body", "bone": "hip", "attachment": "torso" }, { "name": "arm", "bone": "arm", "attachment": "arm" }],
 *   "skins": { "default": { "body": { "torso": { "frame": [0, 0, 32, 48], "width": 32, "height": 48 } },
 *                          "arm": { "arm": { "type": "mesh", "frame": [32, 0, 16, 32], "uvs": [0, 0, 1, 0, 1, 1, 0, 1], "triangles": [0, 1, 2, 0, 2, 3], "weights": [...] } } },
 *              "armor": { "body": { "torso": { "frame": [48, 0, 32, 48], "width": 32, "height": 48 } } } },
 *   "ik": [{ "name": "reach", "type": "twoBone", "bones": ["arm", "forearm"], "target": "aim" }],
 *   "animations": { "walk": { "loop": true, "duration": 1, "tracks": [{ "property": "bones/arm.rotation", "keys": [[0, 1.2], [0.5, 1.9], [1, 1.2]] }] } } }
 * ```
 */
export class SkeletonData2D {
    /** @param {Record<string, any>} json */
    constructor(json = {}) {
        if (json.schema !== undefined && json.schema !== "") {
            const match = /^(.+)\/(\d+)$/.exec(String(json.schema));
            if (!match || match[1] !== SKELETON2D_SCHEMA_FAMILY) throw new Error(`Skeleton2D: "${json.schema}" is not a ${SKELETON2D_SCHEMA_FAMILY} document.`);
            if (Number(match[2]) > SKELETON2D_SCHEMA_VERSION) throw new Error(`Skeleton2D: "${json.schema}" is newer than this runtime reads (${SKELETON2D_SCHEMA}).`);
        }
        this.json = structuredClone(json);
        delete this.json.schema;
        this.name = String(json.name ?? "");
        this.image = String(json.image ?? "");
        /** Image pixels per frame unit (2: a 2× atlas with the same frames). */
        this.imageScale = Number.isFinite(json.imageScale) && json.imageScale > 0 ? json.imageScale : 1;
        /** @type {Required<Bone2DData>[]} */
        this.bones = (json.bones ?? []).map((/** @type {Bone2DData} */ bone) => ({
            name: String(bone.name), parent: bone.parent ?? null, x: bone.x ?? 0, y: bone.y ?? 0, rotation: bone.rotation ?? 0,
            scaleX: bone.scaleX ?? 1, scaleY: bone.scaleY ?? 1, length: bone.length ?? 0,
        }));
        /** @type {Map<string, number>} */
        this.boneIndex = new Map(this.bones.map((bone, index) => [bone.name, index]));
        if (this.boneIndex.size !== this.bones.length) throw new Error(`Skeleton2D "${this.name}": bone names must be unique.`);
        /** Parent index per bone (-1: root); parents come before children. */
        this.parents = this.bones.map((bone, index) => {
            if (bone.parent === null) return -1;
            const parent = this.boneIndex.get(bone.parent);
            if (parent === undefined || parent >= index) throw new Error(`Skeleton2D "${this.name}": bone "${bone.name}" needs its parent "${bone.parent}" listed before it.`);
            return parent;
        });
        /** @type {Required<Slot2DData>[]} */
        this.slots = (json.slots ?? []).map((/** @type {Slot2DData} */ slot) => {
            if (!this.boneIndex.has(slot.bone)) throw new Error(`Skeleton2D "${this.name}": slot "${slot.name}" has an unknown bone "${slot.bone}".`);
            return { name: String(slot.name), bone: slot.bone, attachment: slot.attachment ?? null, color: [...(slot.color ?? [1, 1, 1, 1])], blend: slot.blend === "additive" ? "additive" : "normal" };
        });
        /** @type {Map<string, number>} */
        this.slotIndex = new Map(this.slots.map((slot, index) => [slot.name, index]));
        /** @type {Record<string, Record<string, Record<string, any>>>} */
        this.skins = {};
        for (const [skin, slots] of Object.entries(json.skins ?? {})) {
            this.skins[skin] = {};
            for (const [slot, attachments] of Object.entries(/** @type {Record<string, any>} */ (slots))) {
                if (!this.slotIndex.has(slot)) throw new Error(`Skeleton2D "${this.name}": skin "${skin}" names an unknown slot "${slot}".`);
                this.skins[skin][slot] = {};
                for (const [name, attachment] of Object.entries(/** @type {Record<string, any>} */ (attachments))) this.skins[skin][slot][name] = this.#compileAttachment(attachment, `${skin}/${slot}/${name}`);
            }
        }
        /** @type {(Required<IK2DData> & {indices: number[], first: number, targetIndex: number})[]} */
        this.ik = (json.ik ?? []).map((/** @type {IK2DData} */ ik) => {
            for (const bone of [...ik.bones, ik.target]) if (!this.boneIndex.has(bone)) throw new Error(`Skeleton2D "${this.name}": IK "${ik.name}" has an unknown bone "${bone}".`);
            const type = ik.type ?? (ik.bones.length === 2 ? "twoBone" : "ccd");
            if (type === "twoBone" && ik.bones.length !== 2) throw new Error(`Skeleton2D "${this.name}": two-bone IK "${ik.name}" needs 2 bones.`);
            const indices = ik.bones.map(bone => /** @type {number} */ (this.boneIndex.get(bone)));
            return { name: String(ik.name), type, bones: [...ik.bones], target: ik.target, mix: ik.mix ?? 1, bendPositive: ik.bendPositive ?? true, iterations: ik.iterations ?? 10,
                indices, first: Math.min(...indices), targetIndex: /** @type {number} */ (this.boneIndex.get(ik.target)) };
        });
        /** Named clips (AnimationClip JSON). @type {Record<string, any>} */
        this.animations = structuredClone(json.animations ?? {});
    }

    /** The document. */
    ToJSON() {
        return { schema: SKELETON2D_SCHEMA, ...structuredClone(this.json) };
    }

    /** @param {Record<string, any>} attachment @param {string} where */
    #compileAttachment(attachment, where) {
        const type = attachment.type ?? "region";
        if (type === "region") {
            if (!(attachment.width > 0) || !(attachment.height > 0)) throw new Error(`Skeleton2D "${this.name}": region ${where} needs width and height.`);
            return { type, image: attachment.image ?? "", frame: attachment.frame ?? null, x: attachment.x ?? 0, y: attachment.y ?? 0, rotation: attachment.rotation ?? 0,
                scaleX: attachment.scaleX ?? 1, scaleY: attachment.scaleY ?? 1, width: attachment.width, height: attachment.height };
        }
        if (type !== "mesh") throw new Error(`Skeleton2D "${this.name}": ${where} has an unknown attachment type "${type}".`);
        const uvs = Float32Array.from(attachment.uvs ?? []);
        const count = uvs.length / 2;
        const triangles = Uint16Array.from(attachment.triangles ?? []);
        if (!count || triangles.length % 3 || [...triangles].some(index => index >= count)) throw new Error(`Skeleton2D "${this.name}": mesh ${where} has bad uvs or triangles.`);
        /** Influences: per vertex [start, count] into bones / offsets / weights. */
        let influence = null;
        if (Array.isArray(attachment.weights)) {
            if (attachment.weights.length !== count) throw new Error(`Skeleton2D "${this.name}": mesh ${where} needs one weight list per vertex.`);
            const ranges = new Uint32Array(count * 2);
            /** @type {number[]} */ const bones = [];
            /** @type {number[]} */ const offsets = [];
            /** @type {number[]} */ const weights = [];
            attachment.weights.forEach((/** @type {any[]} */ list, vertex) => {
                ranges[vertex * 2] = bones.length; ranges[vertex * 2 + 1] = list.length;
                for (const [bone, x, y, weight] of list) {
                    const index = typeof bone === "number" ? bone : this.boneIndex.get(bone);
                    if (index === undefined || index < 0 || index >= this.bones.length) throw new Error(`Skeleton2D "${this.name}": mesh ${where} weights an unknown bone "${bone}".`);
                    bones.push(index); offsets.push(x, y); weights.push(weight);
                }
            });
            influence = { ranges, bones: Uint16Array.from(bones), offsets: Float32Array.from(offsets), weights: Float32Array.from(weights) };
        } else if (!Array.isArray(attachment.vertices) || attachment.vertices.length !== count * 2) {
            throw new Error(`Skeleton2D "${this.name}": mesh ${where} needs vertices (2 per uv) or weights.`);
        }
        return { type, image: attachment.image ?? "", frame: attachment.frame ?? null, uvs, triangles, vertices: influence ? null : Float32Array.from(attachment.vertices), influence, count };
    }
}

/**
 * The scene's `Skeleton2D` component and the code-first skeleton: a `SkeletonData2D`'s pose (bone
 * locals and world affines, slot attachments and colours, draw order, skin, IK mixes), the
 * property paths clips animate (`BindAnimationProperty`), IK, and world vertices for drawing.
 * Its placement is its `target` (a 2D object's x / y, or `x` / `y` here) scaled by `scale`
 * (`flipX` mirrors it).
 *
 * @example
 * const hero = new Skeleton2D({ skeleton: "hero", skin: "armor" }, { target: player, data: assets.jsons.hero });
 * level.AddEntity(hero);
 * const mixer = new AnimationMixer(hero); mixer.Play(new AnimationClip(hero.data.animations.walk));
 */
export class Skeleton2D extends Component {
    /**
     * @param {Record<string, any>} [settings] - `Skeleton2D` component values.
     * @param {{data?: SkeletonData2D|Record<string, any>|null, target?: any, assets?: any, renderer?: ((skeleton: Skeleton2D) => any)|null, name?: string}} [options]
     *   `data`: the skeleton (default: `assets.jsons[settings.skeleton]`); `renderer`: creates its
     *   drawer (`SkeletonRenderer2D`, set by SceneSystems2D).
     */
    constructor(settings = {}, { data = null, target = null, assets = null, renderer = null, name = "" } = {}) {
        super();
        this.name = name;
        this.settings = SceneComponents.Resolve("Skeleton2D", settings);
        this.assets = assets;
        this.target = target;
        /** @type {any} */
        this.level = null;
        /** Placement when there is no target. */
        this.x = 0;
        this.y = 0;
        this.rotation = 0;
        const json = data ?? (this.settings.skeleton ? assets?.jsons?.[this.settings.skeleton] : null);
        /** @type {SkeletonData2D|null} */
        this.data = null;
        // The pose buffers SetData sizes; empty until a skeleton is set.
        /** Local pose per bone: x, y, rotation, scaleX, scaleY. */
        this.local = new Float64Array(0);
        /** World affine per bone: a, b, c, d, tx, ty (point = (a·x + b·y + tx, c·x + d·y + ty)). */
        this.world = new Float64Array(0);
        /** Slot state: current attachment name and colour. @type {(string|null)[]} */
        this.attachments = [];
        this.colors = new Float32Array(0);
        /** Slot indices in drawing order. @type {number[]} */
        this.drawOrder = [];
        this.ikMix = new Float32Array(0);
        /** @type {boolean[]} */
        this.ikBend = [];
        /** Per bone: the animated rotation before IK, the rotation IK wrote, and whether IK wrote one. */
        this.ikFk = new Float64Array(0);
        this.ikOut = new Float64Array(0);
        this.ikHas = new Uint8Array(0);
        /** @type {string} */
        this.skin = "default";
        if (json) this.SetData(json);
        this.renderer = renderer ? renderer(this) : null;
    }

    /** Uses another skeleton document (the pose resets). @param {SkeletonData2D|Record<string, any>} json */
    SetData(json) {
        const data = json instanceof SkeletonData2D ? json : new SkeletonData2D(json);
        this.data = data;
        const count = data.bones.length;
        this.local = new Float64Array(count * 5);
        this.world = new Float64Array(count * 6);
        this.attachments = data.slots.map(slot => slot.attachment);
        this.colors = new Float32Array(data.slots.length * 4);
        this.drawOrder = data.slots.map((slot, index) => index);
        this.ikMix = new Float32Array(data.ik.length);
        this.ikBend = data.ik.map(ik => ik.bendPositive);
        this.ikFk = new Float64Array(count);
        this.ikOut = new Float64Array(count);
        this.ikHas = new Uint8Array(count);
        this.skin = this.settings.skin || "default";
        this.Reset();
    }

    /** Loads `settings.skeleton` from the assets (the level's by default) when not loaded yet. */
    EnsureData() {
        if (!this.data && this.settings.skeleton) {
            const json = (this.assets ?? this.level?.context?.assets ?? null)?.jsons?.[this.settings.skeleton];
            if (json) this.SetData(json);
        }
        return this.data;
    }

    OnStart() {
        this.EnsureData();
    }

    /** Back to the rest pose (bones, slots, draw order, IK mixes). */
    Reset() {
        const data = /** @type {SkeletonData2D} */ (this.data);
        data.bones.forEach((bone, index) => this.local.set([bone.x, bone.y, bone.rotation, bone.scaleX, bone.scaleY], index * 5));
        data.slots.forEach((slot, index) => { this.colors.set(slot.color, index * 4); this.attachments[index] = slot.attachment; });
        for (let i = 0; i < this.drawOrder.length; i++) this.drawOrder[i] = i;
        data.ik.forEach((ik, index) => { this.ikMix[index] = ik.mix; this.ikBend[index] = ik.bendPositive; });
        this.ApplyPose();
    }

    /** Bone names and parents (bone masks). */
    BoneHierarchy() {
        return (this.data?.bones ?? []).map(bone => ({ name: bone.name, parent: bone.parent }));
    }

    /** World matrices, then IK (animation calls it once per evaluation). */
    ApplyPose() {
        const data = this.data;
        if (!data) return;
        const local = this.local, iks = data.ik;
        // IK starts from the animated pose: a rotation still equal to what IK wrote is restored.
        for (let i = 0; i < iks.length; i++) {
            const indices = iks[i].indices;
            for (let k = 0; k < indices.length; k++) {
                const bone = indices[k];
                if (this.ikHas[bone] && local[bone * 5 + 2] === this.ikOut[bone]) local[bone * 5 + 2] = this.ikFk[bone];
                this.ikFk[bone] = local[bone * 5 + 2];
            }
        }
        this.UpdateWorld();
        for (let i = 0; i < iks.length; i++) {
            if (this.ikMix[i] > 0) this.#solve(i);
            const indices = iks[i].indices;
            for (let k = 0; k < indices.length; k++) { const bone = indices[k]; this.ikOut[bone] = local[bone * 5 + 2]; this.ikHas[bone] = 1; }
        }
    }

    /** World affines from the local pose, parents first (no allocation). @param {number} [from] - First bone to update. */
    UpdateWorld(from = 0) {
        const local = this.local, world = this.world, parents = /** @type {SkeletonData2D} */ (this.data).parents;
        for (let i = from; i < parents.length; i++) {
            const l = i * 5, w = i * 6;
            const cos = Math.cos(local[l + 2]), sin = Math.sin(local[l + 2]);
            const la = cos * local[l + 3], lb = -sin * local[l + 4], lc = sin * local[l + 3], ld = cos * local[l + 4];
            const parent = parents[i];
            if (parent < 0) {
                world[w] = la; world[w + 1] = lb; world[w + 2] = lc; world[w + 3] = ld; world[w + 4] = local[l]; world[w + 5] = local[l + 1];
                continue;
            }
            const p = parent * 6, pa = world[p], pb = world[p + 1], pc = world[p + 2], pd = world[p + 3];
            world[w] = pa * la + pb * lc; world[w + 1] = pa * lb + pb * ld;
            world[w + 2] = pc * la + pd * lc; world[w + 3] = pc * lb + pd * ld;
            world[w + 4] = pa * local[l] + pb * local[l + 1] + world[p + 4];
            world[w + 5] = pc * local[l] + pd * local[l + 1] + world[p + 5];
        }
    }

    /** A bone's index (-1: none). @param {string} name */
    Bone(name) {
        return this.data?.boneIndex.get(name) ?? -1;
    }

    /** World (skeleton space) position of a bone's origin. @param {string|number} bone @param {number[]} [out] */
    BonePosition(bone, out = [0, 0]) {
        const w = (typeof bone === "number" ? bone : this.Bone(bone)) * 6;
        out[0] = this.world[w + 4]; out[1] = this.world[w + 5];
        return out;
    }

    /** World rotation of a bone (radians). @param {string|number} bone */
    BoneRotation(bone) {
        const w = (typeof bone === "number" ? bone : this.Bone(bone)) * 6;
        return Math.atan2(this.world[w + 2], this.world[w]);
    }

    /** Uses a skin: its attachments replace the default skin's where it has them. @param {string} name */
    SetSkin(name) {
        this.skin = name;
    }

    /** Shows an attachment in a slot (null hides it). @param {string} slot @param {string|null} name */
    SetAttachment(slot, name) {
        const index = this.data?.slotIndex.get(slot);
        if (index !== undefined) this.attachments[index] = name;
    }

    /** The attachment a slot shows now (skin first, then "default"), or null. @param {number} slot */
    Attachment(slot) {
        const data = /** @type {SkeletonData2D} */ (this.data), name = this.attachments[slot];
        if (name === null || name === undefined) return null;
        const slotName = data.slots[slot].name;
        return data.skins[this.skin]?.[slotName]?.[name] ?? data.skins.default?.[slotName]?.[name] ?? null;
    }

    /**
     * Skeleton-space vertices of a slot's attachment into `out` (region: its 4 corners
     * top-left, top-right, bottom-right, bottom-left; mesh: every vertex, skinned). Returns the
     * vertex count (0: nothing shown).
     * @param {number} slot @param {Float32Array|number[]} out
     */
    SlotVertices(slot, out) {
        const data = /** @type {SkeletonData2D} */ (this.data), attachment = this.Attachment(slot);
        if (!attachment) return 0;
        const world = this.world, b = data.boneIndex.get(data.slots[slot].bone) ?? 0, w = b * 6;
        if (attachment.type === "region") {
            const cos = Math.cos(attachment.rotation), sin = Math.sin(attachment.rotation);
            const hw = attachment.width * attachment.scaleX / 2, hh = attachment.height * attachment.scaleY / 2;
            const corners = [-hw, -hh, hw, -hh, hw, hh, -hw, hh];
            for (let k = 0; k < 4; k++) {
                const lx = attachment.x + cos * corners[k * 2] - sin * corners[k * 2 + 1], ly = attachment.y + sin * corners[k * 2] + cos * corners[k * 2 + 1];
                out[k * 2] = world[w] * lx + world[w + 1] * ly + world[w + 4];
                out[k * 2 + 1] = world[w + 2] * lx + world[w + 3] * ly + world[w + 5];
            }
            return 4;
        }
        const count = attachment.count;
        if (attachment.vertices) {
            for (let k = 0; k < count; k++) {
                const lx = attachment.vertices[k * 2], ly = attachment.vertices[k * 2 + 1];
                out[k * 2] = world[w] * lx + world[w + 1] * ly + world[w + 4];
                out[k * 2 + 1] = world[w + 2] * lx + world[w + 3] * ly + world[w + 5];
            }
            return count;
        }
        const { ranges, bones, offsets, weights } = attachment.influence;
        for (let k = 0; k < count; k++) {
            let x = 0, y = 0;
            const start = ranges[k * 2], end = start + ranges[k * 2 + 1];
            for (let i = start; i < end; i++) {
                const m = bones[i] * 6, ox = offsets[i * 2], oy = offsets[i * 2 + 1], weight = weights[i];
                x += (world[m] * ox + world[m + 1] * oy + world[m + 4]) * weight;
                y += (world[m + 2] * ox + world[m + 3] * oy + world[m + 5]) * weight;
            }
            out[k * 2] = x; out[k * 2 + 1] = y;
        }
        return count;
    }

    /**
     * Where the skeleton stands: its target's position (2D object `x`/`y` or `position`), else
     * its own `x`/`y`.
     * @returns {{x: number, y: number, rotation: number, scaleX: number, scaleY: number}}
     */
    Placement() {
        const target = this.target;
        const holder = target?.position && typeof target.position.x === "number" ? target.position : target && typeof target.x === "number" ? target : this;
        const scale = this.settings.scale;
        return { x: holder.x, y: holder.y, rotation: this.rotation, scaleX: this.settings.flipX ? -scale : scale, scaleY: scale };
    }

    OnDrawn() {
        this.renderer?.Draw?.(this);
    }

    /**
     * Resolves an animation path (see the class notes) for the mixer.
     * @param {string} property @param {number} size @param {string} type
     * @returns {import("./AnimationBindings.js").AnimationBinding|null}
     */
    BindAnimationProperty(property, size, type) {
        const data = this.EnsureData();
        if (!data) return null;
        const commit = this.#commit;
        const bone = /^bones\/(.+)\.(position|x|y|rotation|scale|scaleX|scaleY)$/.exec(property);
        if (bone) {
            const index = data.boneIndex.get(bone[1]);
            if (index === undefined) return null;
            const field = { position: 0, x: 0, y: 1, rotation: 2, scale: 3, scaleX: 3, scaleY: 4 }[/** @type {"x"} */ (bone[2])];
            const wanted = bone[2] === "position" || bone[2] === "scale" ? 2 : 1;
            if (size !== wanted) return null;
            const at = index * 5 + field, local = this.local, rest = data.bones[index];
            const restValues = [rest.x, rest.y, rest.rotation, rest.scaleX, rest.scaleY];
            return Binding(property, size, type, {
                read: (out, o) => { for (let c = 0; c < size; c++) out[o + c] = restValues[field + c]; return true; },
                write: (values, o) => { for (let c = 0; c < size; c++) local[at + c] = values[o + c]; },
                commit,
            });
        }
        const slot = /^slots\/(.+)\.(color|attachment)$/.exec(property);
        if (slot) {
            const index = data.slotIndex.get(slot[1]);
            if (index === undefined) return null;
            if (slot[2] === "attachment") return Binding(property, 0, type, { discrete: value => { this.attachments[index] = value ?? null; } });
            if (size !== 4) return null;
            const colors = this.colors, rest = data.slots[index].color;
            return Binding(property, 4, type, {
                read: (out, o) => { for (let c = 0; c < 4; c++) out[o + c] = rest[c]; return true; },
                write: (values, o) => { for (let c = 0; c < 4; c++) colors[index * 4 + c] = values[o + c]; },
            });
        }
        const ik = /^ik\/(.+)\.(mix|bendPositive)$/.exec(property);
        if (ik) {
            const index = data.ik.findIndex(item => item.name === ik[1]);
            if (index < 0) return null;
            if (ik[2] === "bendPositive") return Binding(property, 0, type, { discrete: value => { this.ikBend[index] = Boolean(value); }, commit });
            const mixes = this.ikMix;
            return Binding(property, 1, type, { read: (out, o) => { out[o] = data.ik[index].mix; return true; }, write: (values, o) => { mixes[index] = values[o]; }, commit });
        }
        if (property === "drawOrder") {
            return Binding(property, 0, type, { discrete: value => {
                const order = Array.isArray(value) ? value.map(name => data.slotIndex.get(name)).filter(index => index !== undefined) : [];
                if (order.length !== data.slots.length) { for (let i = 0; i < this.drawOrder.length; i++) this.drawOrder[i] = i; return; }
                for (let i = 0; i < order.length; i++) this.drawOrder[i] = /** @type {number} */ (order[i]);
            } });
        }
        if (property === "skin") return Binding(property, 0, type, { discrete: value => this.SetSkin(String(value)) });
        return null;
    }

    /** One commit function (ApplyPose) shared by the bone bindings. */
    #commit = () => this.ApplyPose();

    /** @param {number} index */
    #solve(index) {
        const data = /** @type {SkeletonData2D} */ (this.data), ik = data.ik[index], mix = this.ikMix[index];
        const target = ik.targetIndex * 6;
        // Scalars go through a register: V8 boxes doubles passed to calls it does not inline.
        const reg = this.#reg;
        reg[0] = this.world[target + 4]; reg[1] = this.world[target + 5]; reg[2] = mix;
        const chain = ik.indices;
        if (ik.type === "twoBone") this.#twoBone(chain[0], chain[1], this.ikBend[index]);
        else this.#ccd(chain, ik.first, ik.iterations);
        this.UpdateWorld(ik.first);
    }

    /** IK scalars: target x, y, mix. */
    #reg = new Float64Array(3);

    /**
     * Analytic two-bone IK: the child's tip (its length along +x) reaches (tx, ty).
     * Target and mix in the register.
     * @param {number} parent @param {number} child @param {boolean} bendPositive
     */
    #twoBone(parent, child, bendPositive) {
        const world = this.world, local = this.local, data = /** @type {SkeletonData2D} */ (this.data);
        const tx = this.#reg[0], ty = this.#reg[1], mix = this.#reg[2], parents = data.parents;
        const p = parent * 6, c = child * 6;
        const px = world[p + 4], py = world[p + 5];
        const ox = world[c + 4] - px, oy = world[c + 5] - py, l1 = Math.sqrt(ox * ox + oy * oy);
        const childScale = Math.sqrt(world[c] * world[c] + world[c + 2] * world[c + 2]);
        const l2 = data.bones[child].length * childScale;
        if (l1 < 1e-9 || l2 < 1e-9) return;
        const dx = tx - px, dy = ty - py;
        const d = Math.min(Math.max(Math.sqrt(dx * dx + dy * dy), Math.abs(l1 - l2) + 1e-6), l1 + l2 - 1e-6);
        let bend = Math.acos(Math.max(-1, Math.min(1, (d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2))));
        if (!bendPositive) bend = -bend;
        const reach = Math.atan2(dy, dx) - Math.atan2(l2 * Math.sin(bend), l1 + l2 * Math.cos(bend));
        // The child sits at an angle from the parent's +x (its local offset): keep that offset.
        const offset = Math.atan2(world[c + 5] - py, world[c + 4] - px) - Math.atan2(world[p + 2], world[p]);
        const parentWorld = reach - offset;
        const childWorld = reach + bend;
        const pp = parents[parent], parentLocal = parentWorld - (pp < 0 ? 0 : Math.atan2(world[pp * 6 + 2], world[pp * 6]));
        let turn = (parentLocal - local[parent * 5 + 2]) % (Math.PI * 2);
        if (turn > Math.PI) turn -= Math.PI * 2; else if (turn <= -Math.PI) turn += Math.PI * 2;
        local[parent * 5 + 2] += turn * mix;
        this.UpdateWorld(parent);
        const cp = parents[child], childLocal = childWorld - (cp < 0 ? 0 : Math.atan2(world[cp * 6 + 2], world[cp * 6]));
        turn = (childLocal - local[child * 5 + 2]) % (Math.PI * 2);
        if (turn > Math.PI) turn -= Math.PI * 2; else if (turn <= -Math.PI) turn += Math.PI * 2;
        local[child * 5 + 2] += turn * mix;
    }

    /**
     * Cyclic coordinate descent over a chain (the last bone's tip reaches the target).
     * Target and mix in the register.
     * @param {number[]} chain @param {number} first - Lowest bone index of the chain. @param {number} iterations
     */
    #ccd(chain, first, iterations) {
        const world = this.world, local = this.local, data = /** @type {SkeletonData2D} */ (this.data);
        const tx = this.#reg[0], ty = this.#reg[1], mix = this.#reg[2];
        const tip = chain[chain.length - 1], length = data.bones[tip].length;
        for (let pass = 0; pass < iterations; pass++) {
            for (let k = chain.length - 1; k >= 0; k--) {
                const bone = chain[k], w = bone * 6, t = tip * 6;
                const ex = world[t] * length + world[t + 4], ey = world[t + 2] * length + world[t + 5];
                const ox = world[w + 4], oy = world[w + 5];
                let delta = (Math.atan2(ty - oy, tx - ox) - Math.atan2(ey - oy, ex - ox)) % (Math.PI * 2);
                if (delta > Math.PI) delta -= Math.PI * 2; else if (delta <= -Math.PI) delta += Math.PI * 2;
                local[bone * 5 + 2] += delta * mix;
                this.UpdateWorld(first);
            }
        }
    }

    ToJSON() {
        return structuredClone(this.settings);
    }
}

/**
 * @param {string} property @param {number} size @param {string} type
 * @param {{read?: (out: any, o: number) => boolean, write?: (values: ArrayLike<number>, o: number) => void, discrete?: (value: any) => void, commit?: (() => void)|null}} parts
 * @returns {import("./AnimationBindings.js").AnimationBinding}
 */
function Binding(property, size, type, { read = () => false, write = () => {}, discrete, commit = null }) {
    return { property, size, type, Read: read, Write: write, WriteDiscrete: discrete ?? null, Trigger: null, Commit: commit };
}
