/**
 * Starts a 2D scene's systems (SceneSystems) for a 2D level: particles draw on the level's
 * screen, 2D skeletons draw on it (SkeletonRenderer2D), animations and emitters follow the
 * level's objects (by node id or name), and UI
 * canvases draw on the screen above the game.
 *
 * @example
 * const systems = SceneSystems2D.Attach(this, this.context.assets.jsons.first_scene, { objects: { player: this.player } });
 * systems.Find("hud").canvas.Set("score", 0);
 */
export class SceneSystems2D {
    /**
     * @param {any} level @param {any} document - Scene (document or JSON).
     * @param {{screen?: any, objects?: Record<string, any>, assets?: any, audio?: any}} [options]
     *   `objects`: the level's runtime objects by node id or name (the systems' targets).
     */
    static Attach(level: any, document: any, { screen, objects, assets, audio }?: {
        screen?: any;
        objects?: Record<string, any>;
        assets?: any;
        audio?: any;
    }): {
        audio: import("../index.js").AudioSource[];
        emitters: import("../index.js").ParticleEmitter[];
        effects: import("../index.js").VisualEffect[];
        canvases: import("../index.js").UICanvas[];
        animations: import("../index.js").AnimationPlayer[];
        sequences: import("../index.js").SequencePlayer[];
        skeletons: import("../index.js").Skeleton2D[];
        byId: Map<string, {
            audio?: import("../index.js").AudioSource;
            emitter?: import("../index.js").ParticleEmitter;
            effect?: import("../index.js").VisualEffect;
            canvas?: import("../index.js").UICanvas;
            animation?: import("../index.js").AnimationPlayer;
            sequence?: import("../index.js").SequencePlayer;
            skeleton?: import("../index.js").Skeleton2D;
        }>;
        events: import("../index.js").SceneEvents | null;
        Find(id: string): {
            audio?: import("../index.js").AudioSource;
            emitter?: import("../index.js").ParticleEmitter;
            effect?: import("../index.js").VisualEffect;
            canvas?: import("../index.js").UICanvas;
            animation?: import("../index.js").AnimationPlayer;
            sequence?: import("../index.js").SequencePlayer;
            skeleton?: import("../index.js").Skeleton2D;
        };
        All(): (import("../index.js").Skeleton2D | import("../index.js").ParticleEmitter | import("../index.js").AudioSource | import("../index.js").AnimationPlayer | import("../index.js").SequencePlayer | import("../index.js").VisualEffect | import("../index.js").UICanvas)[];
    };
}
