import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildCounters, BUILT } from './counters';
import { countersPage } from './counters-page';
import { loadNames } from './names';

const { values } = parseArgs({ options: {
  matches: { type: 'string', default: fileURLToPath(new URL('../../../ClimbLoop-stats/outputs/population/na1-diamond-emerald/matches.jsonl', import.meta.url)) },
  out: { type: 'string', default: BUILT },
  patch: { type: 'string' },
} });
// The collector may be adding to this file, so the last line can be half written.
const text = await readFile(values.matches, 'utf8');
const matches = text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean)
  .map(line => JSON.parse(line).rows as Parameters<typeof buildCounters>[0][number]).filter(rows => rows.length === 10);
const games = new Map<string, number>();
for (const [{ patch }] of matches) games.set(patch, (games.get(patch) ?? 0) + 1);
const patch = values.patch ?? [...games].sort((a, b) => b[1] - a[1])[0]?.[0];
if (!patch) throw new Error('No collected matches in ' + values.matches);
const file = buildCounters(matches, patch);
await mkdir(dirname(values.out), { recursive: true });
await writeFile(values.out, JSON.stringify(file));
const page = join(dirname(values.out), 'counters-review.html');
await writeFile(page, countersPage(file, (await loadNames()).champions));
console.log(`Counterpicks for patch ${patch} from ${file.matches} matches with lane gold saved to ${values.out}`);
console.log('Review page: ' + page);
