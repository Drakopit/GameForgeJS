# Scene scripts

A scene node can carry project scripts: `Component` subclasses in the game's own files
(`src/components/Patrol.js`), listed in the node's `scripts`, with the values set in the editor's
Inspector saved in `components.<ClassName>`. The engine loads them and creates them on the
nodes; a project needs no code of its own for it.

```json
{ "id": "guard", "type": "Node3D", "scripts": ["src/components/Patrol.js"],
  "components": { "Patrol": { "speed": 6, "offset": [0, 1, 0], "target": { "$node": "door" } } } }
```

```js
import { Component, Vector3D } from "gameforgejs/core";

export class Patrol extends Component {
    speed = 3;
    offset = new Vector3D(0, 0, 0);
    /** @type {import("gameforgejs/core").SceneEntity | null} */
    target = null;

    OnStart() {
        // speed is 6, offset the same Vector3D set to (0, 1, 0), target the "door" node's entity.
    }
}
```

## Loading

`BootstrapGame` (and `createGame`) import every script that a loaded scene's or prefab file's
node (or scene prefab) lists, after the resource manifest and before `beforeStart`, with the
project's `importScript`, and register the `Component` classes each exports by class name. Paths
are project-relative (a `.ts` script is asked for as the `.js` it compiles to). The engine never
builds an import path itself (published builds verify every engine import), so the project's root
module, which can import its own files, passes the function. Without it nothing is loaded. A
script that fails to load is reported on the console and gives no components.

```js
// main.js, at the project's root
await BootstrapGame({
    configPath: new URL("./config/game.config.json", import.meta.url).href,
    manifestPath: new URL("./config/resources.json", import.meta.url).href,
    importScript: path => import(`./${path}`),
    levels: [new MainLevel()],
});
```

`SceneScripts.Register(...classes)` registers classes imported statically: a node then gets them
by naming them in `components`, without listing a script.

## Creating them on the nodes

`SceneScripts.Attach(level, scene, options)` gives each node a component for each registered class
named in its `components` and each component class its `scripts` export:

1. The node's values are passed to the constructor as options (plus `options.options`, the
   level's constructor-only values such as a screen, per component name).
2. Each value is then set on the instance's field of the same name, so a class field
   (`speed = 3`) and a constructor option (`constructor({ speed = 3 })`) both take it. A field
   holding an object with `x`/`y`/`z`/`w` (`Vector2D`, `Vector3D`) or `r`/`g`/`b`/`a` (a colour)
   keeps that object and takes the stored numbers.
3. A node reference, stored as `{ "$node": "<node id>" }`, is set to that node's entity before
   any `OnStart`. A node that is not in the scene gives `null` and a console warning.

A node with components, and a node one references, get an entity: the level's own
(`options.entity(node)`), else a new `SceneEntity` added to the level, carrying the node's `name`,
`nodeId` and runtime `object` (`options.object(node)`; `mesh` is its first mesh). It returns a
`SceneScriptsSet` (`entities` by node id, `components`, `Find(id)`).

- **3D**: `Level3D.BuildFromScene` attaches them itself, with each node's built object; the result
  carries `scripts` (also kept as `level.sceneScripts`).
- **2D**: a level that creates its own GameObjects passes them:

```js
const entities = new Map(scene.Nodes().map(node => [node.id, this.AddEntity(this.CreateEntity(scene, node))]));
SceneScripts.Attach(this, scene, {
    entity: node => entities.get(node.id),
    options: () => ({ screen: this.screen }),
    skip: ["PlatformerController"], // components the level creates itself
});
super.OnStart(context);
```

## Finding nodes at runtime

Scripts usually take other nodes as reference fields. By name or id: `level.GetEntityByName(name)`
(an entity's `name` is its node's name), `level.sceneScripts.Find(nodeId)` and, for the scene's
systems, `systems.Find(nodeId)`.
