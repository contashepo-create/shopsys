/**
 * verify_branch_wipe.mjs — الطبقة ⑤ من منهجية الفحص: **سلاسل العمليات المترابطة**
 * 1.0.80 (2026-12-09) — تصفير بيانات فرع (طلب المالك): حذف كل سجل تشغيلي مختوم بفرع —
 * العملاء/الموردون/الموظفون الخاصون به، المستندات، حركات مخزونه، **والقيود** — مع الإبقاء على
 * سجل الفرع (الاسم/العنوان/المستودع/الخزينة) والمستخدمين والإعدادات وسجل التدقيق؛ الأرصدة
 * الافتتاحية للفرع تُحذف فيبدأ بصفر. الطرف المشترك مع فرع آخر يُحفظ، والقديم بلا ختم لا يُمس.
 * الحُرّاس: المالك وحده برقمه السري وسبب ومعاينة مطابقة؛ لا تصفير مع قيد تحويل بين فروع أو
 * قيود داخل سنة مقفلة. معرّفات ما حُذف لا تُعاد (idFloors). سجل التصفير يمنع الدمج/السحب من
 * إحياء ما حُذف. تشغيل: node --experimental-strip-types scripts/verify_branch_wipe.mjs
 */
import { readFileSync } from 'node:fs'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true }, companySetup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { hashPin } = await import('../src/core/audit.ts')
const { reapplyBranchWipes, withoutWipedBranchRows, wipedBranchIds } = await import('../src/core/branchWipe.ts')
const { mergeConcurrentSnapshots, newJournalEntries } = await import('../src/data/persistentStorage.ts')
const { listPreWipeBackups, readPreWipeBackup } = await import('../src/data/preWipeBackup.ts')
const { parseBackup } = await import('../src/core/backup.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = async (name, re, fn) => { try { await fn(); ok(name, false, 'لم يرمِ') } catch (e) { ok(name, re.test(e.message), e.message) } }

console.log('1️⃣ التجهيز: فرعان — المركز وفرع جدة — ببيانات مختومة وقديمة بلا ختم')
const branches = [
  { id: 1, nameAr: 'المركز', isMain: true, active: true, warehouseId: 11, treasuryCode: '1101', address: 'الرياض' },
  { id: 2, nameAr: 'فرع جدة', isMain: false, active: true, warehouseId: 22, treasuryCode: '2201', address: 'جدة', phone: '0500000000' },
]
const entry = (id, branchId, extra = {}) => ({ id, entryNumber: id, date: '2026-11-10', description: `قيد ${id}`, sourceType: 'manual', sourceId: null, branchId, lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], ...extra })
const party = (id, nameAr, branchId) => ({ ...EMPTY_EXTENDED, id, nameAr, phone: '', creditLimitMinor: 0, notes: '', branchId })
const sale = (id, customerId, branchId) => ({ id, saleNumber: `S-${id}`, invoiceNumber: `INV-${id}`, customerId, branchId, date: '2026-11-10', items: [], totals: { totalMinor: 100 }, paidMinor: 0, status: 'posted' })
useAppStore.setState({ fiscalYears: [] })
useDataStore.setState({
  ...S(), currentUserId: null, appUsers: [], loggedOut: false, activeBranchId: null, ownerPinHash: await hashPin('123456'),
  branches, warehouses: [{ id: 11, nameAr: 'مخزن المركز', branchId: 1, isMain: true }, { id: 22, nameAr: 'مخزن جدة', branchId: 2, isMain: false }], treasuries: [{ code: '1101', nameAr: 'خزينة المركز', branchId: 1 }, { code: '2201', nameAr: 'خزينة جدة', branchId: 2 }],
  customers: [party(5, 'عميل جدة', 2), party(6, 'عميل مشترك', 2), { ...EMPTY_EXTENDED, id: 7, nameAr: 'عميل قديم', phone: '', creditLimitMinor: 0, notes: '' }],
  suppliers: [party(3, 'مورد جدة', 2)], employees: [{ id: 9, nameAr: 'موظف جدة', branchId: 2 }],
  sales: [sale(1, 5, 2), sale(2, 6, 2), sale(3, 6, 1)],
  journal: [entry(1, 1), entry(2, 2), entry(3, 2), entry(4), entry(5, 2), entry(6, 1, { lines: [{ accountCode: '1104', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }] })], // 6 = ذمة سند المركز
  stockMoves: [{ id: 1, warehouseId: 22, itemId: 1, qty: 3, type: 'in' }],
  branchOpeningBalances: { 1: { openingBalances: { '1101': 900 }, openingItems: {}, declaredCapitalMinor: null }, 2: { openingBalances: { '1101': 500 }, openingItems: {}, declaredCapitalMinor: null } },
  idFloors: {}, branchWipeRecords: [], auditLog: [],
})
ok('التجهيز: 6 قيود (3 لجدة) و3 عملاء (2 لجدة) وسندان للفرع', S().journal.length === 6 && S().customers.length === 3)

