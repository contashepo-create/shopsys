#!/usr/bin/env node
/**
 * verify_fiscal_year_report_ledger.mjs — الطبقة ⑥ (مطابقة التقارير بالدفتر).
 *
 * خطة التدقيق المحاسبي الشامل 2026 — AUDIT-006 (متابعة 8: بناة التقارير غير المدققين فردياً):
 * «تقرير السنة المالية» `buildFiscalYearReport` في مواجهة الدفتر وقائمة الدخل.
 *
 * الفجوة المؤكدة بالتجربة قبل العلاج (مضيف «عام»، سنة 2026 مفتوحة): رصيد افتتاحي لمصروف (5103 إيجار
 * ما قبل التبني 50,000) ولإيراد (4110 إيراد سابق 20,000) بتاريخ سريان **داخل السنة** (2026-03-01 —
 * النظام يسمح بإدخال تاريخ السريان لأول إثبات)، ثم بيع 100,000 تكلفته 60,000. قائمة الدخل 2026:
 * إيراد 100,000 · مصروف 60,000 · صافي 40,000 (تستثني الافتتاحي من أداء الفترة — قرار AUDIT-006 الموثّق).
 * تقرير السنة كان يعرض «إيرادات الفترة 120,000 · مصروفات الفترة 110,000 · صافي الربح 10,000» — أي
 * خالف قائمة الدخل بالقرش، بينما البوابة القائمة `verify_grand_audit_round2` تقرر «صافي ربح تقرير
 * السنة = قائمة الدخل لنفس الفترة بالقرش» (على مضيف بلا افتتاحي فلم تظهر الفجوة). والفرق 30,000 هو
 * بالضبط صافي الأرصدة الافتتاحية داخل السنة، وهو ما يُرحَّل فعلاً إلى 3102 عند الإقفال
 * (`buildYearClosingLines` يصفّر كل أرصدة 4xxx/5xxx بما فيها الافتتاحية).
 *
 * العلاج: الملخص (إيرادات/مصروفات/صافي الفترة) يستثني القيود التي مصدرها الاقتصادي «افتتاحي»
 * (مع سلسلة عكسها — `economicSourceResolver`، المصدر نفسه لقائمة الدخل)، ويُبقي صفوف الحسابات
 * على حقيقة الدفتر (حركة 5103 تشمل الافتتاحي)، ويُظهر الافتتاحي **صراحةً**: `openingRevenueMinor`/
 * `openingExpenseMinor` (افتتاحي داخل السنة خارج الأداء) و`closingTransferMinor` (ما يُرحَّل للأرباح
 * المرحلة عند الإقفال = الأداء + صافي الافتتاحي) — فلا يُخفى شيء ولا يُقلب قرار.
 *
 * تشغيل: node --experimental-strip-types scripts/verify_fiscal_year_report_ledger.mjs
 */
import { readFileSync } from 'node:fs'
import { freshCase, addParty, addSimpleItem, reporter } from './auditKit.mjs'
import { useAppStore } from '../src/stores/app.store.ts'
import { buildFiscalYearReport, buildYearClosingLines, closingMechanismIds } from '../src/core/fiscal.ts'
import { incomeStatement } from '../src/core/financialReports.ts'

const R = reporter('تقرير السنة المالية يطابق الدفتر وقائمة الدخل (الطبقة ⑥)')
const YEAR = { from: '2026-01-01', to: '2026-12-31' }
const rowOf = (rep, code) => rep.rows.find((r) => r.accountCode === code)
const netOf = (journal, code) => journal.reduce((a, e) => a + e.lines.reduce((x, l) => x + (l.accountCode === code ? l.debit - l.credit : 0), 0), 0)

