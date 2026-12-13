// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Rigidbody3D } from "./Rigidbody3D.js";

/** The scene component name (`node.components.RigidBody`). */
export const RIGIDBODY_COMPONENT = "RigidBody";

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

/**
 * The canonical `RigidBody` component: makes a node with a `Collider` a moving body that
 * `PhysicsWorld3D` integrates (gravity, contacts, friction). Without a `RigidBody` a collider is
 * static. `isKinematic` bodies are moved by gameplay and only block others.
 *
 * It is a `Rigidbody3D` built from the component's values, so code and scenes share one class:
 * `new RigidBody({ mass: 2 })` is what `node.components.RigidBody = { mass: 2 }` creates. Bodies
 * translate without rotating today; rotation and inertia come with physics v2 (SC2-05) as new
 * fields, without changing these.
 *
 * @example
 * world.AddBody({ object: { transform }, rigidbody: new RigidBody({ mass: 2 }), collider: Collider.Create({ shape: "sphere" }) });
 */
export class RigidBody extends Rigidbody3D {
    /** The `RigidBody` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Rigid Body",
        fields: Object.freeze([
            field({ key: "mass", type: "number", min: 0.0001, step: 0.1, default: 1, description: "Mass; forces (AddForce) are divided by it.", unit: "kg" }),
            field({ key: "useGravity", type: "boolean", default: true, description: "The world's gravity pulls the body." }),
            field({ key: "isKinematic", type: "boolean", default: false, description: "Gameplay moves the body; physics does not integrate it, others collide with it." }),
            field({ key: "damping", type: "range", min: 0, max: 1, step: 0.01, default: 0.96, description: "Horizontal velocity kept per 1/60 s (1 = no drag)." }),
            field({ key: "bounciness", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Share of the impact speed returned on contact." }),
            field({ key: "velocity", type: "vec3", step: 0.1, default: [0, 0, 0], description: "Initial velocity.", unit: "m/s" }),
        ]),
    });

    /** A `RigidBody` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(RigidBody.schema.fields, values);
    }

    /** @param {Record<string, any>} [values] - `RigidBody` component values. */
    constructor(values = {}) {
        const settings = RigidBody.Resolve(values);
        super({
            mass: settings.mass, velocity: [...settings.velocity], useGravity: settings.useGravity,
            isKinematic: settings.isKinematic, damping: settings.damping, bounciness: settings.bounciness,
        });
    }
}
