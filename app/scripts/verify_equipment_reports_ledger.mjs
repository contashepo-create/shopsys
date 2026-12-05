#!/usr/bin/env node
/**
 * verify_equipment_reports_ledger.mjs — الطبقة ⑥ (مطابقة التقارير بالدفتر).
 *
 * خطة التدقيق المحاسبي الشامل 2026 — AUDIT-006 (التقارير التخصصية تقريراً تقريراً): تقارير المعدات.
 * الفجوتان المؤكدتان بالتجربة قبل العلاج (على مضيف «تأجير المعدات»):
 *  • إيراد عقد الإيجار في **أربعة مسارات** كان يطرح المرتجع **شاملاً ضريبته** من إيراد صافٍ (حصة الضريبة
 *    تُعكس على 2102 وحدها) ⇒ تحقق بحصة الضريبة في كل مسار: ربحية المعدة 442,500 وصفحات التقارير 452,500 حيث
 *    الدفتر (4104 − 4102) 460,000. وخصم التأمين (أضرار/غرامة = إيراد 4104 بقيد الإقفال): قوائم ربح العقد
 *    تحتويه، وربحية المعدة تستثنيه **بقرار موثّق** (بوابة السيناريوهات الخمس: «إيراد عام لا تشغيلي») لكن بلا
 *    صف يوضح الفرق — صار صفاً مستقلاً `damageCompensationMinor`: إيراد التشغيل + التعويض = الدفتر.
 *  • «ذمم مفتوحة» للمعدة في صفحة تقارير المعدات بصيغة مستقلة تُسقط تجاوز الاستخدام (مستحق مستقل بضريبته)
 *    وتخصم المرتجع النقدي من الذمة ⇒ 292,500 حيث كشف العميل القانوني والدفتر 1104 كلاهما 580,000.
 * العلاج: مصدر واحد — `rentalContractRevenueMinor` (إيجار + تجاوز + خصم − مرتجع صافي) في المسارات الأربعة
 * (ربحية المعدة تطرح منه التعويض وتعيده صفاً مستقلاً)، و`equipmentOpenReceivables` من صفوف كشف العميل نفسها.
 * التكاليف (5105 مالك / 1104 مستأجر) كانت مطابقة.
 * يُفحص هنا على مستودع حقيقي: الثوابت العشرة بعد كل خطوة، وتطابق التقرير بالدفتر بالقرش، وضوابط سالبة
 * تثبت أن الصيغ القديمة كانت ستخالف، وضابط سجل قديم (مرتجع بلا حصة ضريبة ⇒ يُطرح بإجماليه، لا تُخمَّن حصة).
 */
import { freshCase, assertInvariants, addParty, reporter, useAppStore } from './auditKit.mjs'
import { rentalContractRevenueMinor } from '../src/core/rental.ts'
import { equipmentOpenReceivables, equipmentReportCard } from '../src/core/rentalMeter.ts'

const R = reporter('تقارير المعدات تطابق الدفتر (الطبقة ⑥)')
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const credit = (entries, code) => entries.reduce((a, e) => { for (const l of e.lines) if (l.accountCode === code) a += l.credit - l.debit; return a }, 0)
const debit = (entries, code) => entries.reduce((a, e) => { for (const l of e.lines) if (l.accountCode === code) a += l.debit - l.credit; return a }, 0)
const newLoader = (st) => { st().addEquipment({ nameAr: 'لودر', code: 'EX-01', dailyRateMinor: 100_000, hourlyRateMinor: 15_000, monthlyRateMinor: 2_000_000, meterReading: 100, serviceEveryHours: 250, lastServiceReading: 100, notes: '' }); return st().equipment.at(-1) }
const contractEntries = (st, id) => st().journal.filter((e) => e.sourceType === 'rental_contract' && e.sourceId === id)
const costEntries = (st, eqId) => st().journal.filter((e) => e.sourceType === 'equipment_cost' && st().equipmentCosts.find((k) => k.id === e.sourceId)?.equipmentId === eqId)