/* ═══ ① سنة مفتوحة: أرصدة افتتاحية بتاريخ داخل السنة ═══ */
{
  const c = await freshCase({ activityId: 'general', countryCode: 'SA', vatPercent: 15, taxInclusive: false })
  const S = c.st
  S().setOpeningBalance({ kind: 'account', refId: '5103', amountMinor: 50000, label: 'إيجار ما قبل التبني', effectiveDate: '2026-03-01' })
  S().setOpeningBalance({ kind: 'account', refId: '4110', amountMinor: 20000, label: 'إيراد سابق على التبني', effectiveDate: '2026-03-01' })
  S().setOpeningBalance({ kind: 'account', refId: '1201', amountMinor: 100000, label: 'أصول منتقلة', effectiveDate: '2026-03-01' })
  addParty(c, 'customer', 'عميل السنة')
  const item = addSimpleItem(c, { nameAr: 'بضاعة', priceMinor: 10000, extra: { costMinor: 6000, stockQty: 100 } })
  S().postSale({ lines: [{ itemId: item.id, nameAr: item.nameAr, qty: 10, unitPriceMinor: 10000, unitCostMinor: 6000, discountPercent: 0, soldByWeight: false }], customerId: S().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, treasury: '1101', documentDate: '2026-06-15' })
  const st = S()
  const openings = st.journal.filter((e) => e.sourceType === 'opening')
  console.log(`  قيود افتتاحية: ${openings.map((e) => `${e.id}@${e.date} ${e.lines.map((l) => `${l.accountCode}${l.debit ? '+' : '-'}${l.debit || l.credit}`).join('/')}`).join(' · ')}`)
  R.section('① سنة مفتوحة 2026 — افتتاحي مصروف/إيراد بتاريخ 2026-03-01 + بيع 2026-06-15')
  const dated = openings.filter((e) => e.date === '2026-03-01')
  R.check(dated.length === 3 && openings.length === 4, 'المضيف: ثلاثة قيود افتتاحية «حساب عام» بتاريخ سريان 2026-03-01 داخل السنة + افتتاحي مخزون الصنف (بتاريخ اليوم)', `${dated.length}/${openings.length}`)
  const inc = incomeStatement(st.journal, YEAR)
  console.log(`  قائمة الدخل 2026: إيراد ${inc.totalRevenueMinor} · مصروف ${inc.totalExpenseMinor} · صافي ${inc.netProfitMinor}`)
  R.check(inc.totalRevenueMinor === 100000 && inc.totalExpenseMinor === 60000 && inc.netProfitMinor === 40000, 'قائمة الدخل 2026 (المرجع الموثّق): 100,000 − 60,000 = 40,000 — الافتتاحي خارج أداء الفترة')
  const rep = buildFiscalYearReport(st.journal, { startDate: '2026-01-01', endDate: '2026-12-31' }, st.journal.filter((e) => e.sourceType === 'year_closing').map((e) => e.id))
  console.log(`  تقرير السنة: إيراد ${rep.totalRevenueMinor} · مصروف ${rep.totalExpenseMinor} · صافي ${rep.netProfitMinor} · افتتاحي داخل السنة ${rep.openingRevenueMinor}/${rep.openingExpenseMinor} · ترحيل الإقفال ${rep.closingTransferMinor}`)
  R.check(rep.totalRevenueMinor === inc.totalRevenueMinor && rep.totalExpenseMinor === inc.totalExpenseMinor && rep.netProfitMinor === inc.netProfitMinor, 'ملخص تقرير السنة = قائمة الدخل للسنة بالقرش (40,000) — قرار verify_grand_audit_round2 مصان مع الافتتاحي')
  R.check(rep.openingRevenueMinor === 20000 && rep.openingExpenseMinor === 50000, 'الافتتاحي داخل السنة مُظهر صراحةً: إيراد 20,000 · مصروف 50,000 (خارج الأداء، داخل الدفتر)')
  const closingBasis = st.journal.filter((e) => e.date <= '2026-12-31')
  const mechanism = closingMechanismIds(closingBasis)
  const closingNet = buildYearClosingLines(closingBasis.filter((e) => !mechanism.has(e.id)), { ...YEAR, nameAr: 'سنة 2026' }).netProfitMinor
  R.check(closingNet === 10000 && rep.closingTransferMinor === closingNet, `ما يُرحَّل للأرباح المرحلة عند الإقفال = buildYearClosingLines = 10,000 (الأداء 40,000 + صافي الافتتاحي −30,000) — معروض لا مختلط بالأداء`)
  R.check(rowOf(rep, '5103')?.movementMinor === 50000 && rowOf(rep, '4110')?.movementMinor === -20000 && rowOf(rep, '4101')?.movementMinor === -100000 && rowOf(rep, '5101')?.movementMinor === 60000, 'صفوف الحسابات = حقيقة الدفتر: 5103 +50,000 · 4110 −20,000 · 4101 −100,000 · 5101 +60,000 (الافتتاحي داخل الحركة لا يُمحى)')
  R.check(rowOf(rep, '5103').movementMinor === netOf(st.journal, '5103') && rowOf(rep, '4101').movementMinor === netOf(st.journal, '4101'), 'حركة الحسابات في التقرير == Σ(مدين − دائن) للقيد مباشرة')
  R.check(rep.rows.reduce((a, r) => a + r.closingMinor, 0) === 0 && rowOf(rep, '1201')?.movementMinor === 100000 && rowOf(rep, '3101')?.movementMinor === -730000, 'توازن مطلق: Σ الأرصدة الختامية صفر · 1201 +100,000 · 3101 −730,000 (مقابل الافتتاحي كله: 50,000 + 100,000 + مخزون 600,000 دائن، 20,000 مدين)')
  // ضابط سالب: الصيغة القديمة (الافتتاحي داخل الأداء) تخالف قائمة الدخل
  const oldFormulaNet = rep.netProfitMinor + rep.openingRevenueMinor - rep.openingExpenseMinor
  R.check(oldFormulaNet === 10000 && oldFormulaNet !== inc.netProfitMinor, `الصيغة القديمة تعطي ${oldFormulaNet} ≠ قائمة الدخل ${inc.netProfitMinor} — الفجوة مثبتة بالأرقام`)
}

