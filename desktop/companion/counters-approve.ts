import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { APPROVED_COUNTERS, BUILT, parseCounters } from './counters';

// Run only after the owner has reviewed this exact file. A rebuilt file needs a new review.
const { values } = parseArgs({ options: { counters: { type: 'string', default: BUILT } } });
const file = parseCounters(JSON.parse(await readFile(values.counters, 'utf8')));
await mkdir(dirname(APPROVED_COUNTERS), { recursive: true });
await writeFile(APPROVED_COUNTERS, JSON.stringify({ ...file, status: 'reviewed' }));
console.log(`Counterpicks approved for real drafts: patch ${file.patch}, from ${file.matches} matches.`);
console.log('Saved to ' + APPROVED_COUNTERS);