// ═══ ① عقد نقدي بتأمين: إقفال بتجاوز وخصم أضرار، مرتجع نقدي، تكلفة مالك وأخرى على المستأجر ═══
R.section('🚜 ① عقد نقدي: إيجار 300,000 + تجاوز 200,000 + خصم تأمين 10,000 − مرتجع 57,500 (ضريبته 7,500)')
{
  const c = await freshCase({ activityId: 'equipment_rental' })
  const st = c.st
  const cust = addParty(c, 'customer', 'مستأجر التدقيق')
  const eq = newLoader(st)
  assertInvariants('معدات: بعد إضافة المعدة', c)
  const rc = st().openRental({ customerId: cust.id, equipmentId: eq.id, input: { equipmentName: eq.nameAr, days: 3, dailyRateMinor: 100_000, depositMinor: 50_000, payment: 'cash', vatPercent: 15 }, notes: '', rateType: 'daily', treasury: '1101' })
  assertInvariants('معدات: بعد فتح العقد', c)
  const closed = st().closeRental(rc.id, 10_000, { endDate: inDays(5) }, '1101')
  assertInvariants('معدات: بعد الإقفال بتجاوز وخصم', c)
  st().refundRental({ contractId: rc.id, amountMinor: 57_500, mode: 'cash', treasury: '1101', reason: 'مرتجع تدقيق', approvedBy: 'المالك' })
  assertInvariants('معدات: بعد المرتجع النقدي', c)
  st().addEquipmentCost({ equipmentId: eq.id, kind: 'fuel', amountMinor: 30_000, description: 'سولار', contractId: rc.id })
  st().addEquipmentCost({ equipmentId: eq.id, kind: 'repair', amountMinor: 5_000, description: 'إصلاح على المستأجر', contractId: rc.id, borneBy: 'customer' })
  assertInvariants('معدات: بعد التكاليف', c)

  const entries = contractEntries(st, rc.id)
  const ledgerRevenue = credit(entries, '4104') + credit(entries, '4102')
  R.check(closed.extraMinor === 200_000 && closed.deductMinor === 10_000, `الإقفال: تجاوز ${closed.extraMinor} وخصم ${closed.deductMinor}`)
  R.check(ledgerRevenue === 460_000, `الدفتر للعقد: 4104 ${credit(entries, '4104')} − 4102 ${-credit(entries, '4102')} = ${ledgerRevenue}`)
  const p = st().getEquipmentProfit(eq.id)
  R.check(p.revenueMinor + p.damageCompensationMinor === ledgerRevenue, `ربحية المعدة: إيراد التشغيل ${p.revenueMinor} + تعويض الأضرار ${p.damageCompensationMinor} = الدفتر ${ledgerRevenue}`)
  R.check(p.revenueMinor === 450_000 && p.damageCompensationMinor === 10_000, 'إيراد التشغيل يستثني تعويض الأضرار (قرار موثّق: إيراد عام لا تشغيلي) والتعويض صفاً مستقلاً')
  R.check(p.costsMinor === debit(costEntries(st, eq.id), '5105') && p.costsMinor === 30_000, `تكاليف المالك ${p.costsMinor} = 5105 ${debit(costEntries(st, eq.id), '5105')}`)
  R.check(p.customerBorneCostsMinor === debit(costEntries(st, eq.id), '1104') && p.customerBorneCostsMinor === 5_000, `المحمّل على المستأجر ${p.customerBorneCostsMinor} = 1104 ${debit(costEntries(st, eq.id), '1104')}`)
  R.check(p.profitMinor === p.revenueMinor - 30_000, `ربح التشغيل ${p.profitMinor} = ${p.revenueMinor} − 30,000 (بلا التعويض)`)
  // بطاقة تقارير المعدات كما تبنيها الصفحة (إيراد التشغيل بلا تجاوز ولا تعويض، والبطاقة تجمع التجاوز) — مطابقة لبطاقة صفحة المعدات
  const contract = st().rentalContracts.find((x) => x.id === rc.id)
  const realizedRent = rentalContractRevenueMinor(contract, 0) - contract.extraMinor - (contract.deductMinor ?? 0)
  const card = equipmentReportCard({ contracts: [{ days: contract.days, status: contract.status, extraMinor: contract.extraMinor, rateType: 'daily', startReading: null, endReading: null, totals: { rentMinor: realizedRent, depositMinor: contract.totals.depositMinor } }], costs: st().equipmentCosts.filter((k) => k.equipmentId === eq.id && k.borneBy !== 'customer').map((k) => ({ amountMinor: k.amountMinor })), shiftHours: 0 })
  R.check(card.revenueMinor === p.revenueMinor && card.profitMinor === p.profitMinor, `بطاقة تقارير المعدات: الإيراد ${card.revenueMinor} والربح ${card.profitMinor} = بطاقة صفحة المعدات`)
  const contractRowRevenue = rentalContractRevenueMinor(contract, 0)
  R.check(contractRowRevenue === ledgerRevenue, `قائمة ربح كل عقد بالإيراد الكامل (شاملاً التعويض): ${contractRowRevenue} = الدفتر`)
  // ضوابط سالبة: الصيغتان القديمتان كانتا تحققان بحصة ضريبة المرتجع
  const oldProfit = contract.totals.rentMinor + contract.extraMinor - (contract.refundedMinor ?? 0)
  const oldPage = contract.totals.rentMinor + contract.extraMinor + (contract.deductMinor ?? 0) - (contract.refundedMinor ?? 0)
  R.check(oldProfit === 442_500 && p.revenueMinor - oldProfit === 7_500, `تحكم سالب: صيغة ربحية المعدة القديمة ${oldProfit} — تحقق 7,500 (ضريبة المرتجع) عن إيراد التشغيل`)
  R.check(oldPage === 452_500 && ledgerRevenue - oldPage === 7_500, `تحكم سالب: صيغة الصفحات القديمة ${oldPage} — تحقق 7,500 عن الدفتر`)
  R.check(contract.refundedMinor === 57_500 && contract.refundedTaxMinor === 7_500, `المرتجع شامل الضريبة 57,500 وحصته 7,500 (وجد ${contract.refundedMinor}/${contract.refundedTaxMinor})`)
}

