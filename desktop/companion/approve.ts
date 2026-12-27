import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { APPROVED, approve, COLLECTED } from './options';

// Run only after the owner has reviewed this exact file. A rebuilt file needs a new review.
const { values } = parseArgs({ options: { options: { type: 'string', default: COLLECTED } } });
const { file, options } = approve(JSON.parse(await readFile(values.options, 'utf8')));
await mkdir(dirname(APPROVED), { recursive: true });
await writeFile(APPROVED, JSON.stringify(file));
console.log(`Approved for real drafts: patch ${options.patch}, ${options.groups.length} champion and role pairs, ` +
  `${options.groups.reduce((sum, g) => sum + g.choices.length, 0)} options, from ${options.matches} matches.`);
console.log('Saved to ' + APPROVED);
