import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulator } from '../import/guard';
import { replay } from '../replay/replay';

function setup() {
  const frames = replay();
  const initial = frames[1];
  const context = { snapshot:initial.snapshot, recommendation:initial.recommendation, now:1200, account:1 };
  const client = new Simulator(()=>context);
  const request = client.prepare('survival',['runes','items']);
  return {context,client,request,frames};
}
test('stale selection, new account, expired timer, edit, unsupported part or disabled imports cannot write',()=>{
  for(const scenario of ['trade','account','expired','edit','changed choice','parts','off','pack','disconnect','missing clock','reconnect']){
    const {client,context,request,frames}=setup();
    if(scenario==='trade') context.snapshot=frames[3].snapshot;
    if(scenario==='account') context.account++;
    if(scenario==='expired') context.now=24999;
    if(scenario==='edit') client.store.active='manual';
    if(scenario==='changed choice') request.choiceId='sustained';
    if(scenario==='parts') request.parts=['items'];
    if(scenario==='off') client.enabled=false;
    if(scenario==='pack') context.recommendation={...context.recommendation!,packId:'different'};
    if(scenario==='disconnect') context.snapshot=null;
    if(scenario==='missing clock') context.now=NaN;
    if(scenario==='reconnect') context.snapshot=frames[6].snapshot;
    assert.notEqual(client.apply(request).runes.status,'verified',scenario);
    assert.equal(client.writes,0,scenario);
  }
});
test('verified single-use request preserves unrelated content and readback',()=>{
  const {client,request,context}=setup();
  const original=structuredClone(client.store);
  const result=client.apply(request);
  assert.equal(result.runes.status,'verified');
  assert.equal(result.items.status,'verified');
  assert.equal(client.store.active,'draft-page');
  assert.deepEqual(client.store.pages[1].page,context.recommendation!.choices[1].page);
  assert.deepEqual(client.store.pages[0],original.pages[0]);
  assert.deepEqual(client.store.sets[0],original.sets[0]);
  const count=client.writes;
  assert.equal(client.apply(request).items.status,'skipped');
  assert.equal(client.writes,count);
  client.apply(client.prepare('sustained',['items']));
  assert.equal(client.store.sets.length,2);
});
test('parallel simulators cannot exchange confirmations for identical choices',()=>{
  const first=setup(), second=setup();
  assert.equal(second.client.apply(first.request).items.status,'skipped');
  assert.equal(second.client.writes,0);
  assert.equal(first.client.apply(first.request).items.status,'verified');
});
test('partial success and ambiguous outcomes stay visible and never retry',()=>{
  const {client,request}=setup();
  client.store.capacity=1;
  assert.equal(client.apply(request).runes.status,'skipped');
  const full=client.apply(client.prepare('survival',['runes','items']));
  assert.equal(full.items.status,'verified');
  assert.equal(full.runes.status,'failed');
  assert.equal(client.store.pages.length,1);
  const timed=setup();
  timed.client.afterWrite=()=>{throw new Error('timeout')};
  assert.equal(timed.client.apply(timed.request).runes.status,'unknown');
  assert.equal(timed.client.writes,1);
});
test('readback mismatch and concurrent edits inhibit subsequent writes',()=>{
  for(const fault of ['page','set','active','time']){
    const {client,request,context}=setup();
    client.afterWrite=kind=>{
      if(kind!=='page') return;
      if(fault==='set')client.store.sets[0].title='Updated';
      if(fault==='page')client.store.pages[1].title='Edited';
      if(fault==='active')client.store.active='user-change';
      if(fault==='time')context.now=25000;
    };
    const result=client.apply(request);
    assert.notEqual(result.runes.status,'verified');
    assert.equal(client.writes,1);
    assert.equal(client.store.sets.length,1);
  }
});
test('owned records edited between imports are protected',()=>{
  const {client,request}=setup();
  client.apply(request);
  client.store.pages[1].title='Personal';
  client.store.sets[1].title='Personal';
  const result=client.apply(client.prepare('sustained',['runes','items']));
  assert.equal(result.runes.status,'failed');
  assert.equal(result.items.status,'failed');
  assert.equal(client.store.pages[1].title,'Personal');
  assert.equal(client.store.sets[1].title,'Personal');
});
