import test from 'node:test';
import assert from 'node:assert/strict';
import {ModelLoader} from '../src/3d/Assets/ModelLoader.js';
import {ResourceManifestLoader as Loader} from '../src/core/Assets/ResourceManifestLoader.js';

test('view bounds exclude alignment padding and bad references before image loading',async()=>{
    const view={buffer:0,byteOffset:4,byteLength:9};
    const model={buffers:[{byteLength:13}],bufferViews:[view]};
    Loader.CheckModelViews(model);
    view.byteLength=10;
    await assert.rejects(ModelLoader.Parse(model,[new ArrayBuffer(16)]),/bufferViews\[0\].*capacity 13/);
    view.buffer=1;
    assert.throws(()=>Loader.CheckModelViews(model),/invalid buffer 1/);
});

test('truncated geometry fails before texture decoding and includes the failing URI',async()=>{
    const gltf={buffers:[{uri:'mesh.bin',byteLength:16}], images:[{uri:'unused.png'}]};
    await assert.rejects(ModelLoader.Parse(gltf,[new ArrayBuffer(8)]),/buffers\[0\] mesh.bin.*16 bytes, got 8/);
});

test('allow GLB padding and legacy implicit sizes, reject invalid lengths',()=>{
    Loader.CheckModelBuffer({byteLength:13},0,16);
    Loader.CheckModelBuffer({},0,32);
    assert.throws(()=>Loader.CheckModelBuffer({byteLength:-1},0,32),/invalid byteLength/);
});
