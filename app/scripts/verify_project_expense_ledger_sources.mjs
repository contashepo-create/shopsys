#!/usr/bin/env node
/**
 * verify_project_expense_ledger_sources.mjs — الطبقة ⑥ (مطابقة التقارير بالدفتر).
 *
 * خطة التدقيق المحاسبي الشامل 2026 — AUDIT-006 (متابعة 7: بناة التقارير غير المدققين فردياً):
 * كشف مصروفات المشروع التفصيلي `buildProjectExpenseLedger` في مواجهة الدفتر **لكل مصدر من مصادره**.
 * الفجوة المؤكدة بالتجربة قبل العلاج (على مضيف «المقاولات»): الكشف يعرض أعمدة «الصافي (5110) / الضريبة (2102) /
 * الإجمالي / مدفوع المستند / آجل المستند / مصدر السداد» من **لقطة المستند**، والمستند يحمل لقطة سداده في
 * المصدر اليدوي فقط؛ أما فاتورة الشراء المربوطة بالمشروع وإذن الصرف وشهادة الباطن والأجور اليومية فتحمل
 * المبلغ ورقم القيد فقط — فخالف الكشف الدفتر في أربعة مواضع:
 *   • فاتورة شراء مربوطة (100 × 20,000 + ضريبة 14٪، مدفوع 1,000,000): الكشف «بدون ضريبة · آجل بالكامل 2,000,000»
 *     حيث الدفتر 2102 مدين 280,000، وخزينة دائنة 1,000,000، و2101 دائن 1,280,000 (ومصروف «نولون» على الجهة
 *     دائن 2117 بافتتاحه).
 *   • إذن صرف مواد (50 شيكارة = 1,000,000): الكشف «دُفع 1,000,000 — مصدر نقدي» حيث الدفتر دائن 1103 المخزون بلا نقدية.
 *   • شهادة مقاول باطن (5,000,000، محتجز 5٪، استقطاع 1٪): الكشف «آجل 5,000,000» حيث الدفتر 2101 دائن 4,700,000
 *     و2108/2112 دائنتان 300,000 اقتُطعتا من مستحق المقاول.
 *   • عمود «المورد/الجهة» «—» لفاتورة الشراء المربوطة وشهادة الباطن لأن المستند لا يحمل supplierId (الطرف في
 *     فاتورته/عقده) مع أن له ذمة في الدفتر.
 * العلاج: الكشف يقرأ الطرف الدائن لقيد المستند من الدفتر ويصنّفه (خزينة/عهدة = مدفوع · 2101 وكل التزام 2xxx = آجل ·
 * 1103 = من المخزون · 2108/2112 = محتجز/مستقطع)، والضريبة من 2102، وعكس التكلفة (5110 دائن) بالسالب، والقيد
 * المشترك بين عدة مستندات (تسوية أجور عامل على أكثر من مشروع + تشغيل عام) نصيبُ المستند لقطته؛ والمستندات نفسها
 * لا تتغير (إضافة dueMinor/supplierId إليها كانت ستضاعفها في كشف المورد — openPartyDocuments يُدرج تكاليف
 * المشروع ذات dueMinor كمستندات مفتوحة). أعمدة السداد **عند الترحيل** (من القيد) لا الذمة الحالية — الذمة
 * الحالية في كشف المورد وبطاقة العقد.
 * وكشف مقاول باطن **بلا ربط بمورد** (الافتراضي في الواجهة «بلا ربط»): مستحقاته في 2101 ولا كشف مورد لها —
 * دفترها المساعد بطاقة العقد (شهادات صافية − دفعات). ث7 في auditKit صارت تضيفها إلى جانب كشوف الموردين.
 *
 * تشغيل: node --experimental-strip-types scripts/verify_project_expense_ledger_sources.mjs
 */
import { readFileSync } from 'node:fs'
import { freshCase, assertInvariants, addParty, reporter } from './auditKit.mjs'
import { buildProjectExpenseLedger, projectCostCreditorLabel } from '../src/core/projectExpenseLedger.ts'

