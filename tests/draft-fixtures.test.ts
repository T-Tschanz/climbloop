import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarios } from './fixtures/draft/scenarios';
import { assertPublicV1 } from '../lib/draft/contracts';

test('replay snapshots are independent, anonymized, and scheduled in deterministic order',()=>{
  const frames = scenarios();
  const ids = new Set<string>();
  for(const [index,step] of frames.entries()){
    assert.ok(index===0 || frames[index-1].at < step.at);
    assert.ok(!ids.has(step.label));
    ids.add(step.label);
    if(step.event.type !== 'session') continue;
    const { input } = step.event;
    assertPublicV1(input);
    const players = [...input.allies,...input.enemies];
    assert.equal(new Set(players.map(p=>p.slot)).size,10);
    assert.equal(players.filter(p=>p.locked).length,index===0?9:10);
    assert.ok(input.enemies.every(p=>!('role' in p)));
    input.allies[0].championId=0;
  }
  assert.deepEqual(scenarios(),scenarios());
});
