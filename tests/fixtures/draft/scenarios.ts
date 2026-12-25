import type { DraftEvent, DraftInput } from '../../../lib/draft/contracts';

export function finalDraft(): DraftInput {
  return {
    version: 1, phase: 'finalization', queue: 420, map: 11, patch: 'fixture-1',
    localSlot: 3, role: 'BOTTOM', remainingMs: 24000,
    allies: [516,113,61,222,117].map((championId,slot)=>({slot,championId,locked:true})),
    // Deliberately omit enemy roles. Array order must not be treated as lane order.
    enemies: [54,254,134,145,111].map((championId,i)=>({slot:i+5,championId,locked:true})),
  };
}

export type ReplayStep = {
  at: number; label: string; event: DraftEvent;
  expected: 'preview' | 'options' | 'unsupported' | 'clear';
};
export function scenarios(): ReplayStep[] {
  const hover = finalDraft();
  hover.phase = 'drafting';
  hover.enemies[4].locked = false;
  const trade = finalDraft();
  [trade.allies[3].championId,trade.allies[4].championId] = [117,222];
  const frame = (at:number, label:string, input:DraftInput, expected:ReplayStep['expected']): ReplayStep =>
    ({at,label,event:{type:'session',input},expected});
  return [
    frame(0,'Nine locked',hover,'preview'),
    frame(1000,'Final lock',finalDraft(),'options'),
    frame(1200,'Timer tick',{...finalDraft(),remainingMs:23800},'options'),
    frame(1500,'Champion trade',trade,'unsupported'),
    frame(2000,'Role swap',{...finalDraft(),role:'SUPPORT'},'unsupported'),
    {at:2500,label:'Reconnect',event:{type:'reconnect'},expected:'clear'},
    frame(3000,'Resync',finalDraft(),'options'),
    {at:3200,label:'Dodge',event:{type:'dodge'},expected:'clear'},
    frame(4000,'New lobby',finalDraft(),'options'),
    frame(5000,'Unknown patch',{...finalDraft(),patch:'fixture-2'},'unsupported'),
    frame(6000,'Missing role',{...finalDraft(),role:null},'preview'),
    {at:8000,label:'Loading',event:{type:'loading'},expected:'clear'},
  ];
}
