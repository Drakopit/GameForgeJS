export class Level3D extends Level {
    /**
     * Points a camera along a sequence's camera shot: the shot node's position, looking down its
     * −Z axis; `shot.fov` (degrees) when given. CIN-02: with `layers` (the sequence's blending
     * shots, oldest first, see the `camera` track) the pose is the oldest shot's, mixed in turn
     * towards each later one by its weight: position linearly, direction by a spherical blend,
     * field of view linearly (a shot without `fov` keeps the one before it).
     * @param {any} camera - The level's PerspectiveCamera.
     * @param {any} target - The shot's node object (`{ root, meshes }` or a Transform3D).
     * @param {Record<string, any>} shot
     * @param {{layers?: {target: any, shot: Record<string, any>, weight: number}[]|null, lens?: CameraLens|null}} [options]
     *   `lens` (AAA-08): the active shot node's `CameraLens`: its depth of field and motion blur
     *   overrides go onto the camera (`camera.dof`, `camera.motionBlur`); a shot without one clears
     *   overrides an earlier lens set.
     */
    static FollowShot(camera: any, target: any, shot: Record<string, any>, { layers, lens }?: {
        layers?: {
            target: any;
            shot: Record<string, any>;
            weight: number;
        }[] | null;
        lens?: CameraLens | null;
    }): void;
    /**
     * CIN-02: the camera pose of blending shot layers (see FollowShot): `{ position, forward
     * (unit), fov }` (fov null when no layer has one and `fov` is not given), or null when no layer
     * has a transform. A pure function of the layers' nodes and weights.
     * @param {{target: any, shot?: Record<string, any>|null, weight: number}[]} layers
     * @param {number|null} [fov=null] - The field of view before the first layer with one.
     * @returns {{position: number[], forward: number[], fov: number|null}|null}
     */
    static ShotPose(layers: {
        target: any;
        shot?: Record<string, any> | null;
        weight: number;
    }[], fov?: number | null): {
        position: number[];
        forward: number[];
        fov: number | null;
    } | null;
    /**
     * MF-30: the camera shots of the scene's sequences (one per shot node and lens, in order) to draw
     * while the loading screen covers, so what a shot alone asks for (its lens's depth of field, the
     * passes and variants of what it sees) is compiled before the reveal instead of at the cut.
     * @param {{ Sequence(): any, Target?: (id: string) => any }[]} sequences - The scene's SequencePlayers.
     * @param {(id: string) => any} target - A node id's runtime object.
     * @param {Map<string, CameraLens>} lenses - The CameraLens of the camera nodes.
     * @returns {{ views: { target: any, shot: Record<string, any>, lens: CameraLens|null, clean: boolean }[], done: boolean, camera: PerspectiveCamera|null }|null}
     */
    static WarmupShots(sequences: {
        Sequence(): any;
        Target?: (id: string) => any;
    }[], target: (id: string) => any, lenses: Map<string, CameraLens>): {
        views: {
            target: any;
            shot: Record<string, any>;
            lens: CameraLens | null;
            clean: boolean;
        }[];
        done: boolean;
        camera: PerspectiveCamera | null;
    } | null;
    constructor({ canvasId, uiCanvasId, width, height, clearColor, useUI, usePhysics, }?: {
        canvasId?: string;
        uiCanvasId?: string;
        width?: number;
        height?: number;
        clearColor?: number[];
        useUI?: boolean;
        usePhysics?: boolean;
    });
    canvasId: string;
    uiCanvasId: string;
    width: number;
    height: number;
    clearColor: number[];
    useUI: boolean;
    usePhysics: boolean;
    screen3D: Screen3D;
    ui: any;
    renderer: WebGL3DRenderer;
    scene: any;
    camera: any;
    physics: PhysicsWorld3D;
    /**
     * Scene construction hook implemented by a game level.
     * @returns {void}
     */
    BuildScene(): void;
    /**
     * Builds the level from a scene file, exactly as the editor's 3D view draws it
     * (SceneManifest3D.Create: camera, background, fog, environment (sky), lights, objects), and starts the
     * scene's systems: animations, particle emitters, audio sources and UI canvases
     * (SceneSystems; each is the runtime class a game can also create in code). UI draws on the
     * level's UI screen (`useUI`). Positional audio hears from the camera.
     *
     * Nodes with a `Collider` and/or `RigidBody` become bodies of the level's `physics` world
     * (ScenePhysics3D; nothing happens with `usePhysics: false`), which moves them each fixed step.
     * `CharacterBody` / `CharacterController` nodes walk from input (ActionManager actions) and a
     * `FollowCamera` drives the level's camera (SceneCharacters3D), stepped after the physics.
     * `VehicleBody` nodes drive on their `VehicleWheel` child nodes at the physics' ticks, from a
     * `VehicleController`'s input (SceneVehicles3D); a `FollowCamera` following one reads its
     * speed and shake property (`chase`). `FreeFlyCamera` nodes (MF-20) fly the level's camera on
     * the frame update, with or without physics (`flyCameras`; a game turns one on and off with
     * `flyCameras.Find(id).enabled`).
     * Particle emitters with `collision: "scene"` hit the colliders of that world.
     * `Trigger` nodes then detect those bodies after each step and send `enter` / `stay` / `exit`
     * to their `on` lists (SceneTriggers3D, through `systems.events`).
     * `LapTimer` nodes time laps over those triggers or along a `Path3D` (SceneLapTimers3D; their
     * clocks advance first in each fixed step), and `PropertyBinding` components copy published
     * outputs (`vehicle.speedKmh`, `wheel.slip`, `lapTimer.lapTime`...) onto UI elements, audio,
     * emitters and lights once per frame, after the fixed steps and before drawing (SceneBindings).
     *
     * Last, the project scripts on the scene's nodes (SceneScripts, loaded by BootstrapGame) are
     * created with the Inspector's values on an entity per node (a SceneEntity carrying the node's
     * `object` and `mesh`), and their node references set to those entities, before any `OnStart`.
     *
     * The game's quality profile in use (`qualityProfiles`, MF-16) applies on the way: its
     * `renderer.pixelRatio` to the renderer, its `render`, `post` and `planarReflection` over the
     * scene's, its `lights`, `materials` and `components` over the nodes' (a `SceneDocument` view
     * with that `quality`; the scene's data is never copied or changed). Without one the scene is built exactly as authored.
     *
     * `settings.render` (SceneRenderSettings) configures the level's renderer: `exposure` and
     * `outputTransform` are written in place, a different `hdr` (or `aa`) recreates the renderer on
     * the same canvas, and `batch` is passed to SceneManifest3D.Create. Fields left out keep the
     * renderer as it is; a scene without `render` changes nothing. An invalid value throws a
     * SceneRenderSettingsError naming its path (e.g. `settings.render.outputTransform`) before
     * anything is built.
     *
     * `settings.post` (ScenePostSettings, SC1-23) `{ shader, properties }` sets the renderer's post
     * process (`SetPostProcess`) to that `.gfshader` (domain `post`, from resources.json `shaders`)
     * with those property values; `null` removes it; left out, the renderer keeps its own (and the
     * frame is unchanged). A shader that is missing, not `post`, or a wrong value throws a
     * SceneRenderSettingsError naming its path (e.g. `settings.post.shader`) before anything is built.
     *
     * An environment profile with `lighting.ibl` adds its EnvironmentLight (see Environment), baked
     * here with `renderer.BakeEnvironment` (a `.hdr` source must be loaded: list it in resources.json
     * `images`). Without `lighting.ibl` nothing changes.
     * @param {SceneDocument|Object|string} source - A scene, its JSON, or its resources.json name.
     * @returns {Object} SceneManifest3D content plus `systems`, `physics` (ScenePhysicsSet, null
     *   without a physics world), `characters` (SceneCharactersSet, null without one), `vehicles`
     *   (SceneVehiclesSet, null without a physics world), `flyCameras` (FreeFlyCameraSet; also kept
     *   as `sceneFlyCameras`), `pbd` (ScenePbdSet: PHY-01's `Cloth`,
     *   `Rope` and `HairStrands` nodes, stepped after the vehicles; also kept as `scenePbd`), `triggers`
     *   (SceneTriggersSet, null without a physics world), `laps` (SceneLapTimersSet), `bindings`
     *   (SceneBindingsSet; also kept as `sceneBindings`),
     *   `scripts` (SceneScriptsSet; also kept as `sceneScripts`),
     *   `document`, `render` (the SceneRenderSettings status, null without `settings.render`;
     *   also kept as `renderStatus`) and `post` (what `settings.post` applied, null without it;
     *   also kept as `postStatus`).
     * @example
     * BuildScene() {
     *     const { systems } = this.BuildFromScene("first_scene");
     *     this.hud = systems.Find("hud").canvas;
     * }
     */
    BuildFromScene(source: SceneDocument | any | string): any;
    sceneSystems: {
        audio: import("../../core/index.js").AudioSource[];
        emitters: import("../../core/index.js").ParticleEmitter[];
        effects: import("../../core/index.js").VisualEffect[];
        canvases: import("../../core/index.js").UICanvas[];
        animations: import("../../core/index.js").AnimationPlayer[];
        sequences: import("../../core/index.js").SequencePlayer[];
        skeletons: import("../../core/index.js").Skeleton2D[];
        byId: Map<string, {
            audio?: import("../../core/index.js").AudioSource;
            emitter?: import("../../core/index.js").ParticleEmitter;
            effect?: import("../../core/index.js").VisualEffect;
            canvas?: import("../../core/index.js").UICanvas;
            animation?: import("../../core/index.js").AnimationPlayer;
            sequence?: import("../../core/index.js").SequencePlayer;
            skeleton?: import("../../core/index.js").Skeleton2D;
        }>;
        events: import("../../core/index.js").SceneEvents | null;
        Find(id: string): {
            audio?: import("../../core/index.js").AudioSource;
            emitter?: import("../../core/index.js").ParticleEmitter;
            effect?: import("../../core/index.js").VisualEffect;
            canvas?: import("../../core/index.js").UICanvas;
            animation?: import("../../core/index.js").AnimationPlayer;
            sequence?: import("../../core/index.js").SequencePlayer;
            skeleton?: import("../../core/index.js").Skeleton2D;
        };
        All(): (import("../../core/index.js").Skeleton2D | import("../../core/index.js").ParticleEmitter | import("../../core/index.js").AudioSource | import("../../core/index.js").AnimationPlayer | import("../../core/index.js").SequencePlayer | import("../../core/index.js").VisualEffect | import("../../core/index.js").UICanvas)[];
    };
    scenePhysics: import("../index.js").ScenePhysicsSet;
    sceneCharacters: import("../index.js").SceneCharactersSet;
    sceneVehicles: import("../index.js").SceneVehiclesSet;
    /** @type {import("../Camera/FreeFlyCamera.js").FreeFlyCameraSet} The scene's FreeFlyCameras (by node id or name: `Find`). */
    sceneFlyCameras: import("../Camera/FreeFlyCamera.js").FreeFlyCameraSet;
    scenePbd: import("../index.js").ScenePbdSet;
    sceneLapTimers: import("../index.js").SceneLapTimersSet;
    sceneTriggers: import("../index.js").SceneTriggersSet;
    /** @type {import("../../core/Scene/SceneBindings.js").SceneBindingsSet|null} Evaluated each frame after the fixed steps (OnDrawn). */
    sceneBindings: import("../../core/Scene/SceneBindings.js").SceneBindingsSet | null;
    sceneBones: {
        animators: (import("../index.js").Skeleton3D | SkeletalAnimator)[];
        OnUpdate(): void;
    };
    /** @type {import("../../core/Scene/SceneScripts.js").SceneScriptsSet} The project scripts on the scene's nodes. */
    sceneScripts: import("../../core/Scene/SceneScripts.js").SceneScriptsSet;
    /**
     * MF-16: the game's quality profiles (its configuration's `quality`, see `QualityProfiles`),
     * shared by every level of the game. `BuildFromScene` builds with the one in use
     * (`qualityProfiles.Use(name)`; the configuration's `default` until then).
     * @returns {QualityProfiles}
     * @throws {import("../Quality/QualityProfiles.js").QualityProfileError} When the configuration's `quality` is invalid.
     */
    get qualityProfiles(): QualityProfiles;
    /** @type {PostSettingsStatus|null} What the last BuildFromScene applied from `settings.post` (null without it). */
    postStatus: PostSettingsStatus | null;
    /** @type {LevelRenderStatus|null} What the last BuildFromScene applied from `settings.render` (null without it). */
    renderStatus: LevelRenderStatus | null;
    OnFixedUpdate(dt: any): void;
    /**
     * What the loading screen waits for: the renderer's readiness (programs, textures, frames), not
     * ready while the camera shots are still warming up behind the loading screen (`warmup`).
     * @returns {import("../Render3D/Renderer/WebGL3DRenderer.js").RendererReadiness|null}
     */
    get readiness(): import("../Render3D/Renderer/WebGL3DRenderer.js").RendererReadiness | null;
    /** Draw with the displayed aspect ratio. Synchronous capture is opt-in. */
    RenderViewport({ capture }?: {
        capture?: boolean;
    }): any;
    /** Read the most recently drawn frame during the current task. */
    CapturePNG(): any;
    OnDrawn(): any;
    contextRestores: any;
    /** MF-13: true from a context loss until the restored context has a renderer. */
    get contextLost(): boolean;
    #private;
}
/**
 * `Level3D.renderStatus`: the Apply status plus whether the renderer was recreated and the batch used.
 */
export type LevelRenderStatus = Omit<RenderSettingsStatus, "exposure" | "outputTransform"> & {
    exposure: number | null;
    outputTransform: RenderSettingsStatus["outputTransform"] | null;
    recreated: boolean;
    batch: NonNullable<RenderSettings["batch"]>;
};
import { Level } from "../../core/Level/Level.js";
import { Screen3D } from "../Window/Screen3D.js";
import { WebGL3DRenderer } from "../Render3D/index.js";
import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { SkeletalAnimator } from "../Animation/SkeletalAnimator.js";
import { QualityProfiles } from "../Quality/QualityProfiles.js";
import type { PostSettingsStatus } from "../Render3D/Scene/SceneRenderSettings.js";
import { CameraLens } from "../Camera/CameraLens.js";
import { PerspectiveCamera } from "../Render3D/index.js";
import type { RenderSettingsStatus } from "../Render3D/Scene/SceneRenderSettings.js";
import type { RenderSettings } from "../Render3D/Scene/SceneRenderSettings.js";
