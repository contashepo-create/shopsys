/* AUDIT-006 متابعة 8 — تقرير السنة المالية يطابق قائمة الدخل بالقرش:
   الأرصدة الافتتاحية التي تاريخ سريانها داخل السنة خارج أداء الفترة (قرار AUDIT-006 الموثّق في قائمة الدخل
   وفي بوابة verify_grand_audit_round2 «صافي ربح تقرير السنة = قائمة الدخل») لكنها داخل الدفتر والصفوف،
   وتُعرض صراحةً مع ما يُرحَّل للأرباح المرحلة عند الإقفال. قبل العلاج كان الملخص يخلط الافتتاحي بالأداء. */
import { describe, expect, it } from 'vitest'
import { buildFiscalYearReport, buildYearClosingLines } from '../src/core/fiscal.ts'
import { incomeStatement } from '../src/core/financialReports.ts'

const FY = { id: 1, nameAr: 'سنة 2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open' as const }
const YEAR = { from: '2026-01-01', to: '2026-12-31' }
const entry = (id: number, date: string, sourceType: string, lines: [string, number, number][], reversesEntryId: number | null = null) => ({ id, date, sourceType, reversesEntryId, lines: lines.map(([accountCode, debit, credit]) => ({ accountCode, debit, credit })) })
const row = (rep: ReturnType<typeof buildFiscalYearReport>, code: string) => rep.rows.find((r) => r.accountCode === code)
/** مضيف: افتتاحي مصروف 50,000 وإيراد 20,000 بتاريخ 2026-03-01 (تبنٍّ منتصف السنة) + بيع 100,000 تكلفته 60,000 */
const host = () => [
  entry(1, '2026-03-01', 'opening', [['5103', 50000, 0], ['3101', 0, 50000]]),
  entry(2, '2026-03-01', 'opening', [['3101', 20000, 0], ['4110', 0, 20000]]),
  entry(3, '2026-03-01', 'opening', [['1201', 100000, 0], ['3101', 0, 100000]]),
  entry(4, '2026-06-15', 'sale', [['1104', 115000, 0], ['4101', 0, 100000], ['2102', 0, 15000], ['5101', 60000, 0], ['1103', 0, 60000]]),
]