const R = reporter('كشف مصروفات المشروع يطابق الدفتر لكل مصدر (الطبقة ⑥)')
const netOf = (lines, code) => lines.filter((l) => l.accountCode === code).reduce((a, l) => a + l.debit - l.credit, 0)
const totalCredits = (lines) => lines.reduce((a, l) => a + l.credit, 0)
/**
 * أعمدة الدفتر المتوقعة لقيد مستند — مستقلة عن الكشف (حساب مباشر من السطور).
 * القيد المشترك (5110 فيه ≠ مبلغ المستند): نصيب المستند لقطته — مدفوع نقداً بالكامل كما يُسوّى العامل.
 */
const expected = (cost, entry, payCodes) => {
  const share = netOf(entry.lines, '5110')
  if (share !== cost.amountMinor) {
    const paid = cost.payment === 'cash' ? cost.amountMinor : 0
    return { shared: true, net: cost.amountMinor, vat: 0, gross: cost.amountMinor, paid, due: cost.amountMinor - paid, withheld: 0, stock: 0, other: 0 }
  }
  const pay = new Set([...payCodes, '1108'])
  const credits = entry.lines.filter((l) => l.credit > 0)
  const debits = entry.lines.filter((l) => l.debit > 0)
  const reversal = netOf(entry.lines, '5110') < 0
  const side = reversal ? debits : credits
  const sign = reversal ? -1 : 1
  const pick = (pred) => sign * side.filter(pred).reduce((a, l) => a + (reversal ? l.debit : l.credit), 0)
  return {
    shared: false,
    net: cost.amountMinor, vat: netOf(entry.lines, '2102'), gross: cost.amountMinor + netOf(entry.lines, '2102'),
    paid: pick((l) => pay.has(l.accountCode)),
    due: pick((l) => l.accountCode.startsWith('2') && l.accountCode !== '2102' && l.accountCode !== '2108' && l.accountCode !== '2112'),
    withheld: pick((l) => l.accountCode === '2108' || l.accountCode === '2112'),
    stock: pick((l) => l.accountCode === '1103'),
    other: pick((l) => !pay.has(l.accountCode) && !l.accountCode.startsWith('2') && l.accountCode !== '1103'),
  }
}
/** دوال الأسماء كما تمررها بطاقة الكشف في الواجهة (ProjectExpenseLedgerCard) — بلا أي معرفة بالكشف */
const uiLookups = (st) => ({
  supplierName: (id) => (id == null ? '—' : st().suppliers.find((x) => x.id === id)?.nameAr ?? `#${id}`),
  treasuryName: (code) => (code ? st().treasuries.find((x) => x.code === code)?.nameAr ?? code : ''),
  custodyLabel: (fileId) => { const f = st().custodyFiles.find((x) => x.id === fileId); return f ? `عهدة ${f.fileNumber}` : 'عهدة موظف' },
  boqLabel: () => '',
  journalEntryNumber: (entryId) => st().journal.find((e) => e.id === entryId)?.entryNumber ?? entryId,
  journalEntry: (entryId) => st().journal.find((e) => e.id === entryId),
  payAccounts: st().treasuries.map((t) => t.code),
  creditorLabel: (entryId) => projectCostCreditorLabel(st().journal.find((e) => e.id === entryId), {
    purchases: st().purchases, subContracts: st().subContracts, subCertificates: st().subCertificates,
    supplierName: (id) => (id == null ? '—' : st().suppliers.find((x) => x.id === id)?.nameAr ?? `#${id}`),
  }),
})

const c = await freshCase({ activityId: 'contracting' })
const st = c.st
const client = addParty(c, 'customer', 'عميل التدقيق')
const supplier = addParty(c, 'supplier', 'مورد التدقيق')
const supplier2 = addParty(c, 'supplier', 'مؤسسة السباكة')
const prj = st().addProject({ nameAr: 'مشروع التدقيق', clientName: client.nameAr, clientId: client.id, contractValueMinor: 100_000_000, retentionPercent: 10, startDate: '2026-01-01', notes: '' })
const prj2 = st().addProject({ nameAr: 'مشروع ثانٍ', clientName: client.nameAr, clientId: client.id, contractValueMinor: 50_000_000, retentionPercent: 10, startDate: '2026-01-01', notes: '' })
st().addProjectExpenseCategory('إيجار ونش', 'equipment')
const lastCost = () => st().projectCosts.at(-1)

