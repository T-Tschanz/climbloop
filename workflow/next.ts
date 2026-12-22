import {readFileSync} from 'node:fs';
import {schedule} from './queue';

const lines=readFileSync(new URL('./progress.jsonl',import.meta.url),'utf8').trim();
const state=schedule(lines ? lines.split(/\r?\n/).map(line=>JSON.parse(line)) : [], Number(process.argv[2]??0));
console.log(JSON.stringify(state,null,2));
