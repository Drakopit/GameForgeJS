/** Shared lifetime of authored nodes and expanded prefab children in a running Level. */
export class SceneStreamLevel {
    constructor(level: any, options?: {});
    nodes: Map<any, any>;
    entities: Map<any, any>;
    objects: Map<any, any>;
    level: any;
    options: {};
    assets: any;
    prefabs: any;
    Prepare(node: any, scope: any): {
        node: any;
        document: SceneDocument;
        objects: Map<any, any>;
    };
    SetObject(handle: any, node: any, object: any): void;
    Add(scope: any, entity: any): any;
    Activate(handle: any, scope: any): void;
    Suspend(handle: any, scope: any): void;
}
import { SceneDocument } from "./SceneDocument.js";