// ═══ ① المصادر الستة في مشروع واحد ═══
R.section('🏗 ① المصدر اليدوي (بند + ضريبة / سطر مستندي نقدي) — المطابقة كانت قائمة وتبقى')
const manual = st().addProjectCost({
  projectId: prj.id, payment: 'mixed', supplierId: supplier.id, invoiceRef: 'INV-1', confirmRecoverableVat: true, date: '2026-02-01',
  lines: [{ description: 'ونش', kind: 'equipment', qty: 1, unitPriceMinor: 5_000_000, vatPercent: 14, taxMode: 'exclusive' }], paidMinor: 3_000_000, treasury: '1101',
})
assertInvariants('مقاولات: بعد المصروف اليدوي المختلط', c); R.ok('الثوابت العشرة: بعد المصروف اليدوي المختلط')
const legacy = st().addProjectCost({ projectId: prj.id, payment: 'cash', kind: 'labor', amountMinor: 750_000, description: 'أجور نقداً' })
assertInvariants('مقاولات: بعد المصروف النقدي القديم', c); R.ok('الثوابت العشرة: بعد المصروف النقدي القديم')

R.section('🧾 ① فاتورة شراء مربوطة بالمشروع: 100 × 20,000 + ضريبة 14٪ + نولون 300,000 على الجهة (2117)، مدفوع 1,000,000')
st().addItem({ nameAr: 'أسمنت', categoryId: null, unit: 'شيكارة', priceMinor: 0, barcode: '', sku: '', isActive: true, trackExpiry: false, trackSerial: false, soldByWeight: false, isService: false, minSalePriceMinor: 0, costMinor: 0, stockQty: 0 })
const cement = st().items[0]
st().postPurchase({
  supplierId: supplier.id, supplierInvoiceNumber: 'PI-1', date: '2026-02-03', treasury: '1101', notes: '', paidMinor: 1_000_000, projectId: prj.id,
  lines: [{ itemId: cement.id, qty: 100, unitPriceMinor: 20_000, vatPercent: 14 }],
  expenses: [{ nameAr: 'نولون', amountMinor: 300_000, method: 'value', paidBy: 'payable', costTreatment: 'inventory', taxTreatment: 'exempt', taxPercent: 0, beneficiaryName: 'شركة النقل', payableAccountCode: '2117' }],
})
const purchaseCost = lastCost()
assertInvariants('مقاولات: بعد فاتورة الشراء المربوطة', c); R.ok('الثوابت العشرة: بعد فاتورة الشراء المربوطة')
R.check(purchaseCost.source === 'purchase' && purchaseCost.amountMinor === 2_300_000 && purchaseCost.vatMinor == null && purchaseCost.paidMinor == null, 'المستند يحمل المبلغ (بضاعة + نولون) والقيد فقط (بلا ضريبة/مدفوع) — الكشف يأخذها من الدفتر')

R.section('↩️ ① عكس النولون: إشعار دائن من شركة النقل — 2117 مدين / 5110 دائن (مستند سالب)')
st().reversePurchaseExpense({ purchaseId: st().purchases[0].id, expenseIndex: 0, mode: 'cancel_payable', evidenceReference: 'إشعار دائن 100', reason: 'أُلغيت الخدمة', confirmed: true })
const reversalCost = lastCost()
assertInvariants('مقاولات: بعد عكس مصروف الشراء', c); R.ok('الثوابت العشرة: بعد عكس مصروف الشراء')
R.check(reversalCost.amountMinor === -300_000 && reversalCost.source === 'purchase', `مستند العكس: ${reversalCost.amountMinor} (5110 دائن)`)