// ═══ ② عقد مرجعي: الإيراد بفواتيره الدورية + خصم − مرتجع على الحساب ═══
R.section('🧾 ② عقد مرجعي: فاتورتان 100,000 + 150,000 صافي، خصم 5,000، مرتجع على الحساب 23,000 (ضريبته 3,000)')
{
  const c = await freshCase({ activityId: 'equipment_rental' })
  const st = c.st
  const cust = addParty(c, 'customer', 'مستأجر مرجعي')
  const eq = newLoader(st)
  const rc = st().openRental({ customerId: cust.id, equipmentId: eq.id, input: { equipmentName: eq.nameAr, days: 30, dailyRateMinor: 10_000, depositMinor: 20_000, payment: 'cash', vatPercent: 15 }, notes: '', rateType: 'monthly', treasury: '1101', billingMode: 'reference' })
  assertInvariants('مرجعي: بعد الفتح', c)
  st().issueRentalInvoice({ contractId: rc.id, periodLabel: 'الأسبوع 1', netMinor: 100_000, withTax: true, vatPercent: 15, payment: 'cash', paidNowMinor: 115_000, treasury: '1101' })
  st().issueRentalInvoice({ contractId: rc.id, periodLabel: 'الأسبوع 2', netMinor: 150_000, withTax: true, vatPercent: 15, payment: 'credit' })
  assertInvariants('مرجعي: بعد الفواتير', c)
  st().closeRental(rc.id, 5_000, {}, '1101')
  assertInvariants('مرجعي: بعد الإقفال بخصم', c)
  st().refundRental({ contractId: rc.id, amountMinor: 23_000, mode: 'customer_credit', reason: 'مرتجع على الحساب', approvedBy: 'المالك' })
  assertInvariants('مرجعي: بعد المرتجع', c)

  const contract = st().rentalContracts.find((x) => x.id === rc.id)
  const invoiceNet = st().rentalInvoices.filter((inv) => inv.contractId === rc.id).reduce((a, inv) => a + inv.netMinor, 0)
  // قيود العقد (فتح مرجعي = تأمين فقط، إقفال، مرتجع) + قيود الفواتير
  const invoiceIds = new Set(st().rentalInvoices.filter((inv) => inv.contractId === rc.id).map((inv) => inv.id))
  const entries = [...contractEntries(st, rc.id), ...st().journal.filter((e) => e.sourceType === 'rental_invoice' && invoiceIds.has(e.sourceId))]
  const ledgerRevenue = credit(entries, '4104') + credit(entries, '4102')
  const expected = 100_000 + 150_000 + 5_000 - 20_000
  R.check(invoiceNet === 250_000, `صافي الفواتير ${invoiceNet}`)
  R.check(ledgerRevenue === expected, `الدفتر: 4104 ${credit(entries, '4104')} − 4102 ${-credit(entries, '4102')} = ${ledgerRevenue} (المتوقع ${expected})`)
  const p = st().getEquipmentProfit(eq.id)
  R.check(p.revenueMinor + p.damageCompensationMinor === ledgerRevenue && p.damageCompensationMinor === 5_000, `ربحية المعدة في الوضع المرجعي: إيراد التشغيل ${p.revenueMinor} + التعويض ${p.damageCompensationMinor} = الدفتر ${ledgerRevenue}`)
  R.check(rentalContractRevenueMinor(contract, invoiceNet) === ledgerRevenue, `الدالة الواحدة بصافي الفواتير: ${rentalContractRevenueMinor(contract, invoiceNet)}`)
  R.check(contract.refundedMinor === 23_000 && contract.refundedTaxMinor === 3_000, `المرتجع على الحساب 23,000 وحصته 3,000`)
}

