/** Schema family of a 2D skeleton document. */
export const SKELETON2D_SCHEMA_FAMILY: "gameforge.skeleton2d";
/** The 2D skeleton document version this runtime writes and reads. */
export const SKELETON2D_SCHEMA_VERSION: 1;
/** `gameforge.skeleton2d/1`. */
export const SKELETON2D_SCHEMA: "gameforge.skeleton2d/1";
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
    constructor(json?: Record<string, any>);
    json: Record<string, any>;
    name: string;
    image: string;
    /** Image pixels per frame unit (2: a 2× atlas with the same frames). */
    imageScale: any;
    /** @type {Required<Bone2DData>[]} */
    bones: Required<Bone2DData>[];
    /** @type {Map<string, number>} */
    boneIndex: Map<string, number>;
    /** Parent index per bone (-1: root); parents come before children. */
    parents: number[];
    /** @type {Required<Slot2DData>[]} */
    slots: Required<Slot2DData>[];
    /** @type {Map<string, number>} */
    slotIndex: Map<string, number>;
    /** @type {Record<string, Record<string, Record<string, any>>>} */
    skins: Record<string, Record<string, Record<string, any>>>;
    /** @type {(Required<IK2DData> & {indices: number[], first: number, targetIndex: number})[]} */
    ik: (Required<IK2DData> & {
        indices: number[];
        first: number;
        targetIndex: number;
    })[];
    /** Named clips (AnimationClip JSON). @type {Record<string, any>} */
    animations: Record<string, any>;
    /** The document. */
    ToJSON(): {
        schema: string;
    };
    #private;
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
    constructor(settings?: Record<string, any>, { data, target, assets, renderer, name }?: {
        data?: SkeletonData2D | Record<string, any> | null;
        target?: any;
        assets?: any;
        renderer?: ((skeleton: Skeleton2D) => any) | null;
        name?: string;
    });
    name: string;
    settings: any;
    assets: any;
    target: any;
    /** @type {any} */
    level: any;
    /** Placement when there is no target. */
    x: number;
    y: number;
    rotation: number;
    /** @type {SkeletonData2D|null} */
    data: SkeletonData2D | null;
    /** Local pose per bone: x, y, rotation, scaleX, scaleY. */
    local: Float64Array<ArrayBuffer>;
    /** World affine per bone: a, b, c, d, tx, ty (point = (a·x + b·y + tx, c·x + d·y + ty)). */
    world: Float64Array<ArrayBuffer>;
    /** Slot state: current attachment name and colour. @type {(string|null)[]} */
    attachments: (string | null)[];
    colors: Float32Array<ArrayBuffer>;
    /** Slot indices in drawing order. @type {number[]} */
    drawOrder: number[];
    ikMix: Float32Array<ArrayBuffer>;
    /** @type {boolean[]} */
    ikBend: boolean[];
    /** Per bone: the animated rotation before IK, the rotation IK wrote, and whether IK wrote one. */
    ikFk: Float64Array<ArrayBuffer>;
    ikOut: Float64Array<ArrayBuffer>;
    ikHas: Uint8Array<ArrayBuffer>;
    /** @type {string} */
    skin: string;
    renderer: any;
    /** Uses another skeleton document (the pose resets). @param {SkeletonData2D|Record<string, any>} json */
    SetData(json: SkeletonData2D | Record<string, any>): void;
    /** Loads `settings.skeleton` from the assets (the level's by default) when not loaded yet. */
    EnsureData(): SkeletonData2D;
    /** Back to the rest pose (bones, slots, draw order, IK mixes). */
    Reset(): void;
    /** Bone names and parents (bone masks). */
    BoneHierarchy(): {
        name: string;
        parent: string;
    }[];
    /** World matrices, then IK (animation calls it once per evaluation). */
    ApplyPose(): void;
    /** World affines from the local pose, parents first (no allocation). @param {number} [from] - First bone to update. */
    UpdateWorld(from?: number): void;
    /** A bone's index (-1: none). @param {string} name */
    Bone(name: string): number;
    /** World (skeleton space) position of a bone's origin. @param {string|number} bone @param {number[]} [out] */
    BonePosition(bone: string | number, out?: number[]): number[];
    /** World rotation of a bone (radians). @param {string|number} bone */
    BoneRotation(bone: string | number): number;
    /** Uses a skin: its attachments replace the default skin's where it has them. @param {string} name */
    SetSkin(name: string): void;
    /** Shows an attachment in a slot (null hides it). @param {string} slot @param {string|null} name */
    SetAttachment(slot: string, name: string | null): void;
    /** The attachment a slot shows now (skin first, then "default"), or null. @param {number} slot */
    Attachment(slot: number): any;
    /**
     * Skeleton-space vertices of a slot's attachment into `out` (region: its 4 corners
     * top-left, top-right, bottom-right, bottom-left; mesh: every vertex, skinned). Returns the
     * vertex count (0: nothing shown).
     * @param {number} slot @param {Float32Array|number[]} out
     */
    SlotVertices(slot: number, out: Float32Array | number[]): any;
    /**
     * Where the skeleton stands: its target's position (2D object `x`/`y` or `position`), else
     * its own `x`/`y`.
     * @returns {{x: number, y: number, rotation: number, scaleX: number, scaleY: number}}
     */
    Placement(): {
        x: number;
        y: number;
        rotation: number;
        scaleX: number;
        scaleY: number;
    };
    /**
     * Resolves an animation path (see the class notes) for the mixer.
     * @param {string} property @param {number} size @param {string} type
     * @returns {import("./AnimationBindings.js").AnimationBinding|null}
     */
    BindAnimationProperty(property: string, size: number, type: string): import("./AnimationBindings.js").AnimationBinding | null;
    ToJSON(): any;
    #private;
}
/**
 * A bone: rest transform relative to its parent (radians; y down, like the 2D screen: a positive
 * rotation turns +x toward +y), and its length along local +x (IK, debug drawing).
 */