console.log('\n2️⃣ المعاينة: ما يُمسح وما يُحفظ وما يمنع')
const preview = S().previewBranchWipe(2)
const count = (key) => preview.rows.find((row) => row.key === key)?.count ?? 0
ok('المعاينة: 3 قيود · عميل واحد (المشترك مستبعد) · مورد · موظف · سندا بيع · حركة مخزون', count('journal') === 3 && count('customers') === 1 && count('suppliers') === 1 && count('employees') === 1 && count('sales') === 2 && count('stockMoves') === 1)
ok('المعاينة: الطرف المشترك مع فرع آخر محفوظ، والأرصدة الافتتاحية مذكورة، ولا مانع', JSON.stringify(preview.keptSharedPartyIds) === JSON.stringify({ customers: [6], suppliers: [] }) && preview.openingBalancesPresent && preview.blockers.length === 0)
const mainPreview = S().previewBranchWipe(1)
ok('الفرع الرئيسي: القديم بلا ختم لا يُمسح حتى فيه (قيدان فقط مختومان)', mainPreview.rows.find((row) => row.key === 'customers') === undefined && mainPreview.rows.find((row) => row.key === 'journal')?.count === 2)
await throws('الحارس: قيد تحويل بين فروع يمنع التصفير', /تحويل بين فروع/, async () => {
  useDataStore.setState({ journal: [entry(1, 1), entry(2, 2, { interBranchTransferId: 77 })] })
  try { await S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: 99 }) } finally { useDataStore.setState({ journal: [entry(1, 1), entry(2, 2), entry(3, 2), entry(4), entry(5, 2), entry(6, 1)] }) }
})
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed', branchId: 2 }] })
useDataStore.setState({ journal: [entry(1, 1), entry(2, 2, { date: '2025-06-01' }), entry(3, 2), entry(4), entry(5, 2), entry(6, 1)] })
ok('الحارس: القيود داخل سنة مقفلة للفرع تمنع وتُسمّى', /السنة المالية المقفلة «2025»/.test(S().previewBranchWipe(2).blockers.join(' | ')))
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed', branchId: 1 }] })
ok('السنة المقفلة لفرع آخر لا تمنع تصفير هذا الفرع', S().previewBranchWipe(2).blockers.length === 0)
useDataStore.setState({ journal: [entry(1, 1), entry(2, 2), entry(3, 2), entry(4), entry(5, 2), entry(6, 1, { lines: [{ accountCode: '1104', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }] })] })