R.section('📦 ① إذن صرف مواد: 50 شيكارة من المخزون (1,000,000) — دائن 1103 بلا نقدية')
st().postPurchase({ supplierId: supplier.id, supplierInvoiceNumber: 'PI-2', date: '2026-02-04', treasury: '1101', notes: '', expenses: [], paidMinor: 1_000_000, lines: [{ itemId: cement.id, qty: 200, unitPriceMinor: 20_000, vatPercent: 14 }] })
st().addEmployee({ nameAr: 'أمين المخزن', phone: '', jobTitle: 'أمين مخزن', hireDate: '2026-01-01', baseSalaryMinor: 500_000, allowancesMinor: 0, active: true, notes: '' })
st().addEmployee({ nameAr: 'مهندس الموقع', phone: '', jobTitle: 'مهندس', hireDate: '2026-01-01', baseSalaryMinor: 900_000, allowancesMinor: 0, active: true, notes: '' })
const [keeper, engineer] = st().employees
st().issueMaterials({ projectId: prj.id, issuedByEmployeeId: keeper.id, receivedByEmployeeId: engineer.id, lines: [{ itemId: cement.id, qty: 50 }], notes: 'صبة الأساسات' })
const issueCost = lastCost()
assertInvariants('مقاولات: بعد إذن الصرف', c); R.ok('الثوابت العشرة: بعد إذن الصرف')

R.section('🧑‍🔧 ① شهادة مقاول باطن بلا ربط بمورد: 5,000,000، محتجز 5٪، استقطاع 1٪ — ثم مدفوع جزئياً')
const sc = st().addSubContract({ projectId: prj.id, contractorName: 'مقاول المحارة', scopeAr: 'محارة', contractValueMinor: 8_000_000, retentionPercent: 5, taxWithholdPercent: 1, startDate: '2026-02-05' })
st().addSubCertificate({ contractId: sc.id, amountMinor: 5_000_000, description: 'شهادة 1' })
const certCost = lastCost()
assertInvariants('مقاولات: بعد شهادة الباطن بلا ربط (ث7 يضمّ بطاقة العقد)', c); R.ok('الثوابت العشرة: بعد شهادة الباطن بلا ربط (ث7 يضمّ بطاقة العقد)')
st().paySubContractor({ contractId: sc.id, amountMinor: 2_000_000, treasury: '1101' })
assertInvariants('مقاولات: بعد دفعة الباطن', c); R.ok('الثوابت العشرة: بعد دفعة الباطن')

R.section('🔗 ① شهادة مقاول باطن مربوط بمورد: 2,000,000، محتجز 5٪ — في كشف المورد')
const sc2 = st().addSubContract({ projectId: prj.id, contractorName: supplier2.nameAr, scopeAr: 'سباكة', contractValueMinor: 4_000_000, retentionPercent: 5, startDate: '2026-02-06', supplierId: supplier2.id })
st().addSubCertificate({ contractId: sc2.id, amountMinor: 2_000_000, description: 'شهادة 1' })
const cert2Cost = lastCost()
assertInvariants('مقاولات: بعد شهادة الباطن المربوطة', c); R.ok('الثوابت العشرة: بعد شهادة الباطن المربوطة')

R.section('🧱 ① أجور يومية بعامل واحد على مشروعين + تشغيل عام: 6 أيام هنا (210,000) · يومان هناك (70,000) · 4 أيام تشغيل (140,000) — قيد تسوية واحد')
const worker = st().addDailyWorker({ nameAr: 'عم حسن', phone: '', dailyWageMinor: 35_000 })
st().addDailyWorkRecord({ workerId: worker.id, projectId: prj.id, date: '2026-02-07', days: 6 })
st().addDailyWorkRecord({ workerId: worker.id, projectId: prj2.id, date: '2026-02-07', days: 2 })
st().addDailyWorkRecord({ workerId: worker.id, projectId: null, date: '2026-02-07', days: 4 })
st().settleDailyWorker(worker.id, '1101')
const dailyCost = st().projectCosts.filter((x) => x.projectId === prj.id && x.source === 'daily_work').at(-1)
const dailyEntry = st().journal.find((e) => e.id === dailyCost.journalEntryId)
assertInvariants('مقاولات: بعد تسوية الأجور اليومية', c); R.ok('الثوابت العشرة: بعد تسوية الأجور اليومية')
R.check(netOf(dailyEntry.lines, '5110') === 280_000 && netOf(dailyEntry.lines, '5108') === 140_000 && totalCredits(dailyEntry.lines) === 420_000, `قيد التسوية: 5110 ${netOf(dailyEntry.lines, '5110')} (مشروعان) + 5108 ${netOf(dailyEntry.lines, '5108')} = خزينة ${totalCredits(dailyEntry.lines)} — مشترك بين مستندين`)