describe('buildFiscalYearReport — الأداء كقائمة الدخل والافتتاحي صريح', () => {
  it('ملخص السنة = قائمة الدخل بالقرش مع افتتاحي 4xxx/5xxx بتاريخ داخل السنة (الفجوة السابقة: 120,000/110,000/10,000)', () => {
    const journal = host()
    const inc = incomeStatement(journal as never, YEAR)
    const rep = buildFiscalYearReport(journal, FY)
    expect([inc.totalRevenueMinor, inc.totalExpenseMinor, inc.netProfitMinor]).toEqual([100000, 60000, 40000])
    expect([rep.totalRevenueMinor, rep.totalExpenseMinor, rep.netProfitMinor]).toEqual([inc.totalRevenueMinor, inc.totalExpenseMinor, inc.netProfitMinor])
    expect([rep.openingRevenueMinor, rep.openingExpenseMinor]).toEqual([20000, 50000])
    expect(rep.closingTransferMinor).toBe(10000)
  })
  it('صفوف الحسابات حقيقة الدفتر كاملة: الافتتاحي داخل الحركة ولا يُمحى، والتوازن مطلق', () => {
    const rep = buildFiscalYearReport(host(), FY)
    expect(row(rep, '5103')).toEqual({ accountCode: '5103', openingMinor: 0, movementMinor: 50000, closingMinor: 50000 })
    expect(row(rep, '4110')?.movementMinor).toBe(-20000)
    expect(row(rep, '4101')?.movementMinor).toBe(-100000)
    expect(row(rep, '5101')?.movementMinor).toBe(60000)
    expect(row(rep, '3101')?.movementMinor).toBe(-130000)
    expect(rep.rows.reduce((a, r) => a + r.closingMinor, 0)).toBe(0)
  })
  it('ما يُرحَّل للأرباح المرحلة = buildYearClosingLines (يصفّر كل 4xxx/5xxx بما فيها الافتتاحية)', () => {
    const journal = host()
    const closing = buildYearClosingLines(journal, FY)
    expect(closing.netProfitMinor).toBe(10000)
    expect(buildFiscalYearReport(journal, FY).closingTransferMinor).toBe(closing.netProfitMinor)
  })
  it('افتتاحي بتاريخ قبل السنة = رصيد أول السنة، لا يدخل الملخص ولا يُحسب «داخل السنة»', () => {
    const journal = [entry(1, '2025-12-31', 'opening', [['5103', 70000, 0], ['3101', 0, 70000]]), ...host().slice(3)]
    const rep = buildFiscalYearReport(journal, FY)
    expect(row(rep, '5103')).toEqual({ accountCode: '5103', openingMinor: 70000, movementMinor: 0, closingMinor: 70000 })
    expect([rep.totalExpenseMinor, rep.openingExpenseMinor, rep.netProfitMinor, rep.closingTransferMinor]).toEqual([60000, 0, 40000, 40000])
  })
  it('تعديل افتتاحي بالسالب وعكس قيد افتتاحي (سلسلة اقتصادية) يُستثنيان من الأداء ويُحسبان افتتاحياً', () => {
    const base = host()
    const adjusted = [...base, entry(5, '2026-04-01', 'opening', [['3101', 5000, 0], ['5103', 0, 5000]]), entry(6, '2026-05-01', 'reversal', [['3101', 20000, 0], ['4110', 20000, 0]], 2)]
    const rep = buildFiscalYearReport(adjusted, FY)
    const inc = incomeStatement(adjusted as never, YEAR)
    expect([rep.openingRevenueMinor, rep.openingExpenseMinor]).toEqual([0, 45000])
    expect(rep.netProfitMinor).toBe(inc.netProfitMinor)
    expect(rep.closingTransferMinor).toBe(-5000)
  })
  it('سنة مقفلة: قيد الإقفال (وعكسه عند إعادة الفتح) خارج الملخص، والافتتاحي والترحيل كما هما', () => {
    const closingLines = buildYearClosingLines(host(), FY).lines.map((l) => [l.accountCode, l.debit, l.credit] as [string, number, number])
    const closed = [...host(), entry(9, '2026-12-31', 'year_closing', closingLines)]
    const rep = buildFiscalYearReport(closed, FY, [9]) // سنة مقفلة: المعرفات تُمرر كما يفعل GeneralSettingsPage
    expect([rep.totalRevenueMinor, rep.totalExpenseMinor, rep.netProfitMinor]).toEqual([100000, 60000, 40000])
    expect([rep.openingRevenueMinor, rep.openingExpenseMinor, rep.closingTransferMinor]).toEqual([20000, 50000, 10000])
    expect(row(rep, '4101')).toBeUndefined()
    expect(row(rep, '3102')?.closingMinor).toBe(-10000)
    // إعادة الفتح تعكس قيد الإقفال بتاريخ آخر يوم في السنة (كما في reopenFiscalYear) — داخل السنة فتُحسب في الصفوف
    const reopened = [...closed, entry(10, '2026-12-31', 'reversal', closingLines.map(([c, d, cr]) => [c, cr, d] as [string, number, number]), 9)]
    const rep2 = buildFiscalYearReport(reopened, FY, [9])
    expect(rep2.netProfitMinor).toBe(40000)
    expect(row(rep2, '3102')).toBeUndefined()
    expect(row(rep2, '4101')?.movementMinor).toBe(-100000)
  })
  it('بلا افتتاحي: الملخص والترحيل كما كانت حرفياً (= قائمة الدخل)', () => {
    const journal = host().slice(3)
    const rep = buildFiscalYearReport(journal, FY)
    expect([rep.netProfitMinor, rep.openingRevenueMinor, rep.openingExpenseMinor, rep.closingTransferMinor]).toEqual([40000, 0, 0, 40000])
    expect(rep.netProfitMinor).toBe(incomeStatement(journal as never, YEAR).netProfitMinor)
  })
})
