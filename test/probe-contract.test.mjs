import test from 'node:test';
import assert from 'node:assert/strict';
import { ResourceManifestLoader as Loader } from '../src/core/index.js';
import { CaptureSteps } from '../src/3d/Render3D/Renderer/ProbeCapture.js';

test('preflight enumerates only external model files and retains source indices',()=>{
    assert.ok(Object.isFrozen(Loader.Groups));
    assert.deepEqual(Loader.ModelFiles({buffers:[{uri:'data:xx'}, {uri:'a.bin'}],
        images:[{bufferView:0},{uri:'tile%20A.png'}]}),[
        {section:'buffers',index:1,uri:'a.bin'}, {section:'images',index:1,uri:'tile%20A.png'}]);
    assert.throws(()=>Loader.ModelFiles({images:{}}),/array/);
});
test('a changed probe discards a partial capture even at zero budget',()=>{
    const state={cursor:4,ready:true,version:1,placement:{position:[1,0,0],size:[0,0,0],center:[0,0,0]}};
    const probe={mode:'onChange',version:1,position:[0,0,0]};
    assert.deepEqual(CaptureSteps(probe,state,0),{faces:12,restart:true});
    probe.position[0]=1;
    assert.deepEqual(CaptureSteps(probe,state,15),{faces:8,restart:false});
    probe.mode='realtime';
    assert.deepEqual(CaptureSteps(probe,state,2),{faces:2,restart:false});
    assert.equal(state.cursor,4);
});
