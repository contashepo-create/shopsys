/** تجربة مستقلة لفروع وعملاء ومشاريع ومبيعات وأسطرها، ليست قاعدة إنتاج أو نسخة احتياطية. */
import { statSync } from 'node:fs'
import type Database from 'better-sqlite3'

type Obj = Record<string, unknown>
type SqlValue = string | number | null
const object = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const int = (v: unknown, name: string): number => { if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error(`قيمة عددية غير صالحة: ${name}`); return v }
const optionalInt = (v: unknown, name: string): number | null => v == null ? null : int(v, name)
const text = (v: unknown, name: string): string => { if (typeof v !== 'string') throw new Error(`قيمة نصية غير صالحة: ${name}`); return v }
const optionalText = (v: unknown, name: string): string | null => v == null ? null : text(v, name)
const optionalNumber = (v: unknown, name: string): number | null => { if (v == null) return null; if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`قيمة كمية غير صالحة: ${name}`); return v }

type Spec = { source: string; table: string; columns: string[]; project: (row: Obj) => SqlValue[] }
const specs: Spec[] = [
  { source: 'branches', table: 'trial_branches', columns: ['id', 'name_ar'], project: r => [int(r.id, 'branch.id'), text(r.nameAr, 'branch.nameAr')] },
  { source: 'customers', table: 'trial_customers', columns: ['id', 'branch_id', 'name_ar'], project: r => [int(r.id, 'customer.id'), optionalInt(r.branchId, 'customer.branchId'), text(r.nameAr, 'customer.nameAr')] },
  { source: 'projects', table: 'trial_projects', columns: ['id', 'branch_id', 'client_id', 'code', 'name_ar', 'contract_minor'], project: r => [int(r.id, 'project.id'), optionalInt(r.branchId, 'project.branchId'), optionalInt(r.clientId, 'project.clientId'), optionalText(r.code, 'project.code'), text(r.nameAr, 'project.nameAr'), optionalInt(r.contractValueMinor, 'project.contractValueMinor')] },
  { source: 'sales', table: 'trial_sales', columns: ['id', 'branch_id', 'customer_id', 'project_id', 'invoice_number', 'sale_date', 'total_minor'], project: r => [int(r.id, 'sale.id'), optionalInt(r.branchId, 'sale.branchId'), optionalInt(r.customerId, 'sale.customerId'), optionalInt(r.projectId, 'sale.projectId'), optionalText(r.invoiceNumber, 'sale.invoiceNumber'), text(r.date, 'sale.date'), optionalInt(object(r.totals) ? r.totals.totalMinor : null, 'sale.totalMinor')] },
]
const saleLine = (r: Obj): SqlValue[] => [optionalInt(r.itemId, 'line.itemId'), optionalNumber(r.qty, 'line.qty'), optionalInt(r.unitPriceMinor, 'line.unitPriceMinor')]
function stateFrom(source: Database.Database): Obj {
  const found = source.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as { payload_json: string | null } | undefined
  if (!found?.payload_json) throw new Error('لقطة البيانات مفقودة')
  let parsed: unknown
  try { parsed = JSON.parse(found.payload_json) } catch { throw new Error('لقطة البيانات غير قابلة للتحليل') }
  if (!object(parsed)) throw new Error('لقطة البيانات غير صالحة')
  const state = Object.hasOwn(parsed, 'state') ? parsed.state : parsed
  if (!object(state)) throw new Error('حالة البيانات غير صالحة')
  return state
}
function entries(state: Obj, name: string): Obj[] {
  const list = state[name]
  if (!Array.isArray(list) || !list.every(object)) throw new Error(`مجموعة ${name} غير صالحة`)
  return list
}
function separate(source: Database.Database, target: Database.Database): void {
  if (source === target || !source.readonly || target.readonly) throw new Error('يلزم مصدر للقراءة فقط وهدف منفصل')
  const path = (db: Database.Database) => (db.pragma('database_list') as { name: string; file: string }[]).find(x => x.name === 'main')?.file
  const a = path(source), b = path(target)
  if (a && b) { const x = statSync(a), y = statSync(b); if (x.dev === y.dev && x.ino === y.ino) throw new Error('المصدر والهدف هما الملف نفسه') }
}
export type BusinessTrialResult = { branches: number; customers: number; projects: number; sales: number; saleLines: number; missingBranchLinks: number; missingCustomerLinks: number; missingProjectLinks: number }
/** المصدر للقراءة فقط والهدف الفارغ يحفظ بمعاملة واحدة. العلاقات التاريخية غير المؤكدة تُبلَّغ ولا تُصحَّح. */
export function buildBusinessTrial(source: Database.Database, target: Database.Database): BusinessTrialResult {
  separate(source, target)
  if (target.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) throw new Error('قاعدة الهدف ليست فارغة')
  target.pragma('foreign_keys = ON')
  return source.transaction(() => {
    const state = stateFrom(source)
    return target.transaction(() => {
      target.exec(`
        CREATE TABLE trial_branches (position INTEGER PRIMARY KEY, id INTEGER NOT NULL UNIQUE, name_ar TEXT NOT NULL, payload_json TEXT NOT NULL);
        CREATE TABLE trial_customers (position INTEGER PRIMARY KEY, id INTEGER NOT NULL UNIQUE, branch_id INTEGER, name_ar TEXT NOT NULL, payload_json TEXT NOT NULL);
        CREATE TABLE trial_projects (position INTEGER PRIMARY KEY, id INTEGER NOT NULL UNIQUE, branch_id INTEGER, client_id INTEGER, code TEXT, name_ar TEXT NOT NULL, contract_minor INTEGER, payload_json TEXT NOT NULL);
        CREATE TABLE trial_sales (position INTEGER PRIMARY KEY, id INTEGER NOT NULL UNIQUE, branch_id INTEGER, customer_id INTEGER, project_id INTEGER, invoice_number TEXT, sale_date TEXT NOT NULL, total_minor INTEGER, payload_json TEXT NOT NULL);
        CREATE TABLE trial_sale_lines (sale_position INTEGER NOT NULL REFERENCES trial_sales(position), position INTEGER NOT NULL, item_id INTEGER, quantity REAL, unit_price_minor INTEGER, payload_json TEXT NOT NULL, PRIMARY KEY(sale_position, position));
        CREATE INDEX trial_sales_branch_date ON trial_sales(branch_id,sale_date);
        CREATE INDEX trial_projects_branch ON trial_projects(branch_id);
      `)
      const counts: Record<string, number> = {}
      for (const spec of specs) {
        const rows = entries(state, spec.source); counts[spec.source] = rows.length
        const columns = ['position', ...spec.columns, 'payload_json']
        const insert = target.prepare(`INSERT INTO ${spec.table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
        rows.forEach((r, i) => insert.run(i, ...spec.project(r), JSON.stringify(r)))
      }
      const insertLine = target.prepare('INSERT INTO trial_sale_lines VALUES (?, ?, ?, ?, ?, ?)')
      let saleLines = 0
      entries(state, 'sales').forEach((sale, i) => {
        if (!Array.isArray(sale.lines) || !sale.lines.every(object)) throw new Error('أسطر فاتورة البيع غير صالحة')
        sale.lines.forEach((line: Obj, j: number) => { insertLine.run(i, j, ...saleLine(line), JSON.stringify(line)); saleLines++ })
      })
      verifyBusinessTrial(source, target)
      const scalar = (sql: string) => (target.prepare(sql).get() as { n: number }).n
      return {
        branches: counts.branches, customers: counts.customers, projects: counts.projects, sales: counts.sales, saleLines,
        missingBranchLinks: scalar('SELECT (SELECT COUNT(*) FROM trial_customers c LEFT JOIN trial_branches b ON c.branch_id=b.id WHERE c.branch_id IS NOT NULL AND b.id IS NULL) + (SELECT COUNT(*) FROM trial_projects p LEFT JOIN trial_branches b ON p.branch_id=b.id WHERE p.branch_id IS NOT NULL AND b.id IS NULL) + (SELECT COUNT(*) FROM trial_sales s LEFT JOIN trial_branches b ON s.branch_id=b.id WHERE s.branch_id IS NOT NULL AND b.id IS NULL) n'),
        missingCustomerLinks: scalar('SELECT (SELECT COUNT(*) FROM trial_projects p LEFT JOIN trial_customers c ON p.client_id=c.id WHERE p.client_id IS NOT NULL AND c.id IS NULL) + (SELECT COUNT(*) FROM trial_sales s LEFT JOIN trial_customers c ON s.customer_id=c.id WHERE s.customer_id IS NOT NULL AND c.id IS NULL) n'),
        missingProjectLinks: scalar('SELECT COUNT(*) n FROM trial_sales s LEFT JOIN trial_projects p ON s.project_id=p.id WHERE s.project_id IS NOT NULL AND p.id IS NULL'),
      }
    })()
  })()
}
/** فحص محتوى السجلات والأعمدة وترتيبها وأسطرها، لا يفترض صحة المعالجة المالية. */
export function verifyBusinessTrial(source: Database.Database, target: Database.Database): void {
  const state = stateFrom(source)
  for (const spec of specs) {
    const expected = entries(state, spec.source)
    const actual = target.prepare(`SELECT position, ${spec.columns.join(',')}, payload_json FROM ${spec.table} ORDER BY position`).all() as Obj[]
    if (actual.length !== expected.length) throw new Error(`عدد سجلات ${spec.source} غير متطابق`)
    expected.forEach((r, i) => {
      const row = actual[i], columns = spec.project(r)
      if (row.position !== i || row.payload_json !== JSON.stringify(r) || spec.columns.some((col, j) => row[col] !== columns[j])) throw new Error(`سجل ${spec.source} غير متطابق`)
    })
  }
  const read = target.prepare('SELECT position, item_id, quantity, unit_price_minor, payload_json FROM trial_sale_lines WHERE sale_position=? ORDER BY position')
  let lineCount = 0
  entries(state, 'sales').forEach((sale, i) => {
    if (!Array.isArray(sale.lines) || !sale.lines.every(object)) throw new Error('أسطر بيع غير صالحة')
    const actual = read.all(i) as Obj[]
    if (sale.lines.length !== actual.length) throw new Error('عدد أسطر البيع غير متطابق')
    sale.lines.forEach((r: Obj, j: number) => {
      const row = actual[j], [id, qty, price] = saleLine(r)
      if (row.position !== j || row.item_id !== id || row.quantity !== qty || row.unit_price_minor !== price || row.payload_json !== JSON.stringify(r)) throw new Error('سطر البيع غير متطابق')
      lineCount++
    })
  })
  const total = target.prepare('SELECT COUNT(*) n FROM trial_sale_lines').get() as { n: number }
  if (total.n !== lineCount || (target.pragma('foreign_key_check') as unknown[]).length) throw new Error('أسطر بيع يتيمة')
}
