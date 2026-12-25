import { replay } from './replay';

console.log('ClimbLoop  /  Offline replay  /  Synthetic Jinx bottom draft');
console.log('No client, network, saved changes or historical win rates.\n');
const frames = replay();
for (const {step,state,recommendation} of frames) {
  console.log(step.label.padEnd(18), state.padEnd(14), recommendation?.choices.map(c=>c.label).join(' | ') || recommendation?.reason || '');
  if (state !== step.expected) process.exitCode = 1;
}
for (const c of frames[1].recommendation?.choices ?? []) {
  console.log('\n'+c.label, '·', c.reasons.join(' '));
  console.log('Runes', c.page.perks.join(' / '), '· Shards', c.page.shards.join(' / '));
  for(const block of c.blocks) console.log(block.label.padEnd(20),block.items.join(' → '));
}
const times = Array.from({length:100},()=>{
  const start = performance.now();
  replay();
  return performance.now()-start;
}).sort((a,b)=>a-b);
console.log('\n100 offline sequences · p95', times[94].toFixed(2),'ms (logic only, excludes UI and imports)');
