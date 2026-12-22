import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class FixtureElement {
  selectedIndex=0;
  checked=false;
  disabled=false;
  textContent='';
  innerHTML='';
  value='';
  className='';
  onchange=()=>{};
  onclick=()=>{};
  add(option:HTMLOptionElement){void option;}
  replaceChildren(child:FixtureElement){this.innerHTML=child.textContent;}
  addEventListener(key:string, fn:()=>void){if(key==='change') this.onchange=fn;}
}

test('offline controls rerank only synthetic data, abstain and show partial results', async()=>{
  const source=readFileSync(new URL('../renderer/index.html',import.meta.url),'utf8');
  const fields=new Map<string,FixtureElement>();
  for (const m of source.matchAll(/id="([a-z]+)"[^>]*>/g)) {
    const field=new FixtureElement();
    field.checked=m[0].includes('checked');
    fields.set(m[1],field);
  }
  const get=(id:string)=>fields.get(id)!;
  const doc={getElementById:get,createElement:()=>new FixtureElement()};
  Object.assign(globalThis,{document:doc,Option:class {}});
  try{
    await import('../renderer/index');
    const options=get('options'), stats=get('stats'), scene=get('scene');
    const first=(name:string)=>options.innerHTML.includes('<strong>'+name+'</strong><input type="radio" name="choice" value="') &&
      options.innerHTML.indexOf(name)<options.innerHTML.indexOf('Alternative');
    assert.ok(first('Sustained damage'));
    assert.match(options.innerHTML,/B\. F\. Sword or Long Sword/);
    assert.doesNotMatch(options.innerHTML,/adjusted/);
    get('apply').onclick();
    assert.match(get('feedback').textContent,/selection verified.*set verified/);
    get('fault').value='full';
    get('apply').onclick();
    assert.match(get('feedback').textContent,/No free page.*set verified/);
    stats.checked=true;
    stats.onchange();
    assert.ok(first('Survive the engage'));
    assert.match(options.innerHTML,/Synthetic · 65\/100 wins · 61.7% adjusted/);
    stats.checked=false;
    get('next').onclick();
    assert.ok(first('Survive the engage'));
    for(const n of [0,5,6,7,9,11,12,13]) {
      scene.selectedIndex=n;
      scene.onchange();
      assert.equal(get('apply').disabled,true);
      assert.doesNotMatch(options.innerHTML,/Sustained damage/);
    }
  } finally {
    Reflect.deleteProperty(globalThis,'document');
    Reflect.deleteProperty(globalThis,'Option');
  }
});
