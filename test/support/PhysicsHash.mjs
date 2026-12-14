// A bit-exact hash of a PhysicsWorld3D's state (SC2-05 determinism tests).

/** FNV-1a over the exact bits of every body's position, rotation, velocity and angular velocity. */
export function stateHash(world) {
    const view = new DataView(new ArrayBuffer(8));
    let hash = 0x811c9dc5;
    const mix = value => {
        view.setFloat64(0, value);
        for (let k = 0; k < 8; k++) hash = Math.imul(hash ^ view.getUint8(k), 0x01000193);
    };
    for (const body of world.bodies) {
        const t = body.object.transform ?? body.object;
        t.position.forEach(mix);
        mix(t.rotation.x); mix(t.rotation.y); mix(t.rotation.z);
        if (body.rigidbody) { body.rigidbody.velocity.forEach(mix); body.rigidbody.angularVelocity.forEach(mix); }
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
}
