/**
 * Maps a scene's runtime components onto the runtime classes, one to one: each
 * `node.components.<Name>` becomes `new <Name>(values, { target, … })`, the class of the same
 * name, and each `UICanvas` node becomes `new UICanvas(values, { elements })` with its
 * `UIElement` nodes. Nothing here is scene-only: games use the same classes directly in code,
 * with the same values.
 *
 * The caller supplies what depends on the renderer: `target(node)` (the node's runtime object),
 * `particles(emitter)` (an emitter's renderer) and `ui(canvas)` (a canvas's renderer).
 * `Level3D.BuildFromScene`, `SceneSystems2D.Attach` and the editor's preview do.
 *
 * The scene's Event → Action handlers (the `on` lists of any component, see `SceneActions`) run
 * in `systems.events` (`SceneEvents`), added to the level after the systems when any node has one.
 *
 * @example
 * const systems = SceneSystems.Attach(level, scene, { target: node => objects[node.id] });
 * systems.Find("hud").canvas.Set("score", 10);
 */
export class SceneSystems {
    /** Node types of the in-game UI. */
    static UI_TYPES: readonly string[];
    /** Component name → runtime class (the name is the class name). */
    static COMPONENTS: Readonly<{
        AnimationPlayer: typeof AnimationPlayer;
        ParticleEmitter: typeof ParticleEmitter;
        VisualEffect: typeof VisualEffect;
        AudioSource: typeof AudioSource;
        SequencePlayer: typeof SequencePlayer;
        Skeleton2D: typeof Skeleton2D;
    }>;
    /** Where each component's system is listed in the returned set ([per-node slot, list]). */
    static SLOTS: Readonly<{
        AnimationPlayer: string[];
        ParticleEmitter: string[];
        VisualEffect: string[];
        AudioSource: string[];
        SequencePlayer: string[];
        Skeleton2D: string[];
    }>;
    /**
     * @param {any} level - Receives every system through `AddEntity` (null: not added).
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} [options]
     * @param {((node: Record<string, any>) => any)|null} [options.target] - A node's runtime object (see Targets.js).
     *   Emitters and audio of a node without one use its position in the scene.
     * @param {((emitter: ParticleEmitter) => any)|null} [options.particles] - Creates an emitter's renderer
     *   (also each emitter of a `VisualEffect`, whose document is `assets.jsons[effect]`).
     * @param {((canvas: UICanvas) => any)|null} [options.ui] - Creates a canvas's renderer
     *   (default: UIRenderer2D on the level's UI screen).
     * @param {any} [options.audio] - AudioManager (default: the level's).
     * @param {any} [options.assets] - AssetManager (default: the level's).
     * @param {((id: string, component: string) => any)|null} [options.resolve] - A node's component
     *   runtime object (animation tracks on `<Component>.<field>` paths, sequence bindings);
     *   default: the systems made here (`AnimationPlayer`, `AudioSource`, ...).
     * @param {((skeleton: Skeleton2D) => any)|null} [options.skeletons] - Creates a 2D skeleton's
     *   renderer (`SceneSystems2D`: SkeletonRenderer2D on the level's screen).
     * @param {((target: any, shot: Record<string, any>, time: number) => void)|null} [options.camera] - Follows
     *   a sequence's camera shot (Level3D: points the level's camera along the shot's node).
     */
    static Attach(level: any, document: SceneDocument | any, { target, particles, ui, audio, assets, resolve, camera, skeletons }?: {
        target?: ((node: Record<string, any>) => any) | null;
        particles?: ((emitter: ParticleEmitter) => any) | null;
        ui?: ((canvas: UICanvas) => any) | null;
        audio?: any;
        assets?: any;
        resolve?: ((id: string, component: string) => any) | null;
        skeletons?: ((skeleton: Skeleton2D) => any) | null;
        camera?: ((target: any, shot: Record<string, any>, time: number) => void) | null;
    }): SceneSystemsSet;
    /**
     * The `UIElement` descendants of a canvas node, parents first, as UICanvas `elements`.
     * @param {SceneDocument} doc @param {Record<string, any>} canvas
     */
    static UIElements(doc: SceneDocument, canvas: Record<string, any>): {
        id: string;
        name: string;
        parent: string | null;
        settings: Record<string, any>;
    }[];
}
import { AnimationPlayer } from "../Animation/AnimationPlayer.js";
import { ParticleEmitter } from "../Particles/ParticleEmitter.js";
import { VisualEffect } from "../Particles/VisualEffect.js";
import { AudioSource } from "../Audio/AudioSource.js";
import { SequencePlayer } from "../Animation/Sequence.js";
import { Skeleton2D } from "../Animation/Skeleton2D.js";
import { SceneDocument } from "./SceneDocument.js";
import { UICanvas } from "../UI/UICanvas.js";
/** What `SceneSystems.Attach` started, by kind and by node id. */
declare class SceneSystemsSet {
    /** @type {AudioSource[]} */ audio: AudioSource[];
    /** @type {ParticleEmitter[]} */ emitters: ParticleEmitter[];
    /** @type {VisualEffect[]} */ effects: VisualEffect[];
    /** @type {UICanvas[]} */ canvases: UICanvas[];
    /** @type {AnimationPlayer[]} */ animations: AnimationPlayer[];
    /** @type {SequencePlayer[]} */ sequences: SequencePlayer[];
    /** @type {Skeleton2D[]} */ skeletons: Skeleton2D[];
    /** @type {Map<string, {audio?: AudioSource, emitter?: ParticleEmitter, effect?: VisualEffect, canvas?: UICanvas, animation?: AnimationPlayer, sequence?: SequencePlayer, skeleton?: Skeleton2D}>} */
    byId: Map<string, {
        audio?: AudioSource;
        emitter?: ParticleEmitter;
        effect?: VisualEffect;
        canvas?: UICanvas;
        animation?: AnimationPlayer;
        sequence?: SequencePlayer;
        skeleton?: Skeleton2D;
    }>;
    /** @type {SceneEvents|null} The scene's Event → Action runtime (`on` lists; `Emit`, `On`). */
    events: SceneEvents | null;
    /** The systems of a node (by id or name). @param {string} id */
    Find(id: string): {
        audio?: AudioSource;
        emitter?: ParticleEmitter;
        effect?: VisualEffect;
        canvas?: UICanvas;
        animation?: AnimationPlayer;
        sequence?: SequencePlayer;
        skeleton?: Skeleton2D;
    };
    /** Every system. */
    All(): (Skeleton2D | ParticleEmitter | AudioSource | AnimationPlayer | SequencePlayer | VisualEffect | UICanvas)[];
}
import { SceneEvents } from "./SceneEvents.js";
export {};
