/** Incremental v3 adapter. Keeps the level's existing scene, renderer, camera and physics world. */
export class SceneStream3D extends SceneStreamLevel {
    /**
     * @param {any} level
     * @param {{assets?: any, prefabs?: Object, audio?: any, activate?: Function, suspend?: Function, scriptOptions?: any}} [options]
     */
    constructor(level: any, options?: {
        assets?: any;
        prefabs?: any;
        audio?: any;
        activate?: Function;
        suspend?: Function;
        scriptOptions?: any;
    });
    dimension: string;
}
import { SceneStreamLevel } from "../../core/Scene/SceneStreamLevel.js";
