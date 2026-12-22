import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dir=fileURLToPath(new URL('.',import.meta.url));
const result=await build({absWorkingDir:dir,entryPoints:['renderer/index.ts'],bundle:true,write:false,
  minify:true,platform:'browser',target:'es2022',metafile:true});
if(Object.keys(result.metafile.inputs).some(path=>/riot-api|desktop.client|loadout-evidence/.test(path)))
  throw Error('Unexpected private dependency');
const css=await readFile(new URL('./renderer/style.css',import.meta.url),'utf8');
const html=await readFile(new URL('./renderer/index.html',import.meta.url),'utf8');
const script=result.outputFiles[0].text;
if(/<\/script/i.test(script)) throw Error('Unexpected end tag');
const output=html.replace('/*STYLES*/',()=>css).replace('/*SCRIPT*/',()=>script);
await mkdir(new URL('dist/',import.meta.url),{recursive:true});
await writeFile(new URL('dist/ClimbLoop-Draft.html',import.meta.url),output);
console.log('Built desktop/dist/ClimbLoop-Draft.html (offline simulation only)');
