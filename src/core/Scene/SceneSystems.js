// @ts-check
import { AudioSource } from "../Audio/AudioSource.js";
import { AnimationPlayer } from "../Animation/AnimationPlayer.js";
import { SequencePlayer } from "../Animation/Sequence.js";
import { Skeleton2D } from "../Animation/Skeleton2D.js";
import { ParticleEmitter } from "../Particles/ParticleEmitter.js";
import { VisualEffect } from "../Particles/VisualEffect.js";
import { UICanvas } from "../UI/UICanvas.js";
import { SceneDocument } from "./SceneDocument.js";
import { SceneEvents } from "./SceneEvents.js";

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
    static UI_TYPES = Object.freeze(["UICanvas", "UIElement"]);

    /** Component name → runtime class (the name is the class name). */
    static COMPONENTS = Object.freeze({ AnimationPlayer, ParticleEmitter, VisualEffect, AudioSource, SequencePlayer, Skeleton2D });

    /** Where each component's system is listed in the returned set ([per-node slot, list]). */
    static SLOTS = Object.freeze({ AnimationPlayer: ["animation", "animations"], ParticleEmitter: ["emitter", "emitters"], VisualEffect: ["effect", "effects"], AudioSource: ["audio", "audio"], SequencePlayer: ["sequence", "sequences"], Skeleton2D: ["skeleton", "skeletons"] });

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
    static Attach(level, document, { target = null, particles = null, ui = null, audio = null, assets = null, resolve = null, camera = null, skeletons = null } = {}) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const systems = new SceneSystemsSet();
        const add = (/** @type {any} */ entity, /** @type {any} */ node, /** @type {string} */ slot, /** @type {string} */ list) => {
            /** @type {any} */ (systems)[list].push(entity);
            systems.byId.set(node.id, { ...(systems.byId.get(node.id) ?? {}), [slot]: entity });
            level?.AddEntity?.(entity);
        };
        const slots = /** @type {Record<string, string[]>} */ (SceneSystems.SLOTS);
        const componentOf = (/** @type {string} */ id, /** @type {string} */ name) => resolve?.(id, name) ?? (slots[name] ? /** @type {any} */ (systems.byId.get(id))?.[slots[name][0]] ?? null : null);
        const nodeObject = (/** @type {string} */ id) => { const node = doc.Node(id); return node ? target?.(node) ?? null : null; };
        for (const node of doc.Nodes()) {
            const components = doc.Components(node);
            const name = node.name ?? node.id;
            const object = target?.(node) ?? null;
            for (const [component, Type] of Object.entries(SceneSystems.COMPONENTS)) {
                if (!components[component]) continue;
                // Animation acts on the node's object; emitters and audio only need a position.
                const where = Type === AnimationPlayer || Type === Skeleton2D ? object : object ?? doc.WorldPosition(node);
                const [slot, list] = slots[component];
                // Each class reads the options it knows (renderer: its drawer factory; resolve, node, onCamera: animation and sequences).
                const options = { target: where, renderer: Type === Skeleton2D ? skeletons : particles, audio, assets, name, resolve: Type === SequencePlayer ? componentOf : (/** @type {string} */ name2) => componentOf(node.id, name2), node: nodeObject, onCamera: camera };
                add(new Type(components[component], /** @type {any} */ (options)), node, slot, list);
            }
            if (node.type === "UICanvas") {
                add(new UICanvas(components.UICanvas ?? {}, { elements: SceneSystems.UIElements(doc, node), renderer: ui, name }), node, "canvas", "canvases");
            }
        }
        systems.events = SceneEvents.Attach(doc, { systems, target, level });
        // Clip and sequence events also reach the scene's `on` lists.
        for (const [id, entry] of systems.byId) {
            if (entry.animation) { entry.animation.sceneEvents = systems.events; entry.animation.nodeId = id; }
            if (entry.sequence) entry.sequence.sceneEvents = systems.events;
        }
        if (systems.events.active) level?.AddEntity?.(systems.events);
        return systems;
    }

    /**
     * The `UIElement` descendants of a canvas node, parents first, as UICanvas `elements`.
     * @param {SceneDocument} doc @param {Record<string, any>} canvas
     */
    static UIElements(doc, canvas) {
        /** @type {{id: string, name: string, parent: string|null, settings: Record<string, any>}[]} */
        const result = [];
        const visit = (/** @type {string} */ parentId) => {
            for (const child of doc.Nodes({ parent: parentId })) {
                if (child.type !== "UIElement") continue;
                result.push({ id: child.id, name: child.name ?? child.id, parent: child.parent === canvas.id ? null : child.parent, settings: doc.Components(child).UIElement ?? {} });
                visit(child.id);
            }
        };
        visit(canvas.id);
        return result;
    }
}

/** What `SceneSystems.Attach` started, by kind and by node id. */
class SceneSystemsSet {
    constructor() {
        /** @type {AudioSource[]} */ this.audio = [];
        /** @type {ParticleEmitter[]} */ this.emitters = [];
        /** @type {VisualEffect[]} */ this.effects = [];
        /** @type {UICanvas[]} */ this.canvases = [];
        /** @type {AnimationPlayer[]} */ this.animations = [];
        /** @type {SequencePlayer[]} */ this.sequences = [];
        /** @type {Skeleton2D[]} */ this.skeletons = [];
        /** @type {Map<string, {audio?: AudioSource, emitter?: ParticleEmitter, effect?: VisualEffect, canvas?: UICanvas, animation?: AnimationPlayer, sequence?: SequencePlayer, skeleton?: Skeleton2D}>} */
        this.byId = new Map();
        /** @type {SceneEvents|null} The scene's Event → Action runtime (`on` lists; `Emit`, `On`). */
        this.events = null;
    }

    /** The systems of a node (by id or name). @param {string} id */
    Find(id) {
        if (this.byId.has(id)) return this.byId.get(id) ?? {};
        const named = this.All().find(entity => entity.name === id);
        if (!named) return {};
        for (const entry of this.byId.values()) if (Object.values(entry).includes(named)) return entry;
        return {};
    }

    /** Every system. */
    All() {
        return [...this.skeletons, ...this.animations, ...this.sequences, ...this.emitters, ...this.effects, ...this.audio, ...this.canvases];
    }
}
