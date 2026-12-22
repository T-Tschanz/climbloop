import test from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../replay/replay';

test('offline replay implements all golden outcomes and invalidates trades and reconnects',(t)=>{
  const fetch = t.mock.method(globalThis,'fetch',()=>{throw Error('network unavailable')});
  const frames=replay();
  assert.equal(frames.length,12);
  for(const row of frames) {
    assert.equal(row.state,row.step.expected,row.step.label);
    if(row.state==='options') {
      const choices=row.recommendation!.choices;
      assert.equal(choices.length,2);
      assert.notDeepEqual(choices[0].page,choices[1].page);
      assert.ok(choices.every(c=>c.blocks.length>1 && c.evidence===null));
    } else assert.ok(!row.recommendation?.choices.length);
  }
  assert.equal(frames[1].recommendation,frames[2].recommendation);
  assert.notEqual(frames[1].snapshot!.revision,frames[3].snapshot!.revision);
  assert.notEqual(frames[1].snapshot!.generation,frames[6].snapshot!.generation);
  assert.notEqual(frames[6].snapshot!.generation,frames[8].snapshot!.generation);
  assert.equal(fetch.mock.callCount(),0);
});
