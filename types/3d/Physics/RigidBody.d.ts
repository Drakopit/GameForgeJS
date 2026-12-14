/** The scene component name (`node.components.RigidBody`). */
export const RIGIDBODY_COMPONENT: "RigidBody";
/**
 * The canonical `RigidBody` component: makes a node with a `Collider` a moving body that
 * `PhysicsWorld3D` integrates (gravity, contacts, friction). Without a `RigidBody` a collider is
 * static. `isKinematic` bodies are moved by gameplay and only block others.
 *
 * It is a `Rigidbody3D` built from the component's values, so code and scenes share one class:
 * `new RigidBody({ mass: 2 })` is what `node.components.RigidBody = { mass: 2 }` creates.
 *
 * `rotates` (physics v2, SC2-05) opts into rotation: the body gets an orientation, an angular
 * velocity and an inertia tensor (from the collider's shape and `mass`, or `inertia`), and its
 * contacts turn it. Off (the default) it translates only, exactly as before, so scenes written
 * before v2 behave the same. `angularVelocity`, `angularDamping`, `centerOfMass` and `inertia` are
 * read by rotating bodies only.
 *
 * @example
 * world.AddBody({ object: { transform }, rigidbody: new RigidBody({ mass: 2 }), collider: Collider.Create({ shape: "sphere" }) });
 */
export class RigidBody extends Rigidbody3D {
    /** The `RigidBody` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Rigid Body";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `RigidBody` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /** @param {Record<string, any>} [values] - `RigidBody` component values. */
    constructor(values?: Record<string, any>);
}
import { Rigidbody3D } from "./Rigidbody3D.js";
