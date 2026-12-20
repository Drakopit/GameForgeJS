/** A distinct positive seed for emitter `index` of an effect seeded `seed`. @param {number} seed @param {number} index */
export function DeriveSeed(seed: number, index: number): number;
/**
 * Visual effect documents, `schema: "gameforge.vfx/1"`: a reusable particle effect made of one or
 * more emitters, stored as plain JSON (a `*.gfvfx.json` file listed in resources.json `jsons`) and
 * placed in a scene by a node's `VisualEffect` component (`{ "effect": "<jsons name>" }`).
 *
 * ```json
 * {
 *   "schema": "gameforge.vfx/1",
 *   "name": "forge-sparks",
 *   "duration": 2, "loop": true, "seed": 7,
 *   "quality": { "scale": [0.25, 0.5, 0.75, 1] },
 *   "emitters": [
 *     { "id": "sparks", "name": "Sparks", "rate": 30, "lifetime": [0.3, 0.7], "speed": [1.5, 3],
 *       "shape": "cone", "spread": 35, "gravity": [0, -6, 0], "blend": "additive",
 *       "colorOverLife": [[0, [1, 0.9, 0.5, 1]], [1, [1, 0.3, 0.05, 0]]], "sizeOverLife": [[0, 0.08], [1, 0.02]] },
 *     { "id": "glow", "texture": "spark", "frame": "fx:glow", "sheet": [4, 4], "shader": "ember", "startDelay": 0.2 }
 *   ]
 * }
 * ```
 *
 * An emitter takes every `ParticleEmitter` component field (SceneComponents: emission, shape,
 * motion, colour / size over life, rotation, material, `space`, `minQuality`), plus `id`, `name`,
 * `enabled` and `offset` (from the effect's origin). Emitters inherit the effect's `duration` and
 * `loop` unless they set their own. `quality.scale[level]` multiplies every emitter's rate and
 * bursts at environment quality `level` (0..3); `minQuality` drops an emitter below that level.
 *
 * Within version 1, unknown keys are kept and reported as warnings (forward compatibility); a
 * different major version is an error. The runtime never rewrites the document.
 */
export const VFX_SCHEMA: "gameforge.vfx/1";
export const VFX_SCHEMA_FAMILY: "gameforge.vfx";
export const VFX_SCHEMA_VERSION: 1;
/**
 * The `gameforge.vfx/1` contract: validation, field descriptors and new documents.
 * @example
 * const report = VisualEffectSpec.Validate(json);
 * if (!report.valid) console.warn(report.errors);
 */
export class VisualEffectSpec {
    /** Emitter field groups, in the order an editor shows them. */
    static GROUPS: readonly string[];
    /**
     * Effect-level field descriptors: `{ path, type, group, min?, max?, step?, default }`.
     * Types are the SceneComponents names (D5).
     */
    static Fields(): {
        default: any;
    }[];
    /**
     * Emitter field descriptors: the `ParticleEmitter` component schema (minus what the effect
     * controls) plus `id`, `name`, `enabled` and `offset`, each with its editor `group`
     * (emitter, emission, shape, motion, look, material, advanced).
     * @returns {Array<{key: string, path: string, type: string, group: string, default: any, min?: number, max?: number, step?: number, options?: string[], resource?: string}>}
     */
    static EmitterFields(): Array<{
        key: string;
        path: string;
        type: string;
        group: string;
        default: any;
        min?: number;
        max?: number;
        step?: number;
        options?: string[];
        resource?: string;
    }>;
    /** A new effect document with one emitter. @param {string} [name] */
    static Default(name?: string): {
        schema: string;
        name: string;
        duration: number;
        loop: boolean;
        seed: number;
        emitters: {
            id: string;
            name: any;
            rate: number;
            maxParticles: number;
            lifetime: number[];
            speed: number[];
            shape: string;
            shapeSize: number[];
            direction: number[];
            spread: number;
            gravity: number[];
            colorOverLife: (number | number[])[][];
            sizeOverLife: number[][];
            blend: string;
            sprite: string;
        }[];
    };
    /**
     * A new emitter: a soft warm fountain, with the fields an author usually changes written out.
     * @param {string} id @param {Record<string, any>} [values]
     */
    static NewEmitter(id: string, values?: Record<string, any>): {
        id: string;
        name: any;
        rate: number;
        maxParticles: number;
        lifetime: number[];
        speed: number[];
        shape: string;
        shapeSize: number[];
        direction: number[];
        spread: number;
        gravity: number[];
        colorOverLife: (number | number[])[][];
        sizeOverLife: number[][];
        blend: string;
        sprite: string;
    };
    /**
     * Checks a document against the contract. Never throws.
     * @param {unknown} json
     * @returns {VfxReport}
     */
    static Validate(json: unknown): VfxReport;
    /**
     * The ParticleEmitter settings of one emitter of an effect: the effect's duration / loop / seed
     * under the emitter's own values. `index` derives a distinct seed per emitter from the effect's.
     * @param {Record<string, any>} effect @param {Record<string, any>} emitter @param {number} index
     * @param {{loop?: boolean|null, seed?: number}} [options] - Overrides from the scene component.
     */
    static EmitterSettings(effect: Record<string, any>, emitter: Record<string, any>, index: number, { loop, seed }?: {
        loop?: boolean | null;
        seed?: number;
    }): Record<string, any>;
    /** The playing length of an effect: its `duration`, or its longest emitter's delay + duration. @param {any} effect */
    static Duration(effect: any): any;
}
/**
 * A playing `gameforge.vfx/1` effect: one ParticleEmitter per enabled emitter, drawn by the
 * renderer factory it is given (`ParticleRenderer3D` in 3D, `ParticleRenderer2D` in 2D), so the
 * editor's preview and the game run the same code. Scene nodes get one through their
 * `VisualEffect` component (SceneSystems); code can create one directly.
 *
 * Playback: `Play`, `Pause`, `Resume`, `Stop`, `Restart`, and `Seek(time)`, which restarts and
 * simulates in fixed steps, so the same seed and time show the same particles everywhere.
 *
 * @example
 * const fx = new VisualEffect({ effect: "forge-sparks" }, { target: anvil, renderer: e => new ParticleRenderer3D(scene, e), assets });
 * level.AddEntity(fx);
 * fx.Seek(1.5); // the same frame in the editor and in the game
 */
