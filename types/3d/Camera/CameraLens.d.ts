/** The scene component name (`node.components.CameraLens`). */
export const CAMERA_LENS_COMPONENT: "CameraLens";
/** What a lens does with the scene's depth of field / motion blur: keep it, use its own values, or turn it off. */
export const CAMERA_LENS_MODES: readonly ["scene", "on", "off"];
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
    static schema: Readonly<{
        label: "Camera Lens";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /**
     * @param {Record<string, any>} [values] - `CameraLens` component values.
     * @param {{node?: ((id: string) => any)|null}} [options] - `node(id)`: a node's runtime object (focusTarget).
     */
    constructor(values?: Record<string, any>, { node }?: {
        node?: ((id: string) => any) | null;
    });
    /** @type {"scene"|"on"|"off"} */
    dof: "scene" | "on" | "off";
    /** @type {number} */
    focusDistance: number;
    /** @type {number} */
    fStop: number;
    /** @type {number} */
    focalLength: number;
    /** @type {"off"|"center"|"target"} */
    autoFocus: "off" | "center" | "target";
    /** @type {string} */
    focusTarget: string;
    /** @type {"scene"|"on"|"off"} */
    motionBlur: "scene" | "on" | "off";
    /** @type {number} */
    shutterAngle: number;
    node: (id: string) => any;
    /** The camera's `dof` override (null: the scene's). @returns {Record<string, unknown>|null} */
    Dof(): Record<string, unknown> | null;
    /** The camera's `motionBlur` override (null: the scene's). @returns {Record<string, unknown>|null} */
    MotionBlur(): Record<string, unknown> | null;
    /** Writes this lens's overrides onto a camera (`camera.dof`, `camera.motionBlur`). @param {any} camera */
    ApplyTo(camera: any): void;
}
