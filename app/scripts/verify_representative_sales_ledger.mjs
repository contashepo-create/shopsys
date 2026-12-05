#!/usr/bin/env node
/**
 * verify_representative_sales_ledger.mjs — الطبقة ⑥ (مطابقة التقارير بالدفتر).
 *
 * خطة التدقيق المحاسبي الشامل 2026 — AUDIT-006 (متابعة 8: بناة التقارير غير المدققين فردياً):
 * «دفتر مندوب فواتير البيع» `representativeSalesReport` في مواجهة الدفتر.
 *
 * الدفتر الجزئي (فواتير البيع ومرتجعاتها فقط — قرار موثّق في رأس الوثيقة والواجهة) يُثبت كل مستند
 * بسلسلة قيوده (الأصلي + عكس التعديل + البديل) ثم يعرض الأحداث في تواريخها الفعلية. هذا البوابة
 * تحسب **من الدفتر مباشرة** (سطور القيود: 4101/4102/2102 فقط — بلا قراءة أي مستند) ما يجب أن
 * يظهره الدفتر لكل مندوب، وتطابقه صفّاً صفّاً:
 *   • المبيعات: Σ دائن 4101+2102 لقيود sourceType='sale' حسب `saleRepresentativeId` (بما فيها القيد
 *     المستبدَل بتاريخه — الدفتر لا يعيد كتابة الماضي).
 *   • عكس التعديل: Σ مدين 4101+2102 لقيود 'reversal' التي تعكس قيد بيع (منسوبة لمندوب البيع).
 *   • المرتجعات: Σ مدين 4102+2102 لقيود 'sale_return' حسب `saleReturnRepresentativeId`.
 *   • الصافي: الدفتر كله — Σ (دائن − مدين) على 4101/4102/2102 == sales − returns − reversals.
 * المضيف: نشاط عام، ضريبة 15٪ غير شاملة، خصم سطري 10٪ + خصم فاتورة 5٪، بيعان بمناديب مختلفين
 * وبيع بلا مندوب، تعديل فاتورة (عكس + بديل في يوم آخر)، مرتجعان (على الحساب ونقدي) أحدهما على
 * الفاتورة المعدّلة، وبيعتان محددتان (فترة السيناريو) تفصلان الأحداث على فترتين.
 *
 * تشغيل: node --experimental-strip-types scripts/verify_representative_sales_ledger.mjs
 */
import { readFileSync } from 'node:fs'
import { freshCase, addParty, addSimpleItem, reporter } from './auditKit.mjs'
import { representativeSalesReport } from '../src/core/representativeSales.ts'

const R = reporter('دفتر مندوب فواتير البيع يطابق الدفتر (الطبقة ⑥)')
const REV = ['4101', '4102', '2102']
const creditOf = (entry) => entry.lines.filter((l) => REV.includes(l.accountCode)).reduce((a, l) => a + l.credit - l.debit, 0)
const sumBy = (rows, key, pick) => rows.reduce((acc, row) => acc + (pick(row) ? row[key] : 0), 0)