export class VisualEffect extends Component {
    /**
     * @param {Record<string, any>} [settings] - `VisualEffect` component values (`effect`, `playOnStart`, `loop`, `seed`, `timeScale`).
     * @param {{target?: any, renderer?: ((emitter: ParticleEmitter) => any)|null, assets?: any, name?: string, document?: any}} [options]
     *   `document`: the effect JSON (default: `assets.jsons[effect]`); `renderer`: an emitter's renderer factory.
     */
    constructor(settings?: Record<string, any>, { target, renderer, assets, name, document }?: {
        target?: any;
        renderer?: ((emitter: ParticleEmitter) => any) | null;
        assets?: any;
        name?: string;
        document?: any;
    });
    name: string;
    target: any;
    rendererFactory: (emitter: ParticleEmitter) => any;
    assets: any;
    settings: any;
    /** @type {import("./ParticleEmitter.js").ParticleCollider|null} What its `collision: "scene"` emitters hit (each emitter's `collider`). */
    collider: import("./ParticleEmitter.js").ParticleCollider | null;
    /** @type {ParticleEmitter[]} */
    emitters: ParticleEmitter[];
    /** Emitter ids, in the same order as `emitters`. @type {string[]} */
    ids: string[];
    document: any;
    time: number;
    playing: boolean;
    paused: boolean;
    started: boolean;
    quality: number;
    context: any;
    /** Applies new component values (editor changes). @param {Record<string, any>} settings */
    Configure(settings: Record<string, any>): void;
    /** The effect JSON named by `settings.effect` in the assets, or null. */
    Lookup(): any;
    /** The effect's playing length (seconds). */
    get duration(): any;
    /** Whether the effect loops (the component's `loop` over the document's). */
    get loop(): boolean;
    /** Live particles over every emitter. */
    get count(): number;
    /**
     * (Re)builds the emitters from an effect document. Invalid documents build nothing and report
     * through `problems`. When the effect was playing it seeks back to the time it was at, so an
     * edit in the editor shows at once without a jump.
     * @param {any} document
     */
    Load(document: any): this;
    /** Validation errors of the loaded document (empty when it is valid or absent). */
    problems: VfxIssue[];
    /** The emitter of an id. @param {string} id */
    Emitter(id: string): ParticleEmitter;
    /**
     * The effect's origin plus an offset (moved, turned and scaled with the target when it has a transform).
     * @param {number[]|null} offset
     */
    Point(offset: number[] | null): any[];
    /** The rate multiplier at a quality level. @param {number} level */
    QualityScale(level: number): any;
    /** Quality 0..3: scales emission and drops emitters under their `minQuality`. @param {number} level */
    SetQuality(level: number): void;
    /** @param {any} [context] */
    OnStart(context?: any): void;
    /** Loads the named effect from the assets when nothing is loaded yet (code that plays before OnStart). */
    EnsureLoaded(): this;
    /** Plays from the start. */
    Play(): void;
    /** Holds every particle still (Resume continues). */
    Pause(): void;
    Resume(): void;
    /** Stops emitting; `clear` also removes the live particles. @param {{clear?: boolean}} [options] */
    Stop({ clear }?: {
        clear?: boolean;
    }): void;
    /** Clears and plays again with the same random sequence. */
    Restart(): void;
    /**
     * Shows the effect `time` seconds after a restart, deterministically (fixed steps, same seeds).
     * Keeps the paused state, so scrubbing a paused effect stays paused.
     * @param {number} time
     */
    Seek(time: number): void;
    /** Copies the particles to the renderers without advancing them. */
    Sync(): void;
    /** @param {number} dt */
    OnUpdate(dt?: number): void;
}
export type VfxIssue = {
    path: string;
    message: string;
};
export type VfxReport = {
    valid: boolean;
    errors: VfxIssue[];
    warnings: VfxIssue[];
};
import { Component } from "../Component.js";
import { ParticleEmitter } from "./ParticleEmitter.js";