console.log('\n3️⃣ التنفيذ: حذف ذرّي بحماية المالك')
await throws('رقم المالك الخاطئ مرفوض ويُسجَّل في التدقيق', /غير صحيح/, async () => S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '000000', expectedTotalRows: preview.totalRows }))
ok('المحاولة الخاطئة لم تمسّ البيانات وسُجّلت', S().journal.length === 6 && S().auditLog.at(-1)?.title.includes('برقم مالك غير صحيح'))
await throws('المعاينة المتقادمة (عدد مختلف) مرفوضة', /تغيّرت بيانات الفرع/, async () => S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: preview.totalRows + 1 }))
await throws('السبب الفارغ مرفوض', /سبب التصفير/, async () => S().wipeBranchData(2, { reason: '  ', ownerPin: '123456', expectedTotalRows: preview.totalRows }))
const fresh = S().previewBranchWipe(2)
const record = await S().wipeBranchData(2, { reason: 'بيانات تجريبية قبل التشغيل', ownerPin: '123456', expectedTotalRows: fresh.totalRows })
ok('السجل: الفرع والاسم والسبب والوقت والمستخدم والأعداد', record.branchId === 2 && record.branchNameAr === 'فرع جدة' && record.reason === 'بيانات تجريبية قبل التشغيل' && record.totalRows === fresh.totalRows && typeof record.at === 'string' && typeof record.by === 'string')
const after = S()
ok('حُذفت قيود جدة (2،3،5) وبقيت قيود المركز والقيد القديم — بلا إعادة ترقيم، وأرقام المحذوف موثّقة', JSON.stringify(after.journal.map((e) => e.id)) === JSON.stringify([1, 4, 6]) && JSON.stringify(after.branchWipeRecords[0].deletedEntryNumbers) === JSON.stringify([2, 3, 5]))
ok('حُذف عميل جدة ومورده وموظفه وسنداه وحركة مخزونه، وبقي المشترك والقديم وسند المركز', JSON.stringify(after.customers.map((c) => c.id).sort()) === JSON.stringify([6, 7]) && after.suppliers.length === 0 && after.employees.length === 0 && JSON.stringify(after.sales.map((s) => s.id)) === JSON.stringify([3]) && after.stockMoves.length === 0)
ok('سجل الفرع باقٍ بكل بياناته (الاسم/العنوان/الهاتف/المستودع/الخزينة) والمستودعات والخزائن كما هي', JSON.stringify(after.branches.find((b) => b.id === 2)) === JSON.stringify(branches[1]) && after.warehouses.length === 2 && after.treasuries.length === 2)
ok('الأرصدة الافتتاحية: جدة حُذفت والمركز باقٍ', after.branchOpeningBalances?.[2] === undefined && after.branchOpeningBalances?.[1]?.openingBalances?.['1101'] === 900)
ok('أرضيات المعرّفات: القيد القادم ≥ 6 والمورد ≥ 4 والعميل ≥ 6 والسند ≥ 3', after.idFloors.journal === 6 && after.idFloors.suppliers === 4 && after.idFloors.customers === 6 && after.idFloors.sales === 3)
ok('سجل التدقيق: حدث التصفير بالاسم والسبب والعدد', /تصفير بيانات فرع «فرع جدة»/.test(after.auditLog.at(-1)?.title ?? '') && /بيانات تجريبية قبل التشغيل/.test(after.auditLog.at(-1)?.title ?? ''))
ok('سجل التصفير محفوظ مرة واحدة', after.branchWipeRecords.length === 1 && after.branchWipeRecords[0].id === record.id)
const backups = await listPreWipeBackups()
const preWipeRaw = backups.length === 1 ? await readPreWipeBackup(backups[0].id) : null
ok('نسخة احتياطية تلقائية قبل التنفيذ: واحدة، مرتبطة بالسجل، تحوي بيانات ما قبل الحذف', backups.length === 1 && backups[0].branchId === 2 && backups[0].totalRows === fresh.totalRows && record.preWipeBackupId === backups[0].id && !!preWipeRaw && JSON.stringify(parseBackup(preWipeRaw).data.store.journal.map((e) => e.id)) === JSON.stringify([1, 2, 3, 4, 5, 6]))
const stamped = (rows, keep = []) => rows.filter((row) => row && typeof row === 'object' && Number(row.branchId) === 2 && !keep.includes(row.id)).length
ok('فرع جدة بعد التصفير: لا قيد ولا عميل (غير المشترك) ولا سند ولا مورد ولا موظف مختوم به — كل تقاريره تبدأ من صفر', stamped(after.journal) === 0 && stamped(after.customers, record.keptSharedPartyIds?.customers ?? [6]) === 0 && stamped(after.suppliers) === 0 && stamped(after.employees) === 0 && stamped(after.sales) === 0 && stamped(after.saleReturns) === 0 && stamped(after.purchases) === 0 && stamped(after.stockMoves) === 0)
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل جديد بعد التصفير', phone: '', creditLimitMinor: 0, notes: '' })
const newParty = S().customers.find((c) => c.nameAr === 'عميل جديد بعد التصفير')
ok('البدء من جديد: عميل جديد يُقبل برصيد صفر وكشف فارغ', newParty.id >= 6 && S().getCustomerBalance(newParty.id) === 0 && S().getCustomerStatementRows(newParty.id).length === 0)