export type Bone2DData = {
    name: string;
    parent?: string | null;
    x?: number;
    y?: number;
    rotation?: number;
    scaleX?: number;
    scaleY?: number;
    length?: number;
};
/**
 * An image region drawn on a bone: centred at (x, y) in the bone's space, `width` × `height`,
 * rotated and scaled; `frame` [x, y, w, h] in the image (default: the whole image).
 */
export type RegionAttachment = {
    type?: "region";
    image?: string;
    frame?: number[];
    x?: number;
    y?: number;
    rotation?: number;
    scaleX?: number;
    scaleY?: number;
    width: number;
    height: number;
};
/**
 * A textured triangle mesh: `uvs` (0..1 in the frame), `triangles` (indices), and either
 * `vertices` [x, y, …] in the slot bone's space or `weights` (skinned): per vertex a list of
 * `[bone, x, y, weight]` (bone name or index; x, y in that bone's space; weights sum to 1).
 */
export type MeshAttachment = {
    type: "mesh";
    image?: string;
    frame?: number[];
    uvs: number[];
    triangles: number[];
    vertices?: number[];
    weights?: Array<Array<[string | number, number, number, number]>>;
};
/**
 * A drawing slot: the bone it follows, the attachment shown (by name, from the skin; null: none),
 * its colour (RGBA 0..1; the renderer applies alpha, RGB tints only where the canvas supports
 * filters) and blending.
 */
export type Slot2DData = {
    name: string;
    bone: string;
    attachment?: string | null;
    color?: number[];
    blend?: "normal" | "additive";
};
/**
 * IK: `twoBone` (bones [parent, child]: the child's tip reaches the target bone; `bendPositive`
 * picks the bend side) or `ccd` (a chain of bones, `iterations` passes from the tip). `mix`
 * blends between the animated pose (0) and the solved one (1).
 */
export type IK2DData = {
    name: string;
    type?: "twoBone" | "ccd";
    bones: string[];
    target: string;
    mix?: number;
    bendPositive?: boolean;
    iterations?: number;
};
import { Component } from "../Component.js";
