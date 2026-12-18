import { SceneStreamLevel } from "../../core/Scene/SceneStreamLevel.js";
import { SceneSystems } from "../../core/Scene/SceneSystems.js";
import { SceneManifest3D } from "../Render3D/Scene/SceneManifest3D.js";
import { ScenePhysics3D } from "../Physics/ScenePhysics3D.js";
import { ParticleRenderer3D } from "../Effects/ParticleRenderer3D.js";

/** Incremental v3 adapter. Keeps the level's existing scene, renderer, camera and physics world. */
export class SceneStream3D extends SceneStreamLevel {
    dimension = "3d";

    /**
     * @param {any} level
     * @param {{assets?: any, prefabs?: Object, audio?: any, activate?: Function, suspend?: Function, scriptOptions?: any}} [options]
     */
    constructor(level, options = {}) { super(level, options); }

    Prepare(node, scope) {
        const handle = super.Prepare(node, scope);
        const doc = handle.document;
        const manifest = doc.ToManifest3D();
        manifest.transforms = doc.nodes.map(n => ({ id: n.id, parent: n.parent, transform: n.transform ?? {} }));
        doc.Nodes({ type: "Light3D" }).forEach((n,i) => { manifest.lights[i].node = n.id; });
        // Stage items off-scene so a failed build cannot partially register renderables.
        handle.items = [];
        const staging = { Add: item => { handle.items.push(item); return item; } };
        const content = SceneManifest3D.Populate(staging, manifest, { assets: this.assets });
        handle.content = content;
        for (const part of doc.nodes) {
            const transform = content.transforms.get(part.id);
            if (part.parent && !content.transforms.has(part.parent)) {
                const parent = this.objects.get(part.parent);
                if (!parent) throw new Error("Missing streamed parent " + part.parent);
                transform.parent = parent.root ?? parent;
            }
            this.SetObject(handle, part, content.nodes.get(part.id) ?? transform);
        }
        return handle;
    }

    Activate(handle, scope) {
        const { scene, physics, renderer } = this.level;
        const target = node => this.objects.get(node.id);
        for (const item of handle.items) {
            scope.Defer(() => renderer?.ReleaseSceneItem?.(item, scene));
            scope.Defer(() => scene.Remove(item));
            scene.Add(item);
        }
        if (physics) {
            handle.physics = ScenePhysics3D.Attach({ AddBody: options => {
                const body = physics.AddBody(options);
                scope.Defer(() => physics.RemoveBody(body));
                return body;
            } }, handle.document, { target });
        }
        handle.systems = SceneSystems.Attach({ AddEntity: e => this.Add(scope, e) }, handle.document, {
            target, assets: this.assets, audio: this.options.audio,
            particles: emitter => {
                const particles = new ParticleRenderer3D(scene, emitter);
                scope.Defer(() => renderer?.ReleaseSceneItem?.(particles.mesh, scene));
                return particles;
            },
        });
        super.Activate(handle, scope);
    }
}
