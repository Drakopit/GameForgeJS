/** Level adapter for v3 streaming. A project factory may return a new level entity for each node. */
export class SceneStream2D extends SceneStreamLevel {
    /**
     * @param {any} level
     * @param {{assets?: any, prefabs?: Object, screen?: any, audio?: any, create?: Function, activate?: Function, suspend?: Function, scriptOptions?: any}} [options]
     */
    constructor(level: any, options?: {
        assets?: any;
        prefabs?: any;
        screen?: any;
        audio?: any;
        create?: Function;
        activate?: Function;
        suspend?: Function;
        scriptOptions?: any;
    });
    dimension: string;
}
import { SceneStreamLevel } from "../../core/Scene/SceneStreamLevel.js";