R.section('👕 ① مصروف مدفوع من عهدة موظف: 1,150,000 (ضريبة 150,000) بالكامل من العهدة')
const custodyFile = st().openCustodyFile({ employeeId: engineer.id, projectId: prj.id, reason: 'نثريات', notes: '' })
st().fundCustodyFile({ fileId: custodyFile.id, amountMinor: 2_000_000, treasury: '1101', description: '' })
const custodyCost = st().addProjectCost({ projectId: prj.id, payment: 'cash', supplierId: supplier.id, invoiceRef: 'INV-C', confirmRecoverableVat: true, kind: 'materials', amountMinor: 1_000_000, inputVatMinor: 150_000, custodyFileId: custodyFile.id, description: 'نثريات من العهدة' })
assertInvariants('مقاولات: بعد المصروف من العهدة', c); R.ok('الثوابت العشرة: بعد المصروف من العهدة')

// ═══ المطابقة بالقرش لكل مستند على حدة ═══
R.section('⚖️ الكشف ↔ الدفتر: كل مستند بأعمدته الستة')
const costs = st().projectCosts.filter((x) => x.projectId === prj.id)
const payCodes = st().treasuries.map((t) => t.code)
const ledger = buildProjectExpenseLedger(costs, uiLookups(st))
R.check(costs.length === 9, `تسعة مستندات من ستة مصادر (${costs.map((x) => x.source ?? 'manual').join('، ')})`)
const mismatches = []
const exp = { net: 0, vat: 0, gross: 0, paid: 0, due: 0, withheld: 0, stock: 0 }
const byId = new Map(ledger.rows.map((r) => [r.costId, r]))
for (const cost of costs) {
  const entry = st().journal.find((e) => e.id === cost.journalEntryId)
  const x = expected(cost, entry, payCodes)
  const row = byId.get(cost.id)
  for (const k of Object.keys(exp)) exp[k] += x[k]
  if (row.netMinor !== x.net || row.vatMinor !== x.vat || row.grossMinor !== x.gross || row.docPaidMinor !== x.paid || row.docDueMinor !== x.due || row.docWithheldMinor !== x.withheld || row.docStockMinor !== x.stock) {
    mismatches.push(`#${cost.id} ${cost.source ?? 'manual'}: net ${row.netMinor}/${x.net} vat ${row.vatMinor}/${x.vat} gross ${row.grossMinor}/${x.gross} paid ${row.docPaidMinor}/${x.paid} due ${row.docDueMinor}/${x.due} withheld ${row.docWithheldMinor}/${x.withheld} stock ${row.docStockMinor}/${x.stock}`)
  }
  if (!R.check(row.docPaidMinor + row.docDueMinor + row.docWithheldMinor + row.docStockMinor === row.grossMinor, `#${cost.id} ${cost.source ?? 'manual'}${x.shared ? ' (قيد مشترك)' : ''}: مدفوع ${row.docPaidMinor} + آجل ${row.docDueMinor} + محتجز ${row.docWithheldMinor} + مخزون ${row.docStockMinor} = الإجمالي ${row.grossMinor}`)) mismatches.push(`#${cost.id} identity`)
  if (x.other !== 0) mismatches.push(`#${cost.id} دائن خارج التصنيف ${x.other}`)
}
R.check(mismatches.length === 0, 'كل مستند: الصافي = 5110 · الضريبة = 2102 · الإجمالي = مبلغه + ضريبته · المدفوع = خزينة+عهدة · الآجل = 2101 وكل التزام 2xxx · المحتجز = 2108/2112 · المخزون = 1103 · عكس التكلفة بالسالب', mismatches.join(' | '))