// ═══ ③ الذمم المفتوحة للمعدة = كشف العميل = الدفتر 1104 ═══
R.section('🧾 ③ ذمم مفتوحة: عقد آجل 345,000 + تجاوز آجل 230,000 + مصروف على المستأجر 5,000 − مرتجع نقدي 57,500 (لا يُطفئ ذمة)')
{
  const c = await freshCase({ activityId: 'equipment_rental' })
  const st = c.st
  const cust = addParty(c, 'customer', 'مستأجر آجل')
  const eq = newLoader(st)
  const rc = st().openRental({ customerId: cust.id, equipmentId: eq.id, input: { equipmentName: eq.nameAr, days: 3, dailyRateMinor: 100_000, depositMinor: 50_000, payment: 'credit', vatPercent: 15 }, notes: '', rateType: 'daily', treasury: '1101' })
  st().closeRental(rc.id, 0, { endDate: inDays(5) }, '1101')
  st().refundRental({ contractId: rc.id, amountMinor: 57_500, mode: 'cash', treasury: '1101', reason: 'مرتجع نقدي', approvedBy: 'المالك' })
  st().addEquipmentCost({ equipmentId: eq.id, kind: 'repair', amountMinor: 5_000, description: 'إصلاح على المستأجر', contractId: rc.id, borneBy: 'customer' })
  assertInvariants('ذمم: بعد السيناريو', c)

  const rows = st().getOpenClientInvoices(cust.id)
  const canonical = rows.reduce((a, r) => a + (r.dueMinor - r.settledMinor), 0)
  const ledger1104 = debit(st().journal, '1104')
  const open = equipmentOpenReceivables(rows, st().rentalContracts, st().rentalInvoices, st().equipmentCosts.filter((k) => k.borneBy === 'customer'))
  R.check(canonical === 580_000 && ledger1104 === 580_000, `كشف العميل ${canonical} = الدفتر 1104 ${ledger1104}`)
  R.check(open.get(eq.id) === canonical, `ذمم المعدة المفتوحة ${open.get(eq.id)} = كشف العميل`)
  const contract = st().rentalContracts.find((x) => x.id === rc.id)
  const oldPage = Math.max(0, contract.totals.collectCreditMinor - (contract.refundedMinor ?? 0)) + 5_000
  R.check(oldPage === 292_500 && oldPage !== ledger1104, `تحكم سالب: صيغة الصفحة القديمة ${oldPage} — تحقق ${ledger1104 - oldPage} (تجاوز مُسقط + مرتجع نقدي خُصّ من الذمة)`)
  // المرتجع على الحساب = إطفاء غير نقدي للمستند في كشف العميل (settledMinor) فتنخفض الذمة به؛ والنقدي لا يمسها — الذمم تتبع الكشف
  st().refundRental({ contractId: rc.id, amountMinor: 11_500, mode: 'customer_credit', reason: 'مرتجع على الحساب', approvedBy: 'المالك' })
  const rows2 = st().getOpenClientInvoices(cust.id)
  const open2 = equipmentOpenReceivables(rows2, st().rentalContracts, st().rentalInvoices, st().equipmentCosts.filter((k) => k.borneBy === 'customer'))
  R.check(open2.get(eq.id) === rows2.reduce((a, r) => a + (r.dueMinor - r.settledMinor), 0), `بعد مرتجع على الحساب: ذمم المعدة ${open2.get(eq.id)} = مجموع مستندات الكشف المفتوحة`)
}

