import { DraftSession } from '../../lib/draft/session';
import { contextForDraft, withEvidence } from '../../lib/draft/pack';
import { recommend } from '../../lib/draft/recommend';
import type { ApplyRequest, Choice, DraftEvent, Recommendation } from '../../lib/draft/contracts';
import { pilotCatalog } from '../../tests/fixtures/catalog/pilot';
import pack from '../../tests/fixtures/packs/example.json';
import { finalDraft, scenarios } from '../../tests/fixtures/draft/scenarios';
import { Simulator } from '../import/guard';

const names:Record<number,string>={
  0:'Open',516:'Ornn',113:'Sejuani',61:'Orianna',222:'Jinx',117:'Lulu',81:'Ezreal',
  54:'Malphite',254:'Vi',134:'Syndra',145:"Kai’Sa",111:'Nautilus',40:'Janna',
  8008:'Lethal Tempo',8021:'Fleet Footwork',8009:'Presence of Mind',9111:'Triumph',
  9104:'Alacrity',9103:'Bloodline',8017:'Cut Down',8014:'Coup de Grace',8233:'Absolute Focus',
  8236:'Gathering Storm',8473:'Bone Plating',8453:'Revitalize',
  5005:'Attack speed',5008:'Adaptive force',5001:'Scaling health',5011:'Health',
  1055:'Doran’s Blade',2003:'Health Potion',1038:'B. F. Sword',1036:'Long Sword',3031:'Infinity Edge',
  3006:'Berserker’s Greaves',3085:'Runaan’s Hurricane',3046:'Phantom Dancer',3036:'Lord Dominik’s Regards',
  3026:'Guardian Angel',3156:'Maw of Malmortius'
};
const el=(id:string)=>document.getElementById(id)!;
const input=(id:string)=>el(id) as HTMLInputElement;
const scene=el('scene') as HTMLSelectElement;
const apply=el('apply') as HTMLButtonElement;
const steps: {label:string; event:DraftEvent}[]=scenarios();
const lessPeel=finalDraft(),lessDive=finalDraft();
lessPeel.allies[4].championId=81;
lessDive.enemies[4].championId=40;
steps.splice(2,0,{label:'Ezreal replaces Lulu',event:{type:'session',input:lessPeel}},
  {label:'Janna replaces Nautilus',event:{type:'session',input:lessDive}});
steps.forEach((s,i)=>scene.add(new Option(s.label,String(i))));
scene.selectedIndex=1;
const session=new DraftSession();
let current:ReturnType<DraftSession['current']>=null;
let recommendation:Recommendation|null=null;
let selected='', now=0;

function card(c:Choice,index:number) {
  const checked=c.id===selected;
  const list=(ids:number[],sep=' · ')=>ids.map(id=>names[id]??String(id)).join(sep);
  const e=c.evidence;
  return `<label class="card ${checked?'selected':''}">
  <span class="${index?'tag':'pick'}">${index?'Alternative':'First choice'}</span>
  <span class="choicehead"><strong>${c.label}</strong><input type="radio" name="choice" value="${c.id}" ${checked?'checked':''}></span>
  <span class="description">${c.reasons.filter(r=>!r.startsWith('Synthetic ranking')).join(' ')}</span>
  ${e?`<span class="evidence">Synthetic · ${e.wins}/${e.games} wins · ${(e.adjusted*100).toFixed(1)}% adjusted</span>`:''}
  <span class="tree">${names[c.page.perks[0]]} · ${c.page.secondary===8200?'Sorcery':'Resolve'}</span>
  <span class="perks">${list(c.page.perks.slice(1))}</span>
  <span class="shards">${list(c.page.shards)}</span>
  <span class="blocks">${c.blocks.map(b=>`<span class="block"><span>${b.label}</span><b>${list(b.items,b.label==='Core'?' → ':b.label==='First recall options'?' or ':' + ')}</b></span>`).join('')}</span>
  </label>`;
}
function refresh(){
  el('feedback').textContent='';
  apply.disabled=!selected || !(input('runes').checked || input('items').checked);
}
function render(){
  // Selecting a frame starts an independent replay at its synthetic time.
  session.update({type:'disconnect'},++now);
  current=session.update(steps[scene.selectedIndex].event,++now);
  const s=current;
  const local=s?.allies.find(p=>p.slot===s.localSlot);
  el('clock').textContent=s?.remainingMs ? (s.remainingMs/1000).toFixed(1)+' s · paused':'Draft closed';
  el('lineup').innerHTML=s ? [s.allies,s.enemies].map((picks,i)=>
    `<div class="team"><span class="side">${i?'Opponents':'Your team'}</span>${picks.map(p=>
      `<span class="champ ${local===p?'you':''}">${names[p.championId]}</span>`).join('')}</div>`).join(''):'No active draft. Previous choices cleared.';
  el('role').textContent=local?names[local.championId]+' · '+(s?.role==='BOTTOM'?'Bottom':s?.role==='SUPPORT'?'Support':'Unassigned'):'Waiting for draft';
  recommendation=s?recommend(s,pilotCatalog):null;
  if(s && recommendation?.choices.length && input('stats').checked){
    recommendation=withEvidence(recommendation,pack,{mode:'fixture',context:contextForDraft(s),
      nowMs:pack.cutoff+100,maxAgeMs:60000,rerankFixture:true});
  }
  const choices=recommendation?.choices??[];
  selected=choices[0]?.id||'';
  el('basis').textContent=choices.length?(input('stats').checked?'Synthetic results · page win rates only':'Composition rules · no win-rate data'):'Import unavailable';
  if(choices.length)el('options').innerHTML=choices.map(card).join('');
  else {
    const hint=document.createElement('div');
    hint.className='empty';
    hint.textContent=!s?'Select Final lock to replay both choices.':!s.role?'Confirm your role first.':recommendation!.reason;
    el('options').replaceChildren(hint);
  }
  refresh();
}
el('options').addEventListener('change',event=>{
  selected=(event.target as HTMLInputElement).value;
  for(const node of document.querySelectorAll('.card'))node.classList.toggle('selected',!!node.querySelector(':checked'));
  refresh();
});
scene.onchange=render;
input('stats').onchange=render;
for(const key of ['items','runes','fault'])el(key).onchange=refresh;
el('next').onclick=()=>{ scene.selectedIndex=(scene.selectedIndex+1)%steps.length;render(); };
apply.onclick=()=>{
  if(!selected || !current || !recommendation || apply.disabled)return;
  const parts:ApplyRequest['parts']=[];
  if(input('runes').checked)parts.push('runes');
  if(input('items').checked)parts.push('items');
  const state={account:1,snapshot:current,recommendation,now};
  const sim=new Simulator(()=>state);
  const fault=(el('fault') as HTMLSelectElement).value;
  if(fault==='full')sim.store.capacity=1;
  const request=sim.prepare(selected,parts);
  if(fault==='late')state.now=current.deadlineMs!;
  if(fault==='swap')state.snapshot={...current,revision:current.revision+1};
  if(fault==='edit')sim.store.active='manual';
  const result=sim.apply(request);
  el('feedback').textContent='Simulation · '+parts.map(p=>
    (p==='runes'?'Runes':'Items')+' — '+result[p].reason).join('  /  ');
};
render();
