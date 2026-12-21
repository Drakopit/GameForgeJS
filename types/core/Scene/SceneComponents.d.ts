/**
 * Schemas of the runtime components a scene node can carry (`node.components.<Name>`):
 * field types, defaults and ranges. The runtime reads its settings through `Resolve`, and the
 * editor builds its inspector from `Fields`, so a field exists in one place only.
 *
 * Field types: number, range (slider), boolean, string, select, color (RGBA 0..1), vec2, vec3,
 * audio / image (resource names), gradient ([[t, [r,g,b,a]], …]), curve ([[t, value], …]) and json.
 * A `string` field may carry `resource` (`vfx`, `shader`, `atlasFrame`): the kind of project
 * resource it names, so an editor can offer a picker; the value stays a plain string.
 * A `json` field may carry `points` (`{ space: "xz" | "xyz", closed?, min?, rect? }`): its value is
 * a list of points in the node's space (`[x, z]` on the node's y = 0 plane, or `[x, y, z]`), a
 * polygon when `closed`, with at least `min` points; `rect` names a `vec2` field whose rectangle
 * (centred on the node) the list replaces while it is empty. An editor can then offer a point
 * gizmo in its view; the value stays plain arrays.
 *
 * @example
 * const settings = SceneComponents.Resolve("ParticleEmitter", node.components.ParticleEmitter);
 */
export class SceneComponents {
    static ANCHORS: readonly string[];
    static SCHEMAS: Readonly<{
        AudioSource: Readonly<{
            label: "Audio Source";
            fields: readonly Readonly<unknown>[];
        }>;
        ParticleEmitter: Readonly<{
            label: "Particle Emitter";
            fields: readonly Readonly<unknown>[];
        }>;
        VisualEffect: Readonly<{
            label: "Visual Effect";
            fields: readonly Readonly<unknown>[];
        }>;
        UICanvas: Readonly<{
            label: "UI Canvas";
            fields: readonly Readonly<unknown>[];
        }>;
        UIElement: Readonly<{
            label: "UI Element";
            fields: readonly Readonly<unknown>[];
        }>;
        AnimationPlayer: Readonly<{
            label: "Animation Player";
            fields: readonly Readonly<unknown>[];
        }>;
        Skeleton2D: Readonly<{
            label: "Skeleton 2D";
            fields: readonly Readonly<unknown>[];
        }>;
        SequencePlayer: Readonly<{
            label: "Sequence Player";
            fields: readonly Readonly<unknown>[];
        }>;
    }>;
    /** Names of the components with a schema, in menu order. */
    static Names(): string[];
    /** @param {string} name */
    static Has(name: string): boolean;
    /** @param {string} name @returns {readonly any[]} */
    static Fields(name: string): readonly any[];
    /** Default values of a component (fresh copies). @param {string} name */
    static Defaults(name: string): any;
    /**
     * A component's values over its defaults, numbers clamped to the schema's range and select
     * values checked; unknown keys are kept (games may add their own).
     * @param {string} name
     * @param {Record<string, any>} [values]
     */
    static Resolve(name: string, values?: Record<string, any>): any;
    /**
     * `Resolve` over any field list in this format (the scene's `Light`, `settings.render`, ...):
     * values over the fields' defaults, numbers clamped, select values checked, unknown keys kept.
     * @param {readonly any[]} fields
     * @param {Record<string, any>} [values]
     */
    static ResolveFields(fields: readonly any[], values?: Record<string, any>): any;
}
