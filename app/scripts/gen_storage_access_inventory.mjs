/** Static call-site inventory only. Does not open storage or examine any runtime contents. */
import ts from 'typescript'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const root=resolve(app,'src'), outputPath=resolve(app,'../docs/جرد-استدعاءات-التخزين-المحلي.json')
function* files(dir) {
 for(const entry of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
  const path=resolve(dir,entry.name)
  if(entry.isDirectory()) yield* files(path)
  else if(entry.isFile() && /\.(?:tsx?|jsx?)$/.test(entry.name)) yield path
 }
}
const accesses=[]
const operations=new Set(['getItem','setItem','removeItem','clear','key'])
const receivers=new Set(['localStorage','sessionStorage','secureStorage','appStorage'])
for(const path of files(root)) {
 const text=readFileSync(path,'utf8'), file=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,path.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
 const visit=node=>{
  if(ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && operations.has(node.expression.name.text)) {
   const receiver=node.expression.expression.getText(file), last=receiver.split('.').at(-1)
   if(receivers.has(last)) accesses.push({file:relative(app,path).split(sep).join('/'),line:file.getLineAndCharacterOfPosition(node.getStart(file)).line+1,receiver,operation:node.expression.name.text,keyExpression:node.arguments[0]?.getText(file).replace(/\s+/g,' ') ?? null})
  }
  ts.forEachChild(node,visit)
 }
 visit(file)
}
const output=JSON.stringify({description:'Static direct storage call sites only; aliases, computed access, IPC, desktop files, key resolution and historical data need separate investigation. No runtime storage is read.',accesses},null,2)+'\n'
if(process.argv.includes('--check')) {if(readFileSync(outputPath,'utf8')!==output){console.error('Storage access inventory is stale');process.exitCode=1}else console.log('Storage access inventory matches')}
else {writeFileSync(outputPath,output);console.log(`Recorded ${accesses.length} direct storage calls`)}
