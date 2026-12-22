import type { ApplyRequest, ApplyResult, DraftSnapshot, ItemBlock, PartResult, Recommendation, RunePage } from '../../lib/draft/contracts';

type Context = { snapshot: DraftSnapshot|null; recommendation: Recommendation|null; now: number; account: number };
type Page = { id:string; title:string; page:RunePage|null };
type SetEntry = { id:string; title:string; blocks:ItemBlock[] };
type Store = { pages:Page[]; active:string; sets:SetEntry[]; capacity:number };
type Ticket = { request: ApplyRequest; account:number; before:string; offer:string; issued:number };
const skipped = (reason:string):PartResult=>({status:'skipped',reason});
const failed = (reason:string):PartResult=>({status:'failed',reason});
const verified = (reason:string):PartResult=>({status:'verified',reason});
const label = 'Draft changed, edited or too little time remaining';
const encode = (value:unknown)=>JSON.stringify(value);

// In-memory only. The simulation clock and budget do not authorize real client writes.
export class Simulator {
  enabled = true;
  writes = 0;
  afterWrite?: (kind:'page'|'activate'|'items')=>void;
  store:Store={
    pages:[{id:'personal',title:'Favorite',page:null}], active:'personal', capacity:2,
    sets:[{id:'personal',title:'Personal',blocks:[]}],
  };
  private ownedPage?:string;
  private ownedSet?:string;
  private readonly owner:number;
  private ticket?:Ticket;
  constructor(private readonly read:()=>Context){ this.owner=read().account; }

  prepare(choiceId:string, parts:ApplyRequest['parts']):ApplyRequest {
    const {account,recommendation:r,now}=this.read();
    this.ticket=undefined;
    if(!r || r.source!=='fixture' || !r.choices.some(c=>c.id===choiceId) ||
      !parts.length || !parts.every(p=>p==='runes'||p==='items') || new Set(parts).size!==parts.length)
      throw Error('Select a supported simulation choice');
    const request:ApplyRequest={version:1,generation:r.generation,revision:r.revision,packId:r.packId,
      choiceId,parts:[...parts],confirmation:crypto.getRandomValues(new Uint32Array(4)).join('-')};
    this.ticket={request,account,before:encode(this.store),offer:encode(r),issued:now};
    return structuredClone(request);
  }

  apply(request:ApplyRequest):ApplyResult {
    const result:ApplyResult={version:1,runes:skipped('Not requested'),items:skipped('Not requested')};
    const ticket=this.ticket;
    this.ticket=undefined;
    if(!ticket || encode(request)!==encode(ticket.request)) {
      const reason='Invalid or already used confirmation';
      return {version:1,runes:skipped(reason),items:skipped(reason)};
    }
    let expected=ticket.before;
    const {choiceId,parts,revision,generation}=ticket.request;
    const safe=()=>{
      const {account,now,snapshot:s,recommendation:r}=this.read();
      return this.enabled && this.owner===account && ticket.account===account &&
        s?.ready && r?.source==='fixture' && s.revision===revision && s.generation===generation &&
        s.patch===r.patch && Number.isFinite(now) && now>=ticket.issued &&
        s.deadlineMs!==null && r.expiresMs!==null && Math.min(s.deadlineMs,r.expiresMs)-now>2000 &&
        encode(r)===ticket.offer && encode(this.store)===expected;
    };
    const choice=this.read().recommendation?.choices.find(c=>c.id===choiceId);
    if(!safe() || !choice) return {version:1,runes:skipped(label),items:skipped(label)};
    const commit=(kind:'page'|'activate'|'items',changes:Partial<Store>)=>{
      if(!safe()) throw Error('Expired');
      const next={...this.store,...structuredClone(changes)};
      expected=encode(next);
      this.store=next;
      this.writes++;
      this.afterWrite?.(kind);
      if(!safe()) throw Error('Readback or context changed');
    };
    let part:'runes'|'items'='runes';
    try {
      if(parts.includes('runes')){
        const prior=this.store.pages.find(p=>p.id==='draft-page');
        const page:Page={id:'draft-page',title:'ClimbLoop',page:choice.page};
        if(encode(prior)!==this.ownedPage) result.runes=failed('Existing page changed');
        else if(!prior && this.store.pages.length>=this.store.capacity) result.runes=failed('No free page slot');
        else {
          commit('page',{pages:prior?this.store.pages.map(p=>p===prior?page:p):[...this.store.pages,page]});
          this.ownedPage=encode(page);
          commit('activate',{active:page.id});
          result.runes=verified('Page and active selection verified');
        }
      }
      part='items';
      if(parts.includes('items')){
        const prior=this.store.sets.find(s=>s.id==='draft-set');
        const entry:SetEntry={id:'draft-set',title:'ClimbLoop',blocks:choice.blocks};
        if(encode(prior)!==this.ownedSet) result.items=failed('Existing set changed');
        else {
          commit('items',{sets:prior?this.store.sets.map(s=>s===prior?entry:s):[...this.store.sets,entry]});
          this.ownedSet=encode(entry);
          result.items=verified('Custom set verified');
        }
      }
    } catch {
      result[part]={status:'unknown',reason:'Could not confirm change. Check before retrying.'};
      if(part==='runes' && parts.includes('items'))result.items=skipped('Stopped after uncertain page change');
    }
    return result;
  }
}