// قيم صريحة للمصادر التي خالفت
const row = (cost) => ledger.rows.find((r) => r.costId === cost.id)
const purchaseRow = row(purchaseCost)
R.check(purchaseRow.vatMinor === 280_000 && purchaseRow.grossMinor === 2_580_000 && purchaseRow.docPaidMinor === 1_000_000 && purchaseRow.docDueMinor === 1_580_000, `فاتورة الشراء المربوطة: ضريبة ${purchaseRow.vatMinor} · إجمالي ${purchaseRow.grossMinor} · مدفوع ${purchaseRow.docPaidMinor} · آجل ${purchaseRow.docDueMinor} (2101 1,280,000 + نولون 2117 300,000) = الدفتر`)
R.check(purchaseRow.taxLabel === 'ضريبة مدخلات' && /الخزينة الرئيسية/.test(purchaseRow.paymentSourceLabel) && /آجل/.test(purchaseRow.paymentSourceLabel) && purchaseRow.supplierName === supplier.nameAr, `فاتورة الشراء: «${purchaseRow.taxLabel}» · «${purchaseRow.paymentSourceLabel}» · المورد «${purchaseRow.supplierName}» من مصدر القيد`)
const reversalRow = row(reversalCost)
R.check(reversalRow.netMinor === -300_000 && reversalRow.docDueMinor === -300_000 && reversalRow.docPaidMinor === 0 && /عكس تكلفة/.test(reversalRow.paymentSourceLabel), `عكس النولون: صافي ${reversalRow.netMinor} · آجل ${reversalRow.docDueMinor} (يخفض مستحق الجهة) · «${reversalRow.paymentSourceLabel}»`)
const issueRow = row(issueCost)
R.check(issueRow.docStockMinor === 1_000_000 && issueRow.docPaidMinor === 0 && issueRow.docDueMinor === 0 && /من المخزون/.test(issueRow.paymentSourceLabel), `إذن الصرف: من المخزون ${issueRow.docStockMinor} · دُفع ${issueRow.docPaidMinor} · «${issueRow.paymentSourceLabel}»`)
const certRow = row(certCost)
R.check(certRow.docDueMinor === 4_700_000 && certRow.docWithheldMinor === 300_000 && certRow.docPaidMinor === 0 && certRow.supplierName === 'مقاول المحارة', `شهادة الباطن بلا ربط: آجل ${certRow.docDueMinor} + محتجز/مستقطع ${certRow.docWithheldMinor} = 5,000,000 · الجهة «${certRow.supplierName}» من مصدر القيد (الدفع اللاحق لا يغيّر لقطة المستند)`)
const cert2Row = row(cert2Cost)
R.check(cert2Row.docDueMinor === 1_900_000 && cert2Row.docWithheldMinor === 100_000 && cert2Row.supplierName === supplier2.nameAr, `شهادة الباطن المربوطة: آجل ${cert2Row.docDueMinor} · محتجز ${cert2Row.docWithheldMinor} · المورد «${cert2Row.supplierName}»`)
const dailyRow = row(dailyCost)
R.check(dailyRow.docPaidMinor === 210_000 && dailyRow.docDueMinor === 0 && dailyRow.paymentSourceLabel === 'الخزينة الرئيسية', `الأجور اليومية (قيد مشترك 420,000): دُفع ${dailyRow.docPaidMinor} = نصيب المستند فقط · «${dailyRow.paymentSourceLabel}»`)
const custodyRow = row(custodyCost)
R.check(custodyRow.docPaidMinor === 1_150_000 && /عهدة/.test(custodyRow.paymentSourceLabel) && custodyRow.vatMinor === 150_000, `من العهدة: دُفع ${custodyRow.docPaidMinor} (1108) · «${custodyRow.paymentSourceLabel}» · ضريبة ${custodyRow.vatMinor}`)
const manualRow = row(manual)
R.check(manualRow.docPaidMinor === 3_000_000 && manualRow.docDueMinor === 2_700_000 && manualRow.vatMinor === 700_000, `اليدوي المختلط (بند + ضريبة): دُفع ${manualRow.docPaidMinor} · آجل ${manualRow.docDueMinor} · ضريبة ${manualRow.vatMinor} — كما كانت`)

