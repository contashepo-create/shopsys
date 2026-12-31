// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const inventory = JSON.parse(readFileSync(resolve(root, '../docs/جرد-حقول-مخازن-البيانات.json'), 'utf8')) as {
 stores: { store: string; fields: { key: string; disposition: string; sourceExpression?: string }[] }[]
}
describe('جرد تصميم ملكية المخزنين', () => {
 it('يطابق واجهات المخازن الحالية بدلاً من قبول جرد قديم', () => {
  expect(execFileSync(process.execPath, ['scripts/gen_domain_inventory.mjs', '--check'], { cwd: root, encoding: 'utf8' })).toContain('matches')
  expect(inventory.stores.map(s => s.store)).toEqual(['shopsys-data', 'shopsys-app'])
  expect(inventory.stores.every(s => s.fields.length > 0 && new Set(s.fields.map(f => f.key)).size === s.fields.length)).toBe(true)
 })
 it('يسجل إعلانات الأنواع المتداخلة والإحالات إليها مع كشف تغيرها', () => {
  expect(execFileSync(process.execPath, ['scripts/gen_domain_type_inventory.mjs', '--check'], { cwd: root, encoding: 'utf8' })).toContain('matches')
  const nested = JSON.parse(readFileSync(resolve(root, '../docs/جرد-أنواع-حقول-المخازن.json'), 'utf8')) as { definitions: {name:string; file:string}[]; unresolved:string[] }
  for (const [name,file] of [['JournalEntry','src/core/ledger.ts'],['JournalLine','src/core/ledger.ts'],['FiscalYear','src/core/fiscal.ts'],['Project','src/core/contracting.ts']]) expect(nested.definitions.some(d => d.name === name && d.file === file)).toBe(true)
  expect(nested.unresolved).toEqual([])
 })
 it('يحصر استدعاءات التخزين المباشرة دون قراءة بيانات مستخدم', () => {
  expect(execFileSync(process.execPath, ['scripts/gen_storage_access_inventory.mjs', '--check'], {cwd:root, encoding:'utf8'})).toContain('matches')
  const report=JSON.parse(readFileSync(resolve(root, '../docs/جرد-استدعاءات-التخزين-المحلي.json'), 'utf8')) as {accesses:{file:string;receiver:string;operation:string}[]}
  expect(report.accesses.some(a => a.file==='src/data/secureStorage.ts' && a.receiver==='localStorage' && a.operation==='getItem')).toBe(true)
  expect(report.accesses.some(a => a.receiver==='sessionStorage')).toBe(true)
 })
 it('يمنح كل خاصية حالية مجموعة تصميم واحدة دون تداخل أو مفاتيح مجهولة', () => {
  const proposed=JSON.parse(readFileSync(resolve(root, 'desktop/sqlite/design/domain-ownership-draft.json'), 'utf8')) as Record<string, Record<string,string>>
  for (const store of inventory.stores) {
   const groups=proposed[store.store]
   expect(groups).toBeDefined()
   const keys=Object.values(groups).flatMap(value=>value.split(/\s+/).filter(Boolean))
   expect(new Set(keys).size).toBe(keys.length)
   expect([...keys].sort()).toEqual(store.fields.map(field=>field.key).sort())
  }
 })
 it('يطابق الاستثناءات والبدائل الفعلية في partialize وليس مجرد أسماء مفترضة', () => {
  const file = 'src/stores/app.store.ts'
  const source = ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true)
  const candidates: ts.PropertyAssignment[] = []
  const walk = (node: ts.Node) => {
   if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'partialize') candidates.push(node)
   ts.forEachChild(node, walk)
  }
  walk(source)
  expect(candidates).toHaveLength(1)
  const fn = candidates[0].initializer
  if (!ts.isArrowFunction(fn) || !ts.isBlock(fn.body)) throw new Error('partialize has changed form')
  const declaration = fn.body.statements.find(ts.isVariableStatement)?.declarationList.declarations[0]
  if (!declaration || !ts.isObjectBindingPattern(declaration.name)) throw new Error('partialize exclusions not found')
  const actualExcluded = declaration.name.elements.filter(e => !e.dotDotDotToken).map(e => (e.propertyName ?? e.name).getText(source)).sort()
  const state = inventory.stores.find(s => s.store === 'shopsys-app')!
  expect(state.fields.filter(f => f.disposition === 'session-only').map(f => f.key).sort()).toEqual(actualExcluded)
  const result = fn.body.statements.find(ts.isReturnStatement)?.expression
  if (!result || !ts.isObjectLiteralExpression(result)) throw new Error('partialize result not found')
  const actualAliases = result.properties.filter(ts.isPropertyAssignment).map(p => ({ key: p.name.getText(source), sourceExpression: p.initializer.getText(source).replace(/\bstate\./g, '') })).sort((a,b) => a.key.localeCompare(b.key))
  const recordedAliases = state.fields.filter(f => f.disposition === 'persisted-alias').map(f => ({ key:f.key, sourceExpression:f.sourceExpression })).sort((a,b) => a.key.localeCompare(b.key))
  expect(recordedAliases).toEqual(actualAliases.filter(a => a.key !== a.sourceExpression))
 })
})