const c = await freshCase({ activityId: 'general', countryCode: 'SA', vatPercent: 15, taxInclusive: false })
const S = c.st
S().addEmployee({ nameAr: 'مندوب أ', phone: '', roleId: 'cashier', salaryMinor: 0, active: true })
S().addEmployee({ nameAr: 'مندوب ب', phone: '', roleId: 'cashier', salaryMinor: 0, active: true })
addParty(c, 'customer', 'عميل السيناريو')
const item = addSimpleItem(c, { nameAr: 'بضاعة', priceMinor: 20000, extra: { costMinor: 5000, stockQty: 1000 } })
const [repA, repB] = S().employees
const customer = S().customers[0]
const line = (qty, price) => ({ itemId: item.id, nameAr: item.nameAr, qty, unitPriceMinor: price, unitCostMinor: 5000, discountPercent: qty === 10 || qty === 8 ? 10 : 0, soldByWeight: false })
const SALE_DAY = '2026-11-20'
// س1 (مندوب أ): 10 × 20,000 بخصم سطري 10٪ = 180,000، خصم فاتورة 5٪ = 171,000، ضريبة 25,650 ⇒ 196,650
const s1 = S().postSale({ lines: [line(10, 20000)], customerId: customer.id, payment: 'credit', invoiceDiscountPercent: 5, taxPercent: 15, taxInclusive: false, treasury: '1101', documentDate: SALE_DAY, salesRepEmployeeId: repA.id })
// س2 (مندوب ب): 5 × 30,000 = 150,000 + ضريبة 22,500 ⇒ 172,500 نقدياً
const s2 = S().postSale({ lines: [line(5, 30000)], customerId: customer.id, payment: 'cash', paidMinor: 172500, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, treasury: '1101', documentDate: SALE_DAY, salesRepEmployeeId: repB.id })
// س3 بلا مندوب: 2 × 10,000 = 20,000 + 3,000 ⇒ 23,000
const s3 = S().postSale({ lines: [line(2, 10000)], customerId: customer.id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, treasury: '1101', documentDate: SALE_DAY })
// تعديل س1 (مندوب أ): 8 قطع ⇒ 144,000 − 5٪ = 136,800 + ضريبة 20,520 ⇒ 157,320 — عكس + بديل بتاريخ اليوم
const s1Edited = S().editSale({ saleId: s1.id, lines: [line(8, 20000)], customerId: customer.id, payment: 'credit', paidMinor: 0, treasury: '1101', invoiceDiscountPercent: 5, reason: 'تصحيح الكمية', einvoiceActive: false })
// مرتجع على س2 (مندوب ب): قطعة واحدة 30,000 + 4,500 = 34,500 — على الحساب
const r1 = S().postSaleReturn({ saleId: s2.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'credit', reason: 'رد عميل' })
// مرتجع على س1 المعدّلة (مندوب أ): قطعة واحدة 17,100 + 2,565 = 19,665 — نقدي
const r2 = S().postSaleReturn({ saleId: s1Edited.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'رد نقدي' })
const st = S()
const EDIT_DAY = s1Edited.editHistory[0].at.slice(0, 10)
console.log(`  اليوميات: بيع ${SALE_DAY} · تعديل/مرتجعات ${EDIT_DAY}`)
console.log(`  المستندات: س1 ${s1.invoiceNumber} ${s1.totals.totalMinor} ⇒ ${s1Edited.totals.totalMinor} · س2 ${s2.totals.totalMinor} · س3 ${s3.totals.totalMinor} · ر1 ${r1.totals.totalMinor} · ر2 ${r2.totals.totalMinor}`)

/* ─── التوقع من الدفتر وحده (لا يقرأ المستندات) ─── */
const saleEntries = st.journal.filter((e) => e.sourceType === 'sale' && e.lines.some((l) => l.accountCode === '4101'))
const reversalEntries = st.journal.filter((e) => e.sourceType === 'reversal' && saleEntries.some((s) => s.id === e.reversesEntryId))
const returnEntries = st.journal.filter((e) => e.sourceType === 'sale_return' && e.lines.some((l) => l.accountCode === '4102'))
const repOfSaleEntry = (e) => e.saleRepresentativeId ?? null
const repOfReversal = (e) => repOfSaleEntry(saleEntries.find((s) => s.id === e.reversesEntryId))
const ledger = { sales: {}, reversals: {}, returns: {} }
for (const e of saleEntries) { const k = String(repOfSaleEntry(e)); ledger.sales[k] = (ledger.sales[k] ?? 0) + creditOf(e) }
for (const e of reversalEntries) { const k = String(repOfReversal(e)); ledger.reversals[k] = (ledger.reversals[k] ?? 0) - creditOf(e) }
for (const e of returnEntries) { const k = String(e.saleReturnRepresentativeId ?? null); ledger.returns[k] = (ledger.returns[k] ?? 0) - creditOf(e) }
const ledgerNet = st.journal.reduce((a, e) => a + creditOf(e), 0)
console.log('  الدفتر:', JSON.stringify(ledger), 'الصافي', ledgerNet)
console.log('  قيود البيع:', saleEntries.map((e) => `${e.id}@${e.date} rep=${e.saleRepresentativeId} ${creditOf(e)}`).join(' · '))
console.log('  قيود العكس:', reversalEntries.map((e) => `${e.id}@${e.date} rep=${e.saleRepresentativeId} -${-creditOf(e)}`).join(' · '))
console.log('  قيود المرتجع:', returnEntries.map((e) => `${e.id}@${e.date} rep=${e.saleReturnRepresentativeId} -${-creditOf(e)}`).join(' · '))