console.log('\n4️⃣ المزامنة والاستعادة: السجل يمنع الإحياء')
const wrap = (state) => JSON.stringify({ state })
const base = { journal: [entry(1, 1), entry(2, 2), entry(5, 2)], customers: [party(5, 'عميل جدة', 2)], branches, branchWipeRecords: [], idFloors: {} }
const local = { ...base, journal: after.journal, customers: after.customers, branchWipeRecords: after.branchWipeRecords, idFloors: after.idFloors }
const merged = JSON.parse(mergeConcurrentSnapshots(wrap(base), wrap(local), wrap(base))).state
ok('الدمج ثلاثي الأطراف: صفوف الفرع غير المتغيرة عند الطرف الآخر تُحذف والسجل والأرضيات يبقيان', JSON.stringify(merged.journal.map((e) => e.id)) === JSON.stringify([1, 4, 6]) && merged.branchWipeRecords.length === 1 && merged.idFloors.journal === 6)
let saveOk = true; try { newJournalEntries(wrap(local), wrap(base)) } catch { saveOk = false }
ok('حارس الحفظ يمرّ بعد التصفير (لا يعدّه إسقاط دفتر)', saveOk)
let saveBlocked = false; try { newJournalEntries(wrap({ ...base, journal: [entry(1, 1)] }), wrap(base)) } catch { saveBlocked = true }
ok('حارس الحفظ يبقى رافضًا إسقاط قيود بلا سجل تصفير', saveBlocked)
const stale = { journal: [entry(1, 1), entry(2, 2), entry(5, 2)], customers: [party(5, 'عميل جدة', 2)], branchWipeRecords: [], idFloors: { journal: 3 } }
const reapplied = reapplyBranchWipes(stale, after.branchWipeRecords)
ok('لقطة سحابة أقدم من التصفير: يُعاد عليها السجل فتُسقط صفوف الفرع وتبقى الأرضية الأعلى', JSON.stringify(reapplied.journal.map((e) => e.id)) === JSON.stringify([1]) && reapplied.customers.length === 0 && reapplied.branchWipeRecords.length === 1 && reapplied.idFloors.journal === 6)
ok('بدون سجلات: اللقطة لا تتغير', reapplyBranchWipes(stale, []) === stale)
ok('withoutWipedBranchRows: يسقط المختوم فقط', JSON.stringify(withoutWipedBranchRows(stale, wipedBranchIds(after.branchWipeRecords)).journal.map((e) => e.id)) === JSON.stringify([1]))
const rolledBack = reapplyBranchWipes({ ...stale, branchWipeRecords: after.branchWipeRecords }, after.branchWipeRecords.map((r) => ({ ...r, rolledBack: true })))
ok('التراجع: استعادة نسخة أقدم توسم السجل «مراجَعًا» فلا يحذف التزامن بيانات الفرع المستعادة وينتقل الوسم للسحابة', JSON.stringify(rolledBack.journal.map((e) => e.id)) === JSON.stringify([1, 2, 5]) && rolledBack.branchWipeRecords.length === 1 && rolledBack.branchWipeRecords[0].rolledBack === true)

console.log('\n5️⃣ الثوابت العشر على القيود الباقية')
const { errors } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود الباقية متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
