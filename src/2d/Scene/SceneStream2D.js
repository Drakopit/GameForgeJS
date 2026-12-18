import { SceneStreamLevel } from "../../core/Scene/SceneStreamLevel.js";
import { TileMapLayer2D } from "../Graphics/TileMapLayer2D.js";
import { SceneSystems2D } from "./SceneSystems2D.js";

/** Level adapter for v3 streaming. A project factory may return a new level entity for each node. */
export class SceneStream2D extends SceneStreamLevel {
    dimension = "2d";

    /**
     * @param {any} level
     * @param {{assets?: any, prefabs?: Object, screen?: any, audio?: any, create?: Function, activate?: Function, suspend?: Function, scriptOptions?: any}} [options]
     */
    constructor(level, options = {}) { super(level, options); }

    Prepare(node, scope) {
        const handle = super.Prepare(node, scope);
        for (const part of handle.document.nodes) {
            const object = this.options.create?.(part, handle.document, scope);
            if (object) this.SetObject(handle, part, object);
        }
        return handle;
    }

    Activate(handle, scope) {
        const screen = this.options.screen ?? this.level.screen;
        const assets = this.assets;
        for (const layer of TileMapLayer2D.FromScene(handle.document, { screen, assets })) this.Add(scope, layer);
        for (const object of handle.objects.values()) this.Add(scope, object);
        handle.systems = SceneSystems2D.Attach({ AddEntity: e => this.Add(scope, e) }, handle.document, {
            screen, assets, audio: this.options.audio, objects: Object.fromEntries(handle.objects),
        });
        super.Activate(handle, scope);
    }
}
