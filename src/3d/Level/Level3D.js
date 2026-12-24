import { Level } from "../../core/Level/Level.js";
import { Screen3D } from "../Window/Screen3D.js";
import { PerspectiveCamera, Scene3D, WebGL3DRenderer } from "../Render3D/index.js";
import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { ScenePhysics3D } from "../Physics/ScenePhysics3D.js";
import { SceneCharacters3D } from "../Character/SceneCharacters3D.js";
import { SceneVehicles3D } from "../Vehicle/SceneVehicles3D.js";
import { SceneTriggers3D } from "../Physics/SceneTriggers3D.js";
import { SceneLapTimers3D } from "../Race/SceneLapTimers3D.js";
import { ScenePbd3D } from "../Pbd/ScenePbd3D.js";
import "../NodeComponents.js";
import { SceneManifest3D } from "../Render3D/Scene/SceneManifest3D.js";
import { SceneRenderSettings, ScenePostSettings } from "../Render3D/Scene/SceneRenderSettings.js";
import { ParticleRenderer3D, Particles3D } from "../Effects/ParticleRenderer3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { SceneSystems } from "../../core/Scene/SceneSystems.js";
import { SceneBindings } from "../../core/Scene/SceneBindings.js";
import { SceneScripts } from "../../core/Scene/SceneScripts.js";
import { SkeletalAnimator } from "../Animation/SkeletalAnimator.js";
import { SceneBones3D } from "../Animation/SceneBones3D.js";
import { CAMERA_LENS_COMPONENT, CameraLens } from "../Camera/CameraLens.js";
import { FreeFlyCamera } from "../Camera/FreeFlyCamera.js";
import { QualityProfiles } from "../Quality/QualityProfiles.js";

/**
 * Base level for current Render3D games with optional canvas UI and physics.
 *
 * Extend this class and implement `BuildScene()` to add objects, lights and
 * skies; the standard level lifecycle renders and disposes the scene.
 *
 * @param {Object} [options] - Canvas, rendering and simulation settings.
 * @param {string} [options.canvasId="gameCanvas3D"] - Render canvas identifier.
 * @param {string} [options.uiCanvasId="gameCanvasUI"] - Overlay UI canvas identifier.
 * @param {number} [options.width=960] - Logical render width.
 * @param {number} [options.height=540] - Logical render height.
 * @param {number[]} [options.clearColor] - RGBA clear color.
 * @param {boolean} [options.useUI=true] - Whether to create `ScreenUI`.
 * @param {boolean} [options.usePhysics=true] - Whether to create `PhysicsWorld3D`.
 * @example
 * class FirstLevel extends Level3D {
 *     BuildScene() {
 *         this.scene.Add(new DirectionalLight({ castShadow: true }));
 *     }
 * }
 */
/** MF-30: at most this many frames per camera shot behind the loading screen (see Level3D.WarmupShots). */
const WARMUP_DRAWS_PER_VIEW = 8;

export class Level3D extends Level {
    constructor({
        canvasId = "gameCanvas3D",
        uiCanvasId = "gameCanvasUI",
        width = 960,
        height = 540,
        clearColor = [0.02, 0.025, 0.04, 1],
        useUI = true,
        usePhysics = true,
    } = {}) {
        super();
        this.canvasId = canvasId;
        this.uiCanvasId = uiCanvasId;
        this.width = width;
        this.height = height;
        this.clearColor = clearColor;
        this.useUI = useUI;
        this.usePhysics = usePhysics;
    }

