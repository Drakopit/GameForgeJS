const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.resolve('src/core/Scene/SceneDocument.js')));

const scene2D = () => ({
    format: 'gameforgejs.scene', version: 1, dimension: '2d', id: 'level',
    prefabs: { enemy: { components: { Sprite: { asset: 'kobold', scale: 1 } } } },
    nodes: [
        { id: 'room', type: 'Area2D', layer: 'rooms', transform: { position: [100, 0] }, size: [300, 200] },
        { id: 'slime', type: 'Actor2D', layer: 'enemies', parent: 'room', prefab: 'enemy', transform: { position: [10, 20] }, components: { Data: { hp: 3 } }, scripts: ['src/Slime.js'] },
    ],
});

test('SceneDocument reads items, prefabs, parents and links', async () => {
    const { SceneDocument } = await load();
    const scene = new SceneDocument(scene2D());
    assert.deepEqual(scene.Item(scene.Node('slime')), { id: 'slime', x: 110, y: 20, asset: 'kobold', scale: 1, hp: 3 });
    assert.deepEqual(scene.Items('enemies', { inherit: false }), [{ id: 'slime', x: 110, y: 20, hp: 3 }]);
    assert.deepEqual(scene.PrefabItem('enemy'), { asset: 'kobold', scale: 1 });
    assert.deepEqual(scene.Scripts(scene.Node('slime')), ['src/Slime.js']);
    assert.throws(() => new SceneDocument({ ...scene2D(), version: 9 }), /newer/);
    assert.throws(() => new SceneDocument({ ...scene2D(), nodes: [{ id: 'a', parent: 'missing' }] }), /unknown parent/);
});

test('SceneDocument writes keep prefab values inherited and positions parent-relative', async () => {
    const { SceneDocument } = await load();
    const source = scene2D();
    const doc = new SceneDocument(source, { copy: true });
    const slime = doc.Node('slime');
    doc.SetWorldPosition(slime, [150, 40]);
    assert.deepEqual(slime.transform.position, [50, 40]);
    assert.equal(doc.SetComponentField(slime, 'Sprite', 'asset', 'kobold'), false, 'equal to the prefab: stays inherited');
    assert.equal(slime.components.Sprite, undefined);
    doc.SetComponentField(slime, 'Sprite', 'scale', 2);
    assert.deepEqual(slime.components.Sprite, { scale: 2 });
    doc.SetComponent(slime, 'Sprite', { asset: 'kobold', scale: 2 });
    assert.deepEqual(slime.components.Sprite, { scale: 2 }, 'only the override is stored');
    doc.SetComponentField(slime, 'Sprite', 'scale', undefined);
    assert.equal(slime.components.Sprite, undefined, 'removing the override inherits the prefab again');
    doc.SetScripts(slime, []);
    assert.equal('scripts' in slime, false);
    const crate = doc.AddNode({ id: 'crate', type: 'Prop2D', layer: 'props' });
    doc.SetLinks(crate, ['slime', 'nope']);
    assert.deepEqual(crate.links, ['slime']);
    doc.RemoveNode('room');
    assert.deepEqual(doc.WorldPosition(doc.Node('slime')), [150, 40], 'children keep their scene position');
    assert.equal(doc.Node('slime').parent, undefined);
    assert.deepEqual(source.nodes[1].transform.position, [10, 20], 'copy: the source is untouched');
    assert.deepEqual(new SceneDocument(doc.ToJSON()).data.nodes.map(node => node.id), ['slime', 'crate']);
});

// Example scenes: GAMEFORGEJS_EXAMPLES, ./examples, or the sibling GameForgeJS.Demos checkout (after the repository split).
const examplesDir = [process.env.GAMEFORGEJS_EXAMPLES, path.resolve('examples'), path.resolve('..', 'GameForgeJS.Demos', 'examples')]
    .find(dir => dir && fs.existsSync(dir));

test('an untouched write reproduces every example scene exactly', { skip: !examplesDir && 'no example scenes found (set GAMEFORGEJS_EXAMPLES)' }, async () => {
    const { SceneDocument } = await load();
    const files = [];
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (['node_modules', 'dist', 'publish'].includes(entry.name)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.gfscene.json')) files.push(full);
        }
    };
    walk(examplesDir);
    assert.ok(files.length >= 20, `${files.length} scene files`);
    for (const file of files) {
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        const doc = new SceneDocument(json, { copy: true });
        for (const node of doc.Nodes()) {
            if (node.transform?.position) doc.SetWorldPosition(node, doc.WorldPosition(node));
            for (const [name, values] of Object.entries(node.components ?? {})) doc.SetComponent(node, name, values);
            if (node.scripts) doc.SetScripts(node, node.scripts);
            if (node.links) doc.SetLinks(node, node.links);
        }
        assert.equal(JSON.stringify(doc.ToJSON()), JSON.stringify(json), path.relative(process.cwd(), file));
    }
});