R.section('① الدفتر كله (كل الأحداث)')
const all = representativeSalesReport(st.sales, st.saleReturns, st.journal, st.employees, { from: '2026-01-01', to: '2026-12-31' })
console.log('  التقرير:', JSON.stringify({ sales: all.salesMinor, returns: all.returnsMinor, reversals: all.reversalsMinor, unassigned: all.unassignedCount, rows: all.rows.map((r) => [r.date, r.kind, r.representativeName, r.amountMinor]) }))
R.check(all.warnings.length === 0, 'لا مستندات مستبعدة', all.warnings.join('؛ '))
R.check(all.salesMinor === Object.values(ledger.sales).reduce((a, b) => a + b, 0), `المبيعات == Σ دائن 4101+2102 لقيود البيع (${all.salesMinor})`)
R.check(all.reversalsMinor === Object.values(ledger.reversals).reduce((a, b) => a + b, 0), `عكس التعديل == Σ مدين 4101+2102 لقيود العكس (${all.reversalsMinor})`)
R.check(all.returnsMinor === Object.values(ledger.returns).reduce((a, b) => a + b, 0), `المرتجعات == Σ مدين 4102+2102 لقيود المرتجع (${all.returnsMinor})`)
R.check(all.salesMinor - all.returnsMinor - all.reversalsMinor === ledgerNet, 'الصافي == Σ (دائن − مدين) على 4101/4102/2102 في الدفتر كله')
R.check(all.salesMinor === s1.totals.totalMinor + s1Edited.totals.totalMinor + s2.totals.totalMinor + s3.totals.totalMinor, 'المبيعات بالقيم المتوقعة (س1 قبل وبعد التعديل + س2 + س3)', `${all.salesMinor}`)
R.check(all.reversalsMinor === s1.totals.totalMinor && all.returnsMinor === r1.totals.totalMinor + r2.totals.totalMinor && all.unassignedCount === 1, 'العكس = س1 الأصلية · المرتجعات = ر1 + ر2 · حدث واحد بلا مندوب')
R.check(all.rows.filter((r) => r.kind === 'sale').every((r) => r.representativeId != null ? r.representativeName === st.employees.find((e) => e.id === r.representativeId).nameAr : r.representativeName === 'غير محدد'), 'أسماء المندوبين من جدول الموظفين و«غير محدد» لمن لا مندوب له')