// الإجماليات = Σ أنصبة المستندات من الدفتر
const t = ledger.totals
R.check(t.netMinor === exp.net && t.netMinor === 16_960_000, `الصافي الإجمالي ${t.netMinor} = Σ مدين 5110 (نصيب كل مستند من قيده)`)
R.check(t.vatMinor === exp.vat && t.vatMinor === 1_130_000, `الضريبة الإجمالية ${t.vatMinor} = Σ 2102 لقيود المستندات`)
R.check(t.grossMinor === exp.gross && t.paidMinor === exp.paid && t.dueMinor === exp.due && t.withheldMinor === exp.withheld && t.stockMinor === exp.stock, `الإجمالي ${t.grossMinor} = مدفوع ${t.paidMinor} + آجل ${t.dueMinor} + محتجز ${t.withheldMinor} + مخزون ${t.stockMinor} — كلٌّ = Σ من الدفتر`)
R.check(t.withheldMinor === 400_000 && t.stockMinor === 1_000_000 && t.dueMinor === 2_700_000 + 1_580_000 - 300_000 + 4_700_000 + 1_900_000, `إجمالي المحتجز/المستقطع ${t.withheldMinor} · الصرف من المخزون ${t.stockMinor} · الآجل ${t.dueMinor}`)

// ═══ ضوابط سالبة: لقطة المستند القديمة كانت تخالف الدفتر ═══
R.section('🚫 ضوابط سالبة: صيغة لقطة المستند القديمة')
R.check(0 !== purchaseRow.vatMinor && 2_000_000 !== purchaseRow.docDueMinor && 0 !== purchaseRow.docPaidMinor, 'فاتورة الشراء بالصيغة القديمة: بدون ضريبة · آجل بالكامل 2,000,000 — تحقق 280,000 ضريبة و1,000,000 مدفوع و580,000 آجل')
R.check(1_000_000 !== issueRow.docPaidMinor && 'مصدر نقدي' !== issueRow.paymentSourceLabel, 'إذن الصرف بالصيغة القديمة: دُفع 1,000,000 «مصدر نقدي» — والدفتر دائن 1103 بلا نقدية')
R.check(5_000_000 !== certRow.docDueMinor && 5_000_000 - certRow.docDueMinor === 300_000, 'شهادة الباطن بالصيغة القديمة: آجل 5,000,000 — تحقق 300,000 محتجز/مستقطع')
// بلا قيد (مستدعٍ قديم بلا journalEntry) تبقى لقطة المستند — توافق خلفي
const snapshot = buildProjectExpenseLedger(costs, { ...uiLookups(st), journalEntry: undefined })
const snapPurchase = snapshot.rows.find((r) => r.costId === purchaseCost.id)
R.check(snapPurchase.vatMinor === 0 && snapPurchase.docDueMinor === 2_300_000 && snapPurchase.supplierName === supplier.nameAr, 'مستدعٍ بلا قيد (قديم): لقطة المستند كما كانت (الجهة من مصدر القيد تبقى) — التوافق الخلفي محفوظ')

