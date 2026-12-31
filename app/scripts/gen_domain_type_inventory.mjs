/** Reachable declared types from current persisted-state interfaces; does not inspect customer data. */
import ts from 'typescript'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, relative, resolve, sep, isAbsolute } from 'node:path'
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rootFiles = ['src/data/repo.ts','src/stores/app.store.ts'].map(p=>resolve(app,p))
const program = ts.createProgram(rootFiles, {noEmit:true,allowImportingTsExtensions:true,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,skipLibCheck:true})
const checker=program.getTypeChecker(), declarations=new Map(), unresolved=new Set(), external=new Set()
const relativePath = path => relative(app, path).split(sep).join('/')
const isAppSource = path => { const part = relative(resolve(app, 'src'), path); return part !== '' && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part) }
const queue=[]
function enqueue(node) {
 const path=node.getSourceFile().fileName
 if (!isAppSource(path) || !(ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)))) return false
 const key=`${relativePath(path)}:${node.name.text}:${node.getStart()}`
 if(!declarations.has(key)) { declarations.set(key,node); queue.push(node) }
 return true
}
function scan(node) {
 let ref
 if(ts.isTypeReferenceNode(node)) ref=node.typeName
 else if(ts.isExpressionWithTypeArguments(node)) ref=node.expression
 else if(ts.isTypeQueryNode(node)) ref=node.exprName
 if(ref) {
  let symbol=checker.getSymbolAtLocation(ref)
  if(symbol && symbol.flags & ts.SymbolFlags.Alias) symbol=checker.getAliasedSymbol(symbol)
  if(!symbol) unresolved.add(`${relativePath(node.getSourceFile().fileName)}:${ref.getText()}`)
  else if(!(symbol.declarations ?? []).map(enqueue).some(Boolean)) {
   const source=symbol.declarations?.[0]?.getSourceFile().fileName
   external.add(`${source && isAppSource(source) ? relativePath(source) : 'external-or-built-in'}:${ref.getText()}`)
  }
 }
 ts.forEachChild(node,scan)
}
for(const [i,name] of ['DataState','AppState'].entries()) {
 const source=program.getSourceFile(rootFiles[i]); const decl=source?.statements.find(n=>ts.isInterfaceDeclaration(n)&&n.name.text===name)
 if(!decl) throw new Error(`Missing ${name}`)
 for(const m of decl.members) if(ts.isPropertySignature(m) && m.type && !ts.isFunctionTypeNode(m.type)) scan(m.type)
}
while(queue.length) scan(queue.shift())
const result={ description:'Static reachability inventory of TypeScript declarations, not a schema mapping or evidence that all legacy/nested data is represented.', definitions:[...declarations.values()].map(node=>({file:relativePath(node.getSourceFile().fileName),name:node.name.text,kind:ts.SyntaxKind[node.kind],declaration:node.getText().replace(/\r\n/g,'\n')})).sort((a,b)=>a.file.localeCompare(b.file,'en') || a.name.localeCompare(b.name,'en')), unresolved:[...unresolved].sort(), externalOrNonType:[...external].sort() }
const output=JSON.stringify(result,null,2)+'\n', destination=resolve(app,'../docs/جرد-أنواع-حقول-المخازن.json')
if(process.argv.includes('--check')) { if(readFileSync(destination,'utf8')!==output) {console.error('Type inventory is stale');process.exitCode=1} else console.log('Type inventory matches') }
else {writeFileSync(destination,output);console.log(`definitions=${result.definitions.length} unresolved=${result.unresolved.length} external-or-non-type=${result.externalOrNonType.length}`)}