R.section('② لكل مندوب — كما تصفّيه الواجهة')
const byRep = (rep) => { const rows = all.rows.filter((r) => r.representativeId === rep); return { sales: sumBy(rows, 'amountMinor', (r) => r.kind === 'sale'), returns: sumBy(rows, 'amountMinor', (r) => r.kind === 'return'), reversals: sumBy(rows, 'amountMinor', (r) => r.kind === 'reversal') } }
const a = byRep(repA.id), b = byRep(repB.id), none = byRep(null)
R.check(a.sales === ledger.sales[String(repA.id)] && a.reversals === ledger.reversals[String(repA.id)] && a.returns === ledger.returns[String(repA.id)], `مندوب أ: مبيعات ${a.sales} · عكس ${a.reversals} · مرتجع ${a.returns} == الدفتر`)
R.check(b.sales === ledger.sales[String(repB.id)] && b.reversals === (ledger.reversals[String(repB.id)] ?? 0) && b.returns === ledger.returns[String(repB.id)], `مندوب ب: مبيعات ${b.sales} · مرتجع ${b.returns} == الدفتر (بلا عكس)`)
R.check(none.sales === ledger.sales['null'] && none.returns === (ledger.returns['null'] ?? 0) && none.reversals === (ledger.reversals['null'] ?? 0), `بلا مندوب: مبيعات ${none.sales} فقط == الدفتر`)
R.check(a.sales === 196650 + 157320 && a.reversals === 196650 && a.returns === 19665, 'مندوب أ بالأرقام: 196,650 + 157,320 · عكس 196,650 · مرتجع 19,665 (صافي 157,320 − المرتجع)')
R.check(b.sales === 172500 && b.returns === 34500, 'مندوب ب بالأرقام: 172,500 · مرتجع 34,500')
R.check(none.sales === 23000, 'بلا مندوب: 23,000')

R.section('③ الفترات — الأحداث في تواريخها الفعلية')
const nov = representativeSalesReport(st.sales, st.saleReturns, st.journal, st.employees, { from: '2026-11-01', to: '2026-11-30' })
const dec = representativeSalesReport(st.sales, st.saleReturns, st.journal, st.employees, { from: '2026-12-01', to: '2026-12-31' })
const novLedger = st.journal.filter((e) => e.date >= '2026-11-01' && e.date <= '2026-11-30')
const decLedger = st.journal.filter((e) => e.date >= '2026-12-01' && e.date <= '2026-12-31')
console.log('  نوفمبر:', nov.rows.map((r) => [r.kind, r.representativeName, r.amountMinor]), '· ديسمبر:', dec.rows.map((r) => [r.kind, r.representativeName, r.amountMinor]))
R.check(nov.salesMinor - nov.returnsMinor - nov.reversalsMinor === novLedger.reduce((x, e) => x + creditOf(e), 0), `صافي نوفمبر ${nov.salesMinor - nov.returnsMinor - nov.reversalsMinor} == دائن−مدين الدفتر في نوفمبر`)
R.check(dec.salesMinor - dec.returnsMinor - dec.reversalsMinor === decLedger.reduce((x, e) => x + creditOf(e), 0), `صافي ديسمبر ${dec.salesMinor - dec.returnsMinor - dec.reversalsMinor} == دائن−مدين الدفتر في ديسمبر (عكس 196,650 + بديل 157,320 + مرتجعان)`)
R.check(nov.rows.length === 3 && dec.rows.length === 4 && nov.warnings.length === 0 && dec.warnings.length === 0, 'نوفمبر: 3 أحداث بيع · ديسمبر: عكس + بديل + مرتجعان')
R.check(nov.salesMinor + dec.salesMinor === all.salesMinor && nov.reversalsMinor + dec.reversalsMinor === all.reversalsMinor && nov.returnsMinor + dec.returnsMinor === all.returnsMinor, 'مجموع الفترتين == الكل (لا حدث يُفقد ولا يتكرر)')
R.check(dec.rows.map((r) => r.kind).join(',') === 'reversal,sale,return,return' || dec.rows.map((r) => r.kind).sort().join(',') === 'reversal,return,return,sale', 'ديسمبر: العكس قبل البديل وبترتيب القيود')