// ═══ ث7: مقاول الباطن بلا ربط ═══
R.section('🧾 ث7: 2101 = Σ كشوف الموردين + Σ بطاقات مقاولي الباطن بلا ربط')
const book2101 = -st().journal.flatMap((e) => e.lines).filter((l) => l.accountCode === '2101').reduce((a, l) => a + l.debit - l.credit, 0)
const sumSuppliers = st().suppliers.reduce((a, v) => a + st().getSupplierBalance(v.id), 0)
const unlinked = st().subContracts.filter((x) => x.supplierId == null).reduce((a, x) => a + st().subCertificates.filter((k) => k.contractId === x.id).reduce((s, k) => s + k.netMinor, 0) - st().subPayments.filter((p) => p.contractId === x.id && p.kind === 'payment').reduce((s, p) => s + p.amountMinor, 0), 0)
R.check(unlinked === 2_700_000 && book2101 === sumSuppliers + unlinked, `المقاول بلا ربط: 4,700,000 − دفعة 2,000,000 = ${unlinked} · دفتر 2101 ${book2101} = كشوف الموردين ${sumSuppliers} + ${unlinked}`)
const supplier2Rows = st().getSupplierStatementRows(supplier2.id)
R.check(supplier2Rows.some((r) => String(r.docLabel ?? r.label ?? '').includes('شهادة باطن')), 'المقاول المربوط: شهادته في كشف موردّه (ولا تُعدّ مرتين)')
assertInvariants('مقاولات: الثوابت العشرة بعد كل المصادر', c); R.ok('الثوابت العشرة: بعد كل المصادر')

// ═══ تثبيت الكود ═══
R.section('🔒 تثبيت الكود')
const card = readFileSync(new URL('../src/ui/contracting/ProjectExpenseLedgerCard.tsx', import.meta.url), 'utf8')
const reports = readFileSync(new URL('../src/ui/pages/ContractingReportsPage.tsx', import.meta.url), 'utf8')
const core = readFileSync(new URL('../src/core/projectExpenseLedger.ts', import.meta.url), 'utf8')
R.check(/journalEntry: \(entryId\) => journal\.find\(\(e\) => e\.id === entryId\)/.test(card) && /payAccounts: treasuries\.map\(\(t\) => t\.code\)/.test(card), 'ProjectExpenseLedgerCard: يمرر قيد المستند وأكواد الخزائن للكشف')
R.check(/r\.docWithheldMinor > 0 \?/.test(card) && /r\.docStockMinor > 0 \?/.test(card), 'ProjectExpenseLedgerCard: يعرض «محتجز/مستقطع» و«من المخزون» في عمود السداد')
R.check(/creditorLabel: \(entryId\) => projectCostCreditorLabel\(/.test(card) && /creditorLabel: \(entryId\) => projectCostCreditorLabel\(/.test(reports), 'الصفحتان: الجهة الدائنة من مصدر القيد (projectCostCreditorLabel)')
R.check(/journalEntry: \(entryId\) => journal\.find\(\(e\) => e\.id === entryId\)/.test(reports) && /payAccounts: treasuries\.map\(\(t\) => t\.code\)/.test(reports), 'ContractingReportsPage: بطاقة المشروع تمرر القيد والخزائن كذلك')
R.check(/expenseSettlementOfEntry/.test(core) && /const WITHHELD_ACCOUNTS: readonly string\[\] = \['2108', '2112'\]/.test(core) && /const INVENTORY_ACCOUNT = '1103'/.test(core) && /code\.startsWith\('2'\)/.test(core), 'core/projectExpenseLedger: تصنيف الطرف الدائن (2101 وكل 2xxx/1103/2108/2112/خزينة+1108) من القيد')
R.check(/purchase\.supplierId \? parties\.supplierName\(purchase\.supplierId\) : 'شراء نقدي بلا مورد'/.test(core) && /contract\.supplierId != null \? parties\.supplierName\(contract\.supplierId\) : contract\.contractorName/.test(core), 'core/projectExpenseLedger: مورد فاتورة الشراء أو مقاول الباطن/مورده المربوط')
R.check(/if \(share === cost\.amountMinor\) return settlement/.test(core) && /const reversal = entry\.lines\.reduce/.test(core), 'core/projectExpenseLedger: القيد المشترك نصيب المستند، وعكس التكلفة بالسالب')

R.done()