/* ═══ ② سنة مقفلة: قيد الإقفال مستثنى من الملخص وصفر أرصدة 4xxx/5xxx، و3102 بالترحيل الشامل ═══ */
{
  const fy = { id: 1, nameAr: 'سنة 2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'open' }
  const c = await freshCase({ activityId: 'general', countryCode: 'SA', vatPercent: 15, taxInclusive: false, fiscalYears: [fy] })
  const S = c.st
  S().setOpeningBalance({ kind: 'account', refId: '5103', amountMinor: 50000, label: 'إيجار ما قبل التبني', effectiveDate: '2025-03-01' })
  S().setOpeningBalance({ kind: 'account', refId: '4110', amountMinor: 20000, label: 'إيراد سابق', effectiveDate: '2025-03-01' })
  addParty(c, 'customer', 'عميل 2025')
  const item = addSimpleItem(c, { nameAr: 'بضاعة', priceMinor: 10000, extra: { costMinor: 6000, stockQty: 0 } })
  S().setOpeningItemStock({ itemId: item.id, qty: 100, unitCostMinor: 6000, effectiveDate: '2025-03-01' })
  S().postSale({ lines: [{ itemId: item.id, nameAr: item.nameAr, qty: 10, unitPriceMinor: 10000, unitCostMinor: 6000, discountPercent: 0, soldByWeight: false }], customerId: S().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, treasury: '1101', documentDate: '2025-06-15' })
  const years = () => useAppStore.getState().fiscalYears
  const closed = S().closeFiscalYear(fy, years())
  const st = S()
  const closedYear = years().find((y) => y.id === 1)
  R.section('② سنة مقفلة 2025 — الإقفال يصفّر 4xxx/5xxx كلها (الافتتاحي ضمنها) والملخص أداء فقط')
  console.log(`  الإقفال: قيد ${closed.entryId} صافي ${closed.netProfitMinor} · حالة السنة ${closedYear?.status}`)
  R.check(closed.netProfitMinor === 10000, 'قيد الإقفال يرحّل 10,000 إلى 3102 (أداء 40,000 + صافي الافتتاحي −30,000) — تصفير كامل للأرصدة')
  const inc = incomeStatement(st.journal, { from: '2025-01-01', to: '2025-12-31' })
  R.check(inc.netProfitMinor === 40000, 'قائمة الدخل 2025 بعد الإقفال: 40,000 (آلية الإقفال مستثناة)')
  const rep = buildFiscalYearReport(st.journal, { startDate: '2025-01-01', endDate: '2025-12-31' }, st.journal.filter((e) => e.sourceType === 'year_closing' && e.sourceId === 1).map((e) => e.id))
  console.log(`  تقرير السنة المقفلة: إيراد ${rep.totalRevenueMinor} · مصروف ${rep.totalExpenseMinor} · صافي ${rep.netProfitMinor} · ترحيل ${rep.closingTransferMinor} · صفوف ${rep.rows.map((r) => `${r.accountCode}:${r.movementMinor}`).join(' ')}`)
  R.check(rep.totalRevenueMinor === 100000 && rep.totalExpenseMinor === 60000 && rep.netProfitMinor === 40000, 'الملخص بعد الإقفال ما زال أداء السنة 40,000 (قيد الإقفال مستثنى)')
  R.check(rep.openingRevenueMinor === 20000 && rep.openingExpenseMinor === 50000 && rep.closingTransferMinor === 10000, 'الافتتاحي والترحيل معروضان كما هما بعد الإقفال')
  R.check(rowOf(rep, '4101') === undefined && rowOf(rep, '5101') === undefined && rowOf(rep, '5103') === undefined && rowOf(rep, '4110') === undefined, 'أرصدة 4xxx/5xxx الختامية صفر فتُستبعد من الجدول (الافتتاحي ضمن التصفير)')
  R.check(rowOf(rep, '3102')?.movementMinor === -10000 && rowOf(rep, '3102')?.closingMinor === -10000, '3102 الأرباح المرحلة: دائن 10,000 = الترحيل الشامل')
  R.check(rep.rows.reduce((a, r) => a + r.closingMinor, 0) === 0, 'توازن مطلق بعد الإقفال')
  // إعادة الفتح: عكس قيد الإقفال آلية عرض — الملخص لا يتغير والأرصدة تعود
  S().reopenFiscalYear(years().find((y) => y.id === 1), years())
  const st2 = S()
  const rep2 = buildFiscalYearReport(st2.journal, { startDate: '2025-01-01', endDate: '2025-12-31' }, st2.journal.filter((e) => e.sourceType === 'year_closing' && e.sourceId === 1).map((e) => e.id))
  console.log(`  بعد إعادة الفتح: صافي ${rep2.netProfitMinor} · 3102 حركة ${rowOf(rep2, '3102')?.movementMinor} · 4101 حركة ${rowOf(rep2, '4101')?.movementMinor}`)
  R.check(rep2.netProfitMinor === 40000 && rep2.closingTransferMinor === 10000 && (rowOf(rep2, '3102')?.movementMinor ?? 0) === 0 && rowOf(rep2, '4101')?.movementMinor === -100000, 'بعد إعادة الفتح: الملخص 40,000 · 3102 صفر · 4101 رجع −100,000 (عكس الإقفال مستثنى من الملخص ومحسوب في الصفوف)')
}

/* ═══ ③ مضيف بلا افتتاحي: السلوك السابق حرفياً ═══ */
{
  const c = await freshCase({ activityId: 'general', countryCode: 'SA', vatPercent: 15, taxInclusive: false })
  addParty(c, 'customer', 'عميل')
  const item = addSimpleItem(c, { nameAr: 'بضاعة', priceMinor: 10000, extra: { costMinor: 6000, stockQty: 100 } })
  c.st().postSale({ lines: [{ itemId: item.id, nameAr: item.nameAr, qty: 10, unitPriceMinor: 10000, unitCostMinor: 6000, discountPercent: 0, soldByWeight: false }], customerId: c.st().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, treasury: '1101', documentDate: '2026-06-15' })
  const st = c.st()
  const rep = buildFiscalYearReport(st.journal, { startDate: '2026-01-01', endDate: '2026-12-31' })
  const inc = incomeStatement(st.journal, YEAR)
  R.section('③ بلا افتتاحي — لا تغيير')
  R.check(rep.netProfitMinor === inc.netProfitMinor && rep.openingRevenueMinor === 0 && rep.openingExpenseMinor === 0 && rep.closingTransferMinor === rep.netProfitMinor, `بلا افتتاحي: الصافي ${rep.netProfitMinor} = قائمة الدخل، والافتتاحي صفر، والترحيل = الصافي`)
  // ضابط: الافتتاحي بتاريخ **قبل** السنة (رصيد أول السنة) لا يدخل الملخص أصلاً ولا يُحسب «افتتاحياً داخل السنة»
  const synthetic = [
    { id: 1, date: '2025-12-31', sourceType: 'opening', lines: [{ accountCode: '5103', debit: 70000, credit: 0 }, { accountCode: '3101', debit: 0, credit: 70000 }] },
    { id: 2, date: '2026-05-01', sourceType: 'sale', lines: [{ accountCode: '1104', debit: 115000, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100000 }, { accountCode: '2102', debit: 0, credit: 15000 }] },
  ]
  const r2 = buildFiscalYearReport(synthetic, { startDate: '2026-01-01', endDate: '2026-12-31' })
  R.check(r2.netProfitMinor === 100000 && r2.openingExpenseMinor === 0 && rowOf(r2, '5103')?.openingMinor === 70000 && rowOf(r2, '5103')?.movementMinor === 0, 'افتتاحي 5103 بتاريخ 2025-12-31 (قبل السنة): رصيد أول السنة 70,000، خارج الملخص، و«افتتاحي داخل السنة» صفر')
  // ضابط: عكس قيد افتتاحي (سلسلة اقتصادية) يُستثنى معه
  const r3 = buildFiscalYearReport([...synthetic, { id: 3, date: '2026-06-01', sourceType: 'opening', lines: [{ accountCode: '3101', debit: 5000, credit: 0 }, { accountCode: '5103', debit: 0, credit: 5000 }] }], { startDate: '2026-01-01', endDate: '2026-12-31' })
  R.check(r3.netProfitMinor === 100000 && r3.openingExpenseMinor === -5000, 'تعديل افتتاحي (دائن 5103 داخل السنة): يُستثنى من الأداء ويظهر «افتتاحياً داخل السنة» بالسالب −5,000')
  const r4 = buildFiscalYearReport([{ id: 1, date: '2026-02-01', sourceType: 'manual', lines: [{ accountCode: '1101', debit: 300, credit: 0 }, { accountCode: '4101', debit: 0, credit: 300 }] }], { startDate: '2026-01-01', endDate: '2026-12-31' })
  R.check(r4.netProfitMinor === 300 && r4.closingTransferMinor === 300, 'قيد يدوي عادي داخل السنة: أداء 300 = الترحيل')
}

/* ═══ ④ الواجهة تعرض الملخص والافتتاحي صراحةً ═══ */
{
  const ui = readFileSync(new URL('../src/ui/pages/GeneralSettingsPage.tsx', import.meta.url), 'utf8')
  R.section('④ الواجهة')
  R.check(/yearReport\.openingRevenueMinor/.test(ui) && /yearReport\.openingExpenseMinor/.test(ui) && /yearReport\.closingTransferMinor/.test(ui), 'GeneralSettingsPage: يعرض الافتتاحي داخل السنة وما يُرحَّل للأرباح المرحلة صراحةً')
  R.check(/sourceType === 'year_closing' && e\.sourceId === reportYear\.id/.test(ui), 'GeneralSettingsPage: يمرر معرفات قيود إقفال السنة المختارة كما كان')
}

R.done()
