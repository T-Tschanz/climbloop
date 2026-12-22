import assert from 'node:assert/strict';
import test from 'node:test';
import {schedule, type RecordEntry} from '../workflow/queue';

const accepted=(id:string):RecordEntry=>({id,result:'accepted',evidence:'test'});
test('dispatch respects dependencies, budgets, repeated failures and manual holds',()=>{
  const first=['F01','F02'].map(accepted);
  assert.deepEqual(schedule([]).workers.map(w=>w.id),['F01']);
  assert.deepEqual(schedule(first).workers.map(w=>w.id),['C01','K01','E01']);
  assert.equal(schedule(first,7).workers.length,1);
  assert.equal(schedule(first,8).workers.length,0);
  const failure:RecordEntry={id:'C01',result:'failed',evidence:'same'};
  assert.deepEqual(schedule([...first,failure,failure]).held,['C01']);
  assert.throws(()=>schedule([accepted('K02')]));
  const offline=[...first,...['C01','K01','C02','K02','D01'].map(accepted)];
  assert.deepEqual(schedule(offline).manual,['V01','K04']);
  assert.throws(()=>schedule([...offline,accepted('V01')]));
});