// ═══ ④ سجل قديم: مرتجع بلا حصة ضريبة ⇒ يُطرح بإجماليه (لا تُخمَّن حصة) ═══
R.section('🗂 ④ سجل قديم: refundedMinor بلا refundedTaxMinor')
{
  const base = { totals: { rentMinor: 300_000, vatMinor: 45_000, grandMinor: 345_000, depositMinor: 0, collectCashMinor: 345_000, collectCreditMinor: 0 }, extraMinor: 0 }
  R.check(rentalContractRevenueMinor({ ...base, refundedMinor: 57_500 }, 0) === 242_500, 'سجل قديم: 300,000 − 57,500 بإجماليه — كما كان، بلا حصة ضريبة مخمَّنة')
  R.check(rentalContractRevenueMinor({ ...base, refundedMinor: 57_500, refundedTaxMinor: 7_500 }, 0) === 250_000, 'سجل حديث: 300,000 − 50,000 صافياً')
}

// ═══ ⑤ الإصلاح مثبت في الكود ═══
R.section('🔒 ⑤ الإصلاح مثبت في الكود: مسار واحد لإيراد العقد، ومصدر واحد للذمم')
{
  const { readFileSync } = await import('node:fs')
  const repo = readFileSync(new URL('../src/data/repo.ts', import.meta.url), 'utf8')
  const profitBody = repo.slice(repo.indexOf('getEquipmentProfit: (equipmentId) => {'), repo.indexOf('addEquipmentPart: (p) => {'))
  R.check(/rentalContractRevenueMinor\(c, invRent\) - c\.extraMinor - \(c\.deductMinor \?\? 0\)/.test(profitBody) && /damageCompensationMinor: damageCompensation/.test(profitBody) && !/refundedMinor \?\? 0/.test(profitBody), 'getEquipmentProfit يستخدم rentalContractRevenueMinor ويستثني التعويض صفاً مستقلاً ولا يطرح المرتجع بإجماليه')
  const reports = readFileSync(new URL('../src/ui/pages/EquipmentReportsPage.tsx', import.meta.url), 'utf8')
  R.check((reports.match(/rentalContractRevenueMinor\(/g) ?? []).length === 2 && /- c\.extraMinor - \(c\.deductMinor \?\? 0\)/.test(reports), 'EquipmentReportsPage: بطاقة المعدة (إيراد تشغيل) وقائمة ربح كل عقد (إيراد كامل) بالدالة الواحدة')
  const equipmentPage = readFileSync(new URL('../src/ui/pages/EquipmentPage.tsx', import.meta.url), 'utf8')
  R.check(/pr\.damageCompensationMinor > 0 &&/.test(equipmentPage) && /تعويض أضرار من التأمين/.test(equipmentPage), 'EquipmentPage: يعرض «تعويض أضرار من التأمين» صفاً مستقلاً خارج ربح التشغيل')
  R.check(/equipmentOpenReceivables\(openDocs, rentalContracts, rentalInvoices, /.test(reports) && !/collectCreditMinor - \(c\.refundedMinor \?\? 0\)/.test(reports), 'EquipmentReportsPage: الذمم المفتوحة من كشف العميل (equipmentOpenReceivables) لا بصيغة مستقلة')
  const contractsPage = readFileSync(new URL('../src/ui/pages/RentalContractsPage.tsx', import.meta.url), 'utf8')
  R.check(/const contractRevenueMinor = rentalContractRevenueMinor\(viewing, /.test(contractsPage), 'RentalContractsPage: إيراد العقد بالدالة الواحدة')
  R.check(!/refundedMinor \?\? 0\)\n/.test(contractsPage.split('const contractRevenueMinor')[1]?.slice(0, 400) ?? ''), 'RentalContractsPage: لا صيغة مستقلة بجانب الدالة')
}

R.done()