    OnStart(context = this.context) {
        this.context = context;
        document.title = this.caption ?? document.title;
        this.screen3D = new Screen3D(this.canvasId, this.width, this.height, { config: context?.config });
        if (!this.screen3D.Canvas.style.position) Object.assign(this.screen3D.Canvas.style,{position:'absolute',left:'0px',top:'0px'});
        this.screen3D.Canvas.style.zIndex = "1";

        if (this.useUI) {
            const createUI = context?.services.get("createUI");
            if (!createUI) throw new Error("Level3D with useUI requires module2D(), or set useUI: false.");
            this.ui = createUI(this.uiCanvasId, this.width, this.height, 2);
        }

        this.renderer = new WebGL3DRenderer(this.screen3D.Canvas, {
            clearColor: this.clearColor,
            assets: context?.assets,
        });
        // MF-13: a lost WebGL context is covered by the loading screen and rebuilt when restored.
        this.screen3D.Canvas.addEventListener("webglcontextlost", this.#onContextLost);
        this.screen3D.Canvas.addEventListener("webglcontextrestored", this.#onContextRestored);
        this.scene = new Scene3D({ backgroundColor: this.clearColor });
        this.camera = new PerspectiveCamera({
            aspect: this.width / this.height,
            position: [0, 4, 10],
            target: [0, 0, 0],
        });
        this.scene.Add(this.camera);
        this.physics = this.usePhysics ? new PhysicsWorld3D() : null;

        this.BuildScene();
        super.OnStart(context);
    }

    /**
     * Scene construction hook implemented by a game level.
     * @returns {void}
     */
    BuildScene() {}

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
    BuildFromScene(source) {
        const assets = this.context?.assets ?? null;
        const data = typeof source === "string" ? assets?.jsons?.[source] : source;
        if (!data) throw new Error(`Scene "${source}" is not loaded (list it in resources.json).`);
        // MF-16: the game's quality profile in use, applied to a view of the scene (never a copy of it).
        const quality = this.qualityProfiles.Active();
        const given = data instanceof SceneDocument ? data : null;
        const document = given && given.quality === quality ? given
            : new SceneDocument(given ? given.data : data, { quality, ...(given ? { prefabs: given.library } : {}) });
        if (quality?.renderer.pixelRatio !== undefined && this.renderer) this.renderer.pixelRatio = quality.renderer.pixelRatio;
        const post = this.#preparePost(quality ? quality.Post(document.settings.post) : document.settings.post, assets);
        const render = this.#applyRenderSettings(quality ? quality.Render(document.settings.render) : document.settings.render);
        if (post && this.renderer) this.renderer.SetPostProcess(post.material);
        const manifest = document.ToManifest3D();
        // MF-16: the profile's planar reflection over the scene's plane (null: no plane).
        if (quality && quality.planarReflection !== undefined) {
            const plane = quality.PlanarReflection(manifest.planarReflection);
            if (plane) manifest.planarReflection = plane;
            else delete manifest.planarReflection;
        }
        const content = SceneManifest3D.Create(manifest, {
            aspect: this.width / this.height, assets,
            ...(render?.batch !== undefined ? { batch: render.batch } : {}),
        });
        this.scene = content.scene;
        this.camera = content.camera;
        // The environment's image-based light (`lighting.ibl`) is baked now, not on the first frame.
        const ibl = content.environment?.ibl;
        /** The environment light baked into the renderer (baked again after a context restore). */
        this.#bakedEnvironment = ibl ?? null;
        if (ibl && this.renderer) this.renderer.BakeEnvironment(ibl, this.scene);
        // ANI-02: authored skeletons exist before the animation players bind their `bones/…` tracks.
        SceneBones3D.Skeletons(document, { target: node => content.nodes.get(node.id) ?? content.transforms?.get(node.id) ?? null });
        /** @type {any} Filled once every system exists (sequence and animation bindings resolve lazily). */
        const runtime = {};
        /** @type {any} The camera shot applied last (CIN-02: a change without a blend is a cut). */
        let lastShot;
        // AAA-08: Camera3D nodes' lenses (depth of field / motion blur overrides while a shot looks
        // through them), and the scene's dof focusTarget node id resolved to its object.
        const nodeObject = id => content.nodes.get(id) ?? content.transforms?.get(id) ?? null;
        const lenses = new Map(document.Nodes().filter(node => document.Components(node)[CAMERA_LENS_COMPONENT])
            .map(node => [node.id, new CameraLens(document.Components(node)[CAMERA_LENS_COMPONENT], { node: nodeObject })]));
        runtime.lenses = lenses;
        const focus = this.renderer?.dof?.focusTarget;
        if (typeof focus === "string" && focus) this.renderer.dof.focusTarget = nodeObject(focus) ?? focus;
        const systems = SceneSystems.Attach(this, document, {
            // A node's runtime object: its built meshes ({ root, meshes, model }) or, for group
            // and effect nodes, its Transform3D.
            target: node => Level3D.#animatedTarget(node, document, content.nodes.get(node.id) ?? content.transforms?.get(node.id) ?? null),
            particles: emitter => new ParticleRenderer3D(this.scene, emitter),
            resolve: (id, component) => runtime.systems ? Level3D.#runtimeObject(id, component, runtime) : null,
            camera: (target, shot, time, layers) => {
                // CIN-02: a hard cut (another shot, no blend) restarts the temporal history (TAA,
                // motion-blur velocity), so the new shot does not smear the previous one.
                if (lastShot !== undefined && shot !== lastShot && !(layers?.length > 1)) this.renderer?.ResetTaaHistory?.();
                lastShot = shot;
                // AAA-08: the active shot's CameraLens overrides go onto the camera.
                Level3D.FollowShot(this.camera, target, shot, { layers, lens: lenses.get(String(shot?.camera ?? "")) ?? null });
            },
        });
        runtime.systems = systems;
        // MF-30: the sequences' camera shots, drawn once each while the loading screen covers (see OnDrawn).
        this.#warmup = Level3D.WarmupShots(systems.sequences, nodeObject, lenses);
        if (this.#warmup) this.#warmup.lastFrame = this.renderer?.readiness?.frames ?? 0;
        // AAA-10: a Waterfall3D's mist (soft particles) at its impact point.
        for (const node of content.nodes.values()) {
            const falls = node?.waterfall;
            if (falls && falls.settings.mist > 0) falls.mist = this.AddEntity(Particles3D(this.scene, falls.mistSettings, { target: () => falls.impact, name: `${falls.name} mist` }));
        }
        if (systems.audio.some(source => source.settings.spatial)) {
            const camera = () => this.camera;
            this.AddEntity({
                OnUpdate: () => {
                    const view = camera(), audio = systems.audio[0]?.audio;
                    if (!view || !audio) return;
                    const forward = view.target ? view.target.map((value, index) => value - view.position[index]) : [0, 0, -1];
                    audio.SetListener(view.position, forward);
                },
            });
        }
        this.sceneSystems = systems;
        // `collision: "scene"` particles hit the physics world's colliders (SC2-11).
        if (this.physics) {
            for (const emitter of systems.emitters) emitter.collider = this.physics;
            for (const effect of systems.effects) {
                effect.collider = this.physics;
                for (const emitter of effect.emitters) emitter.collider = this.physics;
            }
        }
        const nodeTarget = node => content.nodes.get(node.id) ?? content.transforms?.get(node.id) ?? null;
        const physics = this.physics ? ScenePhysics3D.Attach(this.physics, document, { target: nodeTarget }) : null;
        this.scenePhysics = physics;
        const characters = this.physics ? SceneCharacters3D.Attach(this.physics, document, { target: nodeTarget, physics, camera: () => this.camera }) : null;
        if (characters && (characters.characters.length || characters.cameras.length)) this.AddEntity(characters);
        this.sceneCharacters = characters;
        const vehicles = this.physics ? SceneVehicles3D.Attach(this.physics, document, { target: nodeTarget, physics }) : null;
        if (vehicles?.vehicles.length) this.AddEntity(vehicles);
        // A chase FollowCamera on a vehicle reads its speed and shake property from the VehicleBody.
        for (const camera of characters?.cameras ?? []) {
            const vehicle = vehicles?.vehicles.find(candidate => candidate.transform === camera.target);
            if (vehicle) camera.source = vehicle;
        }
        this.sceneVehicles = vehicles;
        // MF-20: FreeFlyCamera nodes fly the level's camera on the frame update (no physics needed).
        const flyCameras = FreeFlyCamera.Attach(document, { camera: () => this.camera, terrain: node => content.nodes.get(node.id)?.terrain ?? null });
        if (flyCameras.active) this.AddEntity(flyCameras);
        /** @type {import("../Camera/FreeFlyCamera.js").FreeFlyCameraSet} The scene's FreeFlyCameras (by node id or name: `Find`). */
        this.sceneFlyCameras = flyCameras;
        // PHY-01: cloth, ropes and hair, stepped after the physics world, characters and vehicles.
        const pbd = ScenePbd3D.Attach(this.physics, document, { target: nodeTarget, scene: this.scene, physics });
        if (pbd.active) this.AddEntity(pbd);
        this.scenePbd = pbd;
        // Lap clocks advance before the triggers check the step, so a crossing carries the step's time.
        const laps = SceneLapTimers3D.Attach(document, { events: systems.events, physics, target: nodeTarget });
        if (laps.active) this.AddEntity(laps);
        this.sceneLapTimers = laps;
        const triggers = this.physics ? SceneTriggers3D.Attach(this.physics, document, { target: nodeTarget, events: systems.events, physics }) : null;
        if (triggers?.active) this.AddEntity(triggers);
        this.sceneTriggers = triggers;
        const lights = new Map(document.Nodes({ type: "Light3D" }).map((node, index) => [node.id, content.lights?.[index] ?? null]));
        Object.assign(runtime, { vehicles, laps, triggers, lights });
        const bindings = SceneBindings.Attach(document, { resolve: (id, component) => Level3D.#runtimeObject(id, component, { systems, vehicles, laps, triggers, lights, lenses }) });
        /** @type {import("../../core/Scene/SceneBindings.js").SceneBindingsSet|null} Evaluated each frame after the fixed steps (OnDrawn). */
        this.sceneBindings = bindings.active ? bindings : null;
        // ANI-01: bone sockets and IK on glTF models, re-posed each frame after the animation players.
        const bones = SceneBones3D.Attach(document, { target: nodeTarget });
        if (bones.animators.length) this.AddEntity(bones);
        this.sceneBones = bones;
        const scripts = SceneScripts.Attach(this, document, { object: nodeTarget });
        /** @type {import("../../core/Scene/SceneScripts.js").SceneScriptsSet} The project scripts on the scene's nodes. */
        this.sceneScripts = scripts;
        return { ...content, systems, physics, characters, vehicles, flyCameras, pbd, triggers, laps, bindings, bones, scripts, document, render: this.renderStatus, post: this.postStatus };
    }

    /**
     * MF-16: the game's quality profiles (its configuration's `quality`, see `QualityProfiles`),
     * shared by every level of the game. `BuildFromScene` builds with the one in use
     * (`qualityProfiles.Use(name)`; the configuration's `default` until then).
     * @returns {QualityProfiles}
     * @throws {import("../Quality/QualityProfiles.js").QualityProfileError} When the configuration's `quality` is invalid.
     */
    get qualityProfiles() {
        return QualityProfiles.Of(this.context?.config);
    }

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
    static FollowShot(camera, target, shot, { layers = null, lens = null } = {}) {
        if (!camera) return;
        const pose = Level3D.ShotPose(layers?.length ? layers : [{ target, shot, weight: 1 }], camera.fov);
        if (!pose) return;
        if (lens) { lens.ApplyTo(camera); camera.lensSource = lens; }
        else if (camera.lensSource) { camera.dof = camera.motionBlur = null; camera.lensSource = null; }
        const [x, y, z] = pose.position, f = pose.forward;
        camera.SetPosition(x, y, z);
        camera.LookAt([x + f[0], y + f[1], z + f[2]]);
        if (Number.isFinite(pose.fov) && camera.fov !== pose.fov) { camera.fov = pose.fov; camera.UpdateProjection?.(); }
    }

    /**
     * CIN-02: the camera pose of blending shot layers (see FollowShot): `{ position, forward
     * (unit), fov }` (fov null when no layer has one and `fov` is not given), or null when no layer
     * has a transform. A pure function of the layers' nodes and weights.
     * @param {{target: any, shot?: Record<string, any>|null, weight: number}[]} layers
     * @param {number|null} [fov=null] - The field of view before the first layer with one.
     * @returns {{position: number[], forward: number[], fov: number|null}|null}
     */
    static ShotPose(layers, fov = null) {
        const pose = Level3D.#pose;
        let found = false;
        pose.fov = Number.isFinite(fov) ? fov : null;
        for (const layer of layers) {
            const transform = layer.target?.root ?? layer.target?.transform ?? layer.target;
            if (typeof transform?.GetMatrix !== "function") continue;
            const m = transform.GetMatrix(Level3D.#shotMatrix);
            let fx = -m[8], fy = -m[9], fz = -m[10];
            const length = Math.hypot(fx, fy, fz) || 1;
            fx /= length; fy /= length; fz /= length;
            const shotFov = Number.isFinite(layer.shot?.fov) ? layer.shot.fov : pose.fov;
            const w = found ? Math.min(1, Math.max(0, layer.weight)) : 1;
            if (!found || w >= 1) {
                pose.position[0] = m[12]; pose.position[1] = m[13]; pose.position[2] = m[14];
                pose.forward[0] = fx; pose.forward[1] = fy; pose.forward[2] = fz;
                pose.fov = shotFov;
                found = true;
                continue;
            }
            for (let k = 0; k < 3; k++) pose.position[k] += (m[12 + k] - pose.position[k]) * w;
            // Spherical blend of the two directions (normalized linear when nearly parallel).
            const a = pose.forward, dot = Math.max(-1, Math.min(1, a[0] * fx + a[1] * fy + a[2] * fz));
            const angle = Math.acos(dot);
            if (angle > 1e-4 && Math.sin(angle) > 1e-6) {
                const s0 = Math.sin((1 - w) * angle) / Math.sin(angle), s1 = Math.sin(w * angle) / Math.sin(angle);
                a[0] = a[0] * s0 + fx * s1; a[1] = a[1] * s0 + fy * s1; a[2] = a[2] * s0 + fz * s1;
            } else { a[0] += (fx - a[0]) * w; a[1] += (fy - a[1]) * w; a[2] += (fz - a[2]) * w; }
            const n = Math.hypot(a[0], a[1], a[2]) || 1;
            a[0] /= n; a[1] /= n; a[2] /= n;
            if (Number.isFinite(shotFov)) pose.fov = Number.isFinite(pose.fov) ? pose.fov + (shotFov - pose.fov) * w : shotFov;
        }
        return found ? pose : null;
    }

    static #pose = { position: [0, 0, 0], forward: [0, 0, -1], fov: /** @type {number|null} */ (null) };

    static #shotMatrix = new Float32Array(16);

    /**
     * A node with an AnimationPlayer that plays glTF clips gets a `SkeletalAnimator` on its model
     * (the pose its `bones/…` tracks write).
     * @param {any} node @param {SceneDocument} document @param {any} object
     */
    static #animatedTarget(node, document, object) {
        const clips = document.Components(node).AnimationPlayer?.clips;
        if (object?.model?.sourceAsset?.nodes?.length && !object.model.animator && Array.isArray(clips) && clips.some(clip => clip?.gltf)) {
            object.model.animator = new SkeletalAnimator(object.model);
        }
        return object;
    }

    /** A node's runtime object for one of its components (a PropertyBinding's source or target), or null. */
    static #runtimeObject(id, component, { systems, vehicles, laps, triggers, lights, lenses }) {
        switch (component) {
            case CAMERA_LENS_COMPONENT: return lenses?.get(id) ?? null;
            case "VehicleBody": return vehicles?.Find(id).vehicle ?? null;
            case "VehicleWheel": return vehicles?.Find(id).wheel ?? null;
            case "VehicleController": return vehicles?.Find(id).controller ?? null;
            case "LapTimer": return laps?.Find(id) ?? null;
            case "Trigger": return triggers?.Find(id) ?? null;
            case "Light": return lights.get(id) ?? null;
            case "UIElement": {
                for (const canvas of systems.canvases) { const element = canvas.Element(id); if (element) return element; }
                return null;
            }
            case "UICanvas": return systems.byId.get(id)?.canvas ?? null;
            default: {
                const slot = SceneSystems.SLOTS[component]?.[0];
                return slot ? systems.byId.get(id)?.[slot] ?? null : null;
            }
        }
    }

    /**
     * Parses `settings.post` and creates its material (throws with the path), before anything is
     * applied or built. Null without `post`.
     * @returns {{material: import("../Render3D/Material/ShaderMaterial.js").ShaderMaterial|null}|null}
     */
    #preparePost(value, assets) {
        /** @type {PostSettingsStatus|null} What the last BuildFromScene applied from `settings.post` (null without it). */
        this.postStatus = null;
        if (value === undefined) return null;
        const parsed = ScenePostSettings.Parse(value);
        const { material, warnings } = ScenePostSettings.Create(parsed.settings ?? null, assets);
        this.postStatus = {
            shader: parsed.settings?.shader ?? null,
            properties: Object.keys(parsed.settings?.properties ?? {}).filter(name => material?.asset.GetProperty(name)),
            warnings: [...parsed.warnings, ...warnings],
        };
        for (const issue of this.postStatus.warnings) console.warn(`[GameForgeJS] ${issue.path}: ${issue.message}`);
        return { material };
    }

    /**
     * Parses `settings.render` (throws with the path) and applies it to the renderer.
     * @returns {import("../Render3D/Scene/SceneRenderSettings.js").RenderSettings|null} The parsed settings.
     */
    #applyRenderSettings(value) {
        /** @type {LevelRenderStatus|null} What the last BuildFromScene applied from `settings.render` (null without it). */
        this.renderStatus = null;
        if (value === undefined) return null;
        const { settings, warnings } = SceneRenderSettings.Parse(value);
        if (this.renderer) {
            const result = SceneRenderSettings.Apply(this.renderer, settings);
            this.renderer = result.renderer;
            this.renderStatus = { ...result.status, recreated: result.recreated, batch: settings.batch ?? false, warnings: [...warnings, ...result.status.warnings] };
        } else {
            this.renderStatus = { hdr: null, exposure: null, outputTransform: null, aa: null, bloom: null, ao: null, volumetric: null, ssr: null, taa: null, localShadows: null, contactShadows: null, motionBlur: null, dof: null, lensFlare: null, clusteredLighting: null, recreated: false, batch: settings.batch ?? false, warnings };
        }
        for (const issue of this.renderStatus.warnings) console.warn(`[GameForgeJS] ${issue.path}: ${issue.message}`);
        return settings;
    }

    OnUpdate(dt) {
        super.OnUpdate(dt);
        // A scene's Environment (from settings.environment) follows the game clock, unless a
        // GameObject owns it (then its OnUpdate runs it).
        const environment = this.scene?.environment;
        if (environment && !environment.owner) environment.Update(dt);
    }

    OnFixedUpdate(dt) {
        this.physics?.Step(dt);
        super.OnFixedUpdate(dt);
    }

    /**
     * The views drawn while the loading screen covers (MF-30, see `WarmupShots`): `{ views, done }`.
     * `lastFrame`: the renderer's frame count at the last shot drawn.
     * `mainAsked` / `views[i].asked`: drawn once in the request sweep (see #drawWarmup).
     * @type {{ views: { target: any, shot: Record<string, any>, lens: CameraLens|null, clean: boolean, asked?: boolean }[], done: boolean, camera: PerspectiveCamera|null, lastFrame?: number, mainAsked?: boolean }|null}
     */
    #warmup = null;

    /**
     * MF-30: the camera shots of the scene's sequences (one per shot node and lens, in order) to draw
     * while the loading screen covers, so what a shot alone asks for (its lens's depth of field, the
     * passes and variants of what it sees) is compiled before the reveal instead of at the cut.
     * @param {{ Sequence(): any, Target?: (id: string) => any }[]} sequences - The scene's SequencePlayers.
     * @param {(id: string) => any} target - A node id's runtime object.
     * @param {Map<string, CameraLens>} lenses - The CameraLens of the camera nodes.
     * @returns {{ views: { target: any, shot: Record<string, any>, lens: CameraLens|null, clean: boolean }[], done: boolean, camera: PerspectiveCamera|null }|null}
     */
    static WarmupShots(sequences, target, lenses) {
        const views = [], seen = new Set();
        for (const player of sequences ?? []) {
            let sequence = null;
            try { sequence = player.Sequence?.() ?? null; } catch { sequence = null; }
            for (const track of sequence?.tracks ?? []) {
                if (track.kind !== "camera") continue;
                for (const shot of track.shots ?? []) {
                    const id = String(shot.camera ?? "");
                    // The object the player itself follows (Level3D.#animatedTarget), else the node's.
                    const node = id ? (player.Target?.(id) ?? target(id)) : null;
                    const key = `${id}\u0000${shot.fov ?? ""}`;
                    if (!node || seen.has(key)) continue;
                    seen.add(key);
                    views.push({ target: node, shot, lens: lenses.get(id) ?? null, clean: false });
                }
            }
        }
        return views.length ? { views, done: false, camera: null } : null;
    }

    /**
     * What the loading screen waits for: the renderer's readiness (programs, textures, frames), not
     * ready while the camera shots are still warming up behind the loading screen (`warmup`).
     * @returns {import("../Render3D/Renderer/WebGL3DRenderer.js").RendererReadiness|null}
     */
    get readiness() {
        // MF-13: nothing is ready while the context is lost (the loading screen keeps covering).
        if (this.#lostRenderer) return { ...(this.renderer?.readiness ?? {}), ready: false, contextLost: true };
        const readiness = this.renderer?.readiness ?? null;
        const warmup = this.#warmup;
        if (!readiness || !warmup || warmup.done || !this.context?.loading?.covering) return readiness;
        // A level whose frames do not go through OnDrawn / RenderViewport draws no shot: not waited for.
        if (readiness.frames - (warmup.lastFrame ?? 0) > 3) { warmup.done = true; return readiness; }
        const pending = warmup.views.filter(view => !view.clean).length;
        return { ...readiness, ready: false, warmup: { views: warmup.views.length, pending } };
    }

    /**
     * MF-30: while the loading screen covers, a frame draws the next camera shot that still asks for
     * programs (through a camera of its own, so the level's camera and its TAA history are left as
     * they are), until every shot drew a frame that started with no program linking and asked for
     * no new one (at most WARMUP_DRAWS_PER_VIEW such frames each).
     *
     * Phase 4 (warm open): the views are first asked for in one sweep, without waiting: the level's
     * own view (what the reveal shows) first, then one frame of each shot. Every program they need is
     * then submitted at once, the main view's first, and the driver links them in parallel (or loads
     * them from its cache) instead of one shot's programs after another's had all linked. The
     * settle sweep above follows unchanged, so nothing is left to compile after the reveal.
     * @returns {any} The renderer's frame result, or undefined when nothing is left to warm up
     *   (or when this frame is the level's own view: the caller draws it).
     */
    #drawWarmup() {
        const warmup = this.#warmup;
        if (!warmup || warmup.done || !this.context?.loading?.covering) return undefined;
        const renderer = this.renderer;
        const pipeline = renderer?.programPipeline;
        if (!pipeline) { warmup.done = true; return undefined; }
        // The level's own view first: the caller draws it this frame, as after the warm-up.
        if (!warmup.mainAsked) { warmup.mainAsked = true; return undefined; }
        const unasked = warmup.views.find(item => !item.asked);
        const view = unasked ?? warmup.views.find(item => !item.clean);
        if (!view) { warmup.done = true; return undefined; }
        const main = this.camera;
        const camera = warmup.camera ??= new PerspectiveCamera({ fov: main.fov, aspect: main.aspect, near: main.near, far: main.far });
        camera.aspect = main.aspect; camera.near = main.near; camera.far = main.far; camera.fov = main.fov;
        Level3D.FollowShot(camera, view.target, view.shot, { lens: view.lens });
        const requested = pipeline.stats.requested;
        // A frame drawn while programs link skips what waits for them (and asks for it later):
        // only a frame that starts with nothing linking says whether the view still asks for more.
        const settled = !unasked && pipeline.pendingCount === 0;
        const draw = renderer.RenderFrame ? renderer.RenderFrame(this.scene, camera) : renderer.Render(this.scene, camera);
        warmup.lastFrame = renderer.readiness?.frames ?? 0;
        if (unasked) view.asked = true;
        else if (settled) {
            view.draws = (view.draws ?? 0) + 1;
            // Done when such a frame asked for no new program (bounded: a view that keeps asking is
            // left to the loading screen's own settle and limit).
            view.clean = pipeline.stats.requested === requested || view.draws >= WARMUP_DRAWS_PER_VIEW;
        }
        if (warmup.views.every(item => item.clean)) warmup.done = true;
        return draw;
    }

    /** Draw with the displayed aspect ratio. Synchronous capture is opt-in. */
    RenderViewport({ capture = false } = {}) {
        if (this.#lostRenderer) return;
        // MF-32: behind the loading screen, at most one frame in flight while programs link.
        if (!capture && this.#holdCoveredFrame()) return;
        this.#prepareTextures();
        // MF-30: behind the loading screen, the sequences' camera shots draw first, one per frame.
        if (!capture) {
            const warm = this.#drawWarmup();
            if (warm !== undefined) return this.#fenceCoveredFrame(warm);
        }
        const { canvas } = this.renderer;
        const aspect = canvas.clientWidth && canvas.clientHeight
            ? canvas.clientWidth / canvas.clientHeight : canvas.width / Math.max(1, canvas.height);
        this.camera.UpdateProjection(aspect);
        if (!capture && this.renderer.RenderFrame) return this.#fenceCoveredFrame(this.renderer.RenderFrame(this.scene, this.camera));
        this.renderer.Render(this.scene, this.camera);
    }

    /** Read the most recently drawn frame during the current task. */
    CapturePNG() { return this.renderer.canvas.toDataURL("image/png"); }

    OnDrawn() {
        // Once per frame, after this frame's fixed steps: the HUD, sounds and effects read the step's state.
        this.sceneBindings?.Evaluate();
        if (this.#lostRenderer || this.#holdCoveredFrame()) { this.ui?.Refresh(); return undefined; }
        this.#prepareTextures();
        // MF-30: behind the loading screen, the sequences' camera shots draw first, one per frame.
        const warm = this.#drawWarmup();
        if (warm !== undefined) {
            this.ui?.Refresh();
            return this.#fenceCoveredFrame(warm);
        }
        const draw = this.renderer.RenderFrame
            ? this.renderer.RenderFrame(this.scene, this.camera)
            : this.renderer.Render(this.scene, this.camera);
        this.ui?.Refresh();
        return this.#fenceCoveredFrame(draw);
    }

    /** MF-32: the fence after the last frame drawn behind the loading screen while programs linked. @type {WebGLSync|null} */
    #coveredFence = null;

    /**
     * MF-32: covered frames are paced while programs link. Behind the loading screen nothing waits
     * for the GPU (no synchronous query), so without pacing the loop submits a new frame on every
     * animation frame while the GPU process still executes the previous ones next to the driver's
     * compiles and links: the frames queue up, and the link completions (seen only after what was
     * queued before them) arrive seconds late. So while a program links, a covered frame whose
     * predecessor the GPU has not finished (its fence, read without waiting) draws nothing: it only
     * completes the finished links. At most one frame is in flight; once nothing links (and after
     * the reveal) every frame draws, so the loading screen's settle sees the real frame rate.
     * @returns {boolean} True when this frame draws nothing.
     */
    #holdCoveredFrame() {
        const fence = this.#coveredFence;
        if (!fence) return false;
        const renderer = this.renderer, gl = renderer?.gl, pipeline = renderer?.programPipeline;
        if (gl && !gl.isContextLost() && this.context?.loading?.covering && pipeline?.pendingCount > 0
            && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) {
            pipeline.Poll();
            return true;
        }
        this.#dropCoveredFence();
        return false;
    }

    /**
     * MF-32: after a covered frame drawn while programs link, a fence the next frame reads (see
     * #holdCoveredFrame). Returns `draw` (the frame's result).
     * @template T
     * @param {T} draw
     * @returns {T}
     */
    #fenceCoveredFrame(draw) {
        const renderer = this.renderer, gl = renderer?.gl;
        if (!gl || gl.isContextLost() || !this.context?.loading?.covering || !(renderer.programPipeline?.pendingCount > 0)) return draw;
        this.#dropCoveredFence();
        this.#coveredFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        // Submitted now, so the fence signals without waiting for a later flush.
        gl.flush();
        return draw;
    }

    /** MF-32: deletes the covered-frame fence (on a lost context it is only forgotten). */
    #dropCoveredFence() {
        const fence = this.#coveredFence, gl = this.renderer?.gl;
        this.#coveredFence = null;
        if (fence && gl && !gl.isContextLost()) gl.deleteSync(fence);
    }

    /** @type {any} The EnvironmentLight `BuildFromScene` baked (MF-13). */
    #bakedEnvironment = null;
    /** @type {{ options: Record<string, any>, post: any }|null} The lost renderer's settings, until the context is restored (MF-13). */
    #lostRenderer = null;
    /** MF-17: whether a frame of this level asked the renderer to prepare the scene's textures. */
    #texturesPrepared = false;

    /**
     * MF-17: the level's first frame and every frame behind the loading screen first send the
     * textures the scene samples (every object, seen or not) to the GPU (`PrepareTextures`), so
     * none waits for the draw that first shows it after the reveal. An unchanged scene costs a
     * count check.
     */
    #prepareTextures() {
        if (this.#texturesPrepared && !this.context?.loading?.covering) return;
        this.#texturesPrepared = true;
        this.renderer?.PrepareTextures?.(this.scene);
    }

    /**
     * MF-13: the context is lost. The renderer is disposed now (on a lost context nothing is
     * deleted), its settings kept, and the loading screen (when the game has one) covers until the
     * restored context has drawn again. Frames draw nothing meanwhile.
     * @param {Event} event
     */
    #onContextLost = event => {
        event.preventDefault();
        if (this.#lostRenderer || !this.renderer) return;
        const renderer = this.renderer;
        this.#lostRenderer = { options: renderer.Options(), post: renderer.postProcess ?? null };
        renderer.contextLost = true;
        this.#coveredFence = null;
        renderer.Dispose();
        WebGL3DRenderer.ForgetContext(renderer.canvas.getContext("webgl2"));
        console.warn("Level3D: the WebGL context was lost; drawing resumes when the browser restores it.");
        this.context?.loading?.Show("context");
    };

    /**
     * MF-13: the context is back, empty: a new renderer with the lost one's settings and post
     * process, the environment light baked again. Meshes, textures (from their images kept on the
     * CPU) and programs upload and compile again on their next use, as on a first load; the
     * loading screen reveals once that is done.
     */
    #onContextRestored = () => {
        const lost = this.#lostRenderer;
        if (!lost) return;
        this.#lostRenderer = null;
        const gl = this.screen3D.Canvas.getContext("webgl2");
        WebGL3DRenderer.ForgetContext(gl);
        const renderer = this.renderer = new WebGL3DRenderer(this.screen3D.Canvas, lost.options);
        if (lost.post) renderer.SetPostProcess(lost.post);
        if (this.#bakedEnvironment) renderer.BakeEnvironment(this.#bakedEnvironment, this.scene);
        this.contextRestores = (this.contextRestores ?? 0) + 1;
        console.info(`Level3D: the WebGL context was restored; GPU resources are rebuilt (restore ${this.contextRestores}).`);
        if (this.context?.loading?.covering) this.context.loading.SceneBuilt();
    };

    /** MF-13: true from a context loss until the restored context has a renderer. */
    get contextLost() { return this.#lostRenderer !== null; }

    OnExit() {
        this.screen3D?.Canvas?.removeEventListener("webglcontextlost", this.#onContextLost);
        this.screen3D?.Canvas?.removeEventListener("webglcontextrestored", this.#onContextRestored);
        this.#dropCoveredFence();
        this.renderer?.Dispose();
        // Keeps the canvas and its WebGL context (compiled shaders) for the next level.
        this.screen3D?.Release();
        this.ui?.Dispose();
        super.OnExit();
    }
}

/**
 * `Level3D.renderStatus`: the Apply status plus whether the renderer was recreated and the batch used.
 * @typedef {Omit<RenderSettingsStatus, "exposure" | "outputTransform"> & {
 *   exposure: number | null,
 *   outputTransform: RenderSettingsStatus["outputTransform"] | null,
 *   recreated: boolean,
 *   batch: NonNullable<RenderSettings["batch"]>,
 * }} LevelRenderStatus
 */
/** @import { RenderSettingsStatus, RenderSettings, PostSettingsStatus } from "../Render3D/Scene/SceneRenderSettings.js" */
