// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { DOF_AUTOFOCUS } from "../Render3D/Post/DepthOfField.js";

/** The scene component name (`node.components.CameraLens`). */
export const CAMERA_LENS_COMPONENT = "CameraLens";
/** What a lens does with the scene's depth of field / motion blur: keep it, use its own values, or turn it off. */
export const CAMERA_LENS_MODES = Object.freeze(/** @type {const} */ (["scene", "on", "off"]));

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

/**
 * AAA-08 per-camera lens: a `Camera3D` node's overrides of the scene's depth of field and motion
 * blur (`settings.render.dof` / `motionBlur`), applied to the level's camera while a sequence's
 * camera shot looks through that node (`Level3D.FollowShot`) and keyable by a sequence's property
 * tracks (`CameraLens.focusDistance`, `CameraLens.fStop`, …).
 *
 * ```json
 * { "id": "cam_close", "type": "Camera3D", "components": { "CameraLens": { "dof": "on", "focusDistance": 2.4, "fStop": 1.8, "autoFocus": "target", "focusTarget": "hero" } } }
 * ```
 *
 * - `dof` `"scene"` (default): the scene's depth of field as it is; `"on"`: on for this camera,
 *   with this lens's focus and aperture (the scene's other values: bokeh shape, quality, radius);
 *   `"off"`: none for this camera.
 * - `motionBlur` the same with `shutterAngle`.
 *
 * In code a camera takes the same overrides directly: `camera.dof = { focusDistance: 3 }`,
 * `camera.motionBlur = { enabled: false }` (see `PerspectiveCamera`).
 */
export class CameraLens {
    static schema = Object.freeze({
        label: "Camera Lens",
        fields: Object.freeze([
            field({ key: "dof", type: "select", options: CAMERA_LENS_MODES, default: "scene", description: "Depth of field for this camera: the scene's (scene), this lens's focus and aperture (on), or none (off)." }),
            field({ key: "focusDistance", type: "number", min: 0.01, step: 0.1, default: 10, unit: "m", description: "Distance in focus (autoFocus off)." }),
            field({ key: "fStop", type: "number", min: 0.5, max: 64, step: 0.1, default: 2.8, description: "Aperture f-number (lower: shallower focus)." }),
            field({ key: "focalLength", type: "number", min: 0, max: 2000, step: 1, default: 0, unit: "mm", description: "Focal length (0: from the field of view)." }),
            field({ key: "autoFocus", type: "select", options: DOF_AUTOFOCUS, default: "off", description: "center: the depth at the middle of the screen; target: focusTarget's distance." }),
            field({ key: "focusTarget", type: "string", default: "", description: "Node id autoFocus \"target\" focuses on." }),
            field({ key: "motionBlur", type: "select", options: CAMERA_LENS_MODES, default: "scene", description: "Motion blur for this camera: the scene's (scene), on with this shutter angle (on), or none (off)." }),
            field({ key: "shutterAngle", type: "number", min: 0, max: 360, step: 15, default: 180, unit: "°", description: "Shutter angle while motionBlur is on." }),
        ]),
    });

    /**
     * @param {Record<string, any>} [values] - `CameraLens` component values.
     * @param {{node?: ((id: string) => any)|null}} [options] - `node(id)`: a node's runtime object (focusTarget).
     */
    constructor(values = {}, { node = null } = {}) {
        const v = SceneComponents.ResolveFields(CameraLens.schema.fields, values);
        /** @type {"scene"|"on"|"off"} */
        this.dof = v.dof;
        /** @type {number} */
        this.focusDistance = v.focusDistance;
        /** @type {number} */
        this.fStop = v.fStop;
        /** @type {number} */
        this.focalLength = v.focalLength;
        /** @type {"off"|"center"|"target"} */
        this.autoFocus = v.autoFocus;
        /** @type {string} */
        this.focusTarget = String(v.focusTarget ?? "");
        /** @type {"scene"|"on"|"off"} */
        this.motionBlur = v.motionBlur;
        /** @type {number} */
        this.shutterAngle = v.shutterAngle;
        this.node = node;
    }

    /** The camera's `dof` override (null: the scene's). @returns {Record<string, unknown>|null} */
    Dof() {
        if (this.dof === "off") return { enabled: false };
        if (this.dof !== "on") return null;
        const target = this.focusTarget ? this.node?.(this.focusTarget) ?? null : null;
        return { enabled: true, focusDistance: this.focusDistance, fStop: this.fStop, focalLength: this.focalLength, autoFocus: this.autoFocus, focusTarget: target };
    }

    /** The camera's `motionBlur` override (null: the scene's). @returns {Record<string, unknown>|null} */
    MotionBlur() {
        if (this.motionBlur === "off") return { enabled: false };
        return this.motionBlur === "on" ? { enabled: true, shutterAngle: this.shutterAngle } : null;
    }

    /** Writes this lens's overrides onto a camera (`camera.dof`, `camera.motionBlur`). @param {any} camera */
    ApplyTo(camera) {
        if (!camera) return;
        camera.dof = this.Dof();
        camera.motionBlur = this.MotionBlur();
    }
}
