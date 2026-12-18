import { SceneDocument } from "./SceneDocument.js";
import { SceneEntity, SceneScripts } from "./SceneScripts.js";

/** Shared lifetime of authored nodes and expanded prefab children in a running Level. */
export class SceneStreamLevel {
    nodes = new Map();
    entities = new Map();
    objects = new Map();

    constructor(level, options = {}) {
        this.level = level;
        this.options = options;
        this.assets = options.assets ?? level.context?.assets;
        this.prefabs = options.prefabs ?? SceneDocument.LoadedPrefabs(this.assets);
    }

    Prepare(node, scope) {
        // Validate the local subtree without copying or instantiating its already resident parent.
        const local = { ...node };
        delete local.parent;
        const doc = new SceneDocument({ ...scope.stream.root, nodes: [local] }, { prefabs: this.prefabs });
        if (node.parent != null) local.parent = node.parent;
        for (const part of doc.nodes) {
            if (this.nodes.has(part.id)) throw new Error("Duplicate streamed node " + part.id);
            this.nodes.set(part.id, part);
            this.entities.set(part.id, new SceneEntity({ nodeId: part.id, name: part.name ?? part.id }));
            scope.Defer(() => {
                this.nodes.delete(part.id);
                this.entities.delete(part.id);
                this.objects.delete(part.id);
            });
        }
        // Nodes() enumerates just this group, while Node() can resolve external script targets and parents.
        doc.byId = this.nodes;
        return { node: local, document: doc, objects: new Map() };
    }

    SetObject(handle, node, object) {
        this.objects.set(node.id, object);
        handle.objects.set(node.id, object);
        const entity = this.entities.get(node.id);
        entity.object = object;
        entity.mesh = object?.meshes?.[0] ?? null;
    }

    Add(scope, entity) {
        const level = this.level;
        scope.Defer(() => level.RemoveEntity(entity));
        return level.AddEntity(entity);
    }

    Activate(handle, scope) {
        const events = handle.systems?.events;
        if (events && !events.active) scope.Defer(() => events.OnDestroy());
        const doc = handle.document;
        const entity = node => this.entities.get(node.id);
        // Defer OnStart until script references have been resolved.
        for (const part of doc.nodes) {
            const target = entity(part);
            scope.Defer(() => { if (target.components.length) target.OnDestroy(); });
        }
        handle.scripts = SceneScripts.Attach(null, doc, { entity, options: this.options.scriptOptions });
        for (const part of doc.nodes) {
            const target = entity(part);
            if (target.components.length) this.Add(scope, target);
        }
        this.options.activate?.(handle, scope);
    }

    Suspend(handle, scope) { this.options.suspend?.(handle, scope); }
}
