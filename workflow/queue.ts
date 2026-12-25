import plan from './draft.json';

export type RecordEntry = { id:string; result:'accepted'|'failed'|'blocked'|'reviewed'|'partial'; evidence:string };
type Story = typeof plan.userStories[number];
export function schedule(log: RecordEntry[], attemptsThisBatch=0) {
  const { maxConcurrentWorkers, maxAttemptsPerStory, maxIterationsPerBatch }=plan.policy;
  if(!Number.isInteger(attemptsThisBatch) || attemptsThisBatch<0) throw Error('Invalid batch count');
  const tasks=new Map(plan.userStories.map(s=>[s.id,s]));
  const passed=new Set<string>();
  const attempts=new Map<string,string[]>();
  const held=new Set<string>();
  const partial=new Set<string>();
  const ready=(s:Story)=>s.dependsOn.every(id=>passed.has(id));
  for(const record of log) {
    const {id,result,evidence}=record;
    const s=tasks.get(id);
    if(!s || !evidence?.trim() || passed.has(id)) throw Error('Invalid work record for '+id);
    if(result==='partial'){partial.add(id);continue;}
    if(!ready(s)) throw Error('Missing dependencies for '+id);
    if(result==='blocked'){held.add(id);continue;}
    if(result==='failed'){
      const failures=attempts.get(id)??[];
      failures.push(evidence);
      if(failures.length>=maxAttemptsPerStory || failures.filter(f=>f===evidence).length>=2) held.add(id);
      attempts.set(id,failures);
      continue;
    }
    if(held.has(id) || result!==(s.manualGate?'reviewed':'accepted')) throw Error('Review required for '+id);
    partial.delete(id);
    passed.add(id);
  }
  const workers:Story[]=[];
  const manual:string[]=[];
  const slots=Math.min(maxConcurrentWorkers,Math.max(0,maxIterationsPerBatch-attemptsThisBatch));
  const paths=(s:Story)=>s.scope.split(', ').map(p=>p.split('*')[0]);
  for(const s of [...tasks.values()].sort((a,b)=>a.priority-b.priority)){
    if(passed.has(s.id)||held.has(s.id)||!ready(s))continue;
    if(s.manualGate){manual.push(s.id);continue;}
    if(workers.length>=slots || workers.some(w=>w.owner===s.owner ||
      paths(w).some(a=>paths(s).some(b=>a.startsWith(b)||b.startsWith(a))))) continue;
    workers.push(s);
  }
  return {accepted:[...passed],partial:[...partial],manual,held:[...held],workers};
}
