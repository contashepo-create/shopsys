/** Static design inventory; it never reads user data or writes a database. */
import ts from 'typescript'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const destination = resolve(app, '../docs/جرد-حقول-مخازن-البيانات.json')
const sources = [
  { store: 'shopsys-data', file: 'src/data/repo.ts', name: 'DataState' },
  { store: 'shopsys-app', file: 'src/stores/app.store.ts', name: 'AppState' },
]
// These are excluded or replaced by AppState.partialize, not inferred from their names.
const excluded = new Set(['activatedPayload', 'licenseAudit', 'activeBranchContext'])
const aliases = { setup: 'companySetup', receipt: 'baseReceipt', einvoice: 'baseEinvoice', approvals: 'baseApprovals', reportPrint: 'baseReportPrint ?? reportPrint', baseReportPrint: 'baseReportPrint ?? reportPrint' }
function inventory({ store, file, name }) {
  const text = readFileSync(resolve(app, file), 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const declaration = source.statements.find(node => ts.isInterfaceDeclaration(node) && node.name.text === name)
  if (!declaration) throw new Error(`Missing interface ${name}`)
  const fields = []
  for (const member of declaration.members) {
    if (!ts.isPropertySignature(member) || !member.type || !member.name || !ts.isIdentifier(member.name)) throw new Error(`Unsupported declaration in ${name}: ${member.getText(source).slice(0, 80)}`)
    if (ts.isFunctionTypeNode(member.type)) continue
    const type = member.type.getText(source).replace(/\s+/g, ' ').trim()
    if (type.includes('=>')) throw new Error(`Potential callable data property: ${name}.${member.name.text}`)
    const key = member.name.text
    const disposition = store === 'shopsys-app' && excluded.has(key) ? 'session-only' : store === 'shopsys-app' && Object.hasOwn(aliases, key) ? 'persisted-alias' : 'persisted-candidate'
    fields.push({ key, type, optional: !!member.questionToken, disposition, ...(disposition === 'persisted-alias' ? { sourceExpression: aliases[key] } : {}) })
  }
  fields.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  if (new Set(fields.map(field => field.key)).size !== fields.length) throw new Error(`Duplicate state field in ${name}`)
  return { store, interface: name, source: file, fields }
}
const result = {
  description: 'Static top-level TypeScript inventory, not evidence of actual persisted records or a migration mapping. Unknown legacy fields and nested types require separate investigation.',
  stores: sources.map(inventory),
}
const output = JSON.stringify(result, null, 2) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(destination, 'utf8') !== output) { console.error('Domain inventory is stale; run node scripts/gen_domain_inventory.mjs'); process.exitCode = 1 }
  else console.log('Domain inventory matches source interfaces')
} else {
  writeFileSync(destination, output)
  console.log(`Wrote ${result.stores.map(s => `${s.store}: ${s.fields.length}`).join(', ')}`)
}