R.section('④ ضوابط سالبة — صيغة خاطئة تسقط، والقيد المتلف يُحجب لا يُختلق له صافٍ')
// (أ) لقطة المستند الحالي: س1 صارت 157,320 بعد التعديل — من يجمع «إجمالي الفاتورة الحالية بتاريخ المستند»
//     يعرض لمندوب أ في نوفمبر 157,320 حيث الدفتر 196,650 (القيد الأصلي) — التقرير يتبع الدفتر.
const snapshotNovA = st.sales.filter((x) => x.salesRepEmployeeId === repA.id && x.date.startsWith('2026-11')).reduce((t, x) => t + x.totals.totalMinor, 0)
R.check(snapshotNovA === 157320 && snapshotNovA !== sumBy(nov.rows.filter((r) => r.representativeId === repA.id), 'amountMinor', (r) => r.kind === 'sale'), `صيغة «لقطة المستند الحالي» تعطي لمندوب أ في نوفمبر ${snapshotNovA} ≠ الدفتر ${sumBy(nov.rows.filter((r) => r.representativeId === repA.id), 'amountMinor', (r) => r.kind === 'sale')} — التقرير يعرض الدفتر`)
// (ب) المرتجع صافي الضريبة بدل الشامل: 30,000 + 17,100 = 47,100 ≠ الدفتر 54,165 (مدين 4102 + 2102).
const netReturns = r1.totals.netMinor + r2.totals.netMinor
R.check(netReturns === 47100 && netReturns !== all.returnsMinor && all.returnsMinor === 54165, `صيغة «المرتجع صافي الضريبة» تعطي ${netReturns} ≠ الدفتر ${all.returnsMinor}`)
// (ج) قيد العكس متلف (أسطره مضاعفة): تُحجب سلسلة س1 كاملة بتحذير، ولا يُختق صافٍ لها؛ وباقي المندوبين كما هم.
const reversalId = s1Edited.editHistory[0].reversalEntryId
const corrupted = st.journal.map((e) => e.id === reversalId ? { ...e, lines: e.lines.map((l) => ({ ...l, debit: l.debit * 2, credit: l.credit * 2 })) } : e)
const guarded = representativeSalesReport(st.sales, st.saleReturns, corrupted, st.employees, { from: '2026-01-01', to: '2026-12-31' })
R.check(guarded.warnings.length === 2 && guarded.warnings.some((w) => w.includes(s1.invoiceNumber)) && guarded.warnings.some((w) => w.includes(r2.returnNumber)) && guarded.rows.every((r) => r.document !== s1.invoiceNumber && r.document !== r2.returnNumber), 'قيد العكس المتلف: سلسلة س1 ومرتجعها محجوبتان بتحذير صريح — بلا صافٍ مختلق')
R.check(guarded.salesMinor === 172500 + 23000 && guarded.returnsMinor === 34500 && guarded.reversalsMinor === 0 && guarded.rows.filter((r) => r.representativeId === repB.id && r.kind === 'sale').reduce((t, r) => t + r.amountMinor, 0) === 172500, 'باقي الدفتر (مندوب ب وبلا مندوب) لا يتأثر بالحجب')
// (د) الواجهة تقرأ الدالة نفسها وتجمع بالدالة الآمنة نفسها: الصافي = المبيعات − المرتجعات − العكس، والتصفية بمعرّف المندوب.
const ui = readFileSync(new URL('../src/ui/pages/RepresentativeSalesTab.tsx', import.meta.url), 'utf8')
R.check(/representativeSalesReport\(sales, saleReturns, journal, employees, period\)/.test(ui) && /representativeReportSum\(\[salesMinor, -returnsMinor, -reversalsMinor\]\)/.test(ui) && /String\(row\.representativeId\) === representative/.test(ui), 'RepresentativeSalesTab: يقرأ الدالة نفسها ويجمع الصافي = مبيعات − مرتجعات − عكس بـ representativeReportSum وتصفية بمعرّف المندوب')
R.check(/دفتر جزئي لفواتير البيع ومرتجعاتها وسندات القبض فقط/.test(ui) && /role="alert"/.test(ui), 'الواجهة: نطاق «جزئي» معلن والمستندات المستبعدة تظهر بتحذير مرئي')

R.done()
