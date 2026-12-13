/**
 * 1.0.83 (د4) — نواة IFRS 15/9: مصفوفة المخصص · قيود التعديل والتخفيض · العقد الضعيف · تكاليف العقود والطفو.
 */
import { describe, expect, it } from 'vitest'
import {
  CAPITALIZABLE_EXPENSE_ACCOUNTS, IFRS_ACCOUNTS, amortizationDueMinor, buildBadDebtWriteOffLines, buildContractCostAmortizationLines,
  buildContractCostCapitalizationLines, buildContractCostWriteOffLines, buildEclAdjustmentLines, buildOnerousProvisionLines, debtAgeDays, eclAdjustmentMinor,
  eclRequiredMinor, eclShareForDebts, onerousPosition, openDebtsFromStatement, pickOldestDebts, revenueBasedDueMinor, straightLineDueMinor, validateEclRates, type EclRates,
  expectedOutputVatMinor,
} from '../src/core/ifrsProvisions.ts'
import { STANDARD_COA, accountBalance } from '../src/core/ledger.ts'
import { agingFromStatement, type StatementRow } from '../src/core/statements.ts'
import { assertIfrsHistoryPreserved } from '../src/core/ifrsHistoryGuard.ts'

const rates: EclRates = { current: 1, d31_60: 5, d61_90: 20, over90: 50 }
const buckets = (currentMinor: number, d31_60Minor = 0, d61_90Minor = 0, over90Minor = 0) => ({ currentMinor, d31_60Minor, d61_90Minor, over90Minor, totalMinor: currentMinor + d31_60Minor + d61_90Minor + over90Minor })

describe('شجرة الحسابات المعتمدة (د4)', () => {
  it('الحسابات الستة موجودة بمجموعاتها الصحيحة وقابلة للترحيل', () => {
    const expectAccount = (code: string, root: string, parent: string) => {
      const account = STANDARD_COA.find((row) => row.code === code)
      expect(account, code).toMatchObject({ rootType: root, parentCode: parent, isPostable: true })
    }
    expectAccount(IFRS_ACCOUNTS.costToObtain, 'assets', '11'); expectAccount(IFRS_ACCOUNTS.costToFulfil, 'assets', '11')
    expectAccount(IFRS_ACCOUNTS.creditLossProvision, 'assets', '11'); expectAccount(IFRS_ACCOUNTS.onerousProvision, 'liabilities', '2')
    expectAccount(IFRS_ACCOUNTS.creditLossExpense, 'expenses', '5'); expectAccount(IFRS_ACCOUNTS.onerousExpense, 'expenses', '5')
    expect(new Set(STANDARD_COA.map((row) => row.code)).size).toBe(STANDARD_COA.length)
  })
  it('المخصص عكس أصل: رصيده الدائن يظهر سالبًا في الأصول فيُطرح من مجاميعها تلقائيًا', () => {
    expect(accountBalance('assets', 0, 3_000)).toBe(-3_000)
  })
})

describe('المخصص الائتماني المتوقع (IFRS 9)', () => {
  it('النسب أعداد صحيحة 0–100 لكل شريحة؛ لا تُقبل الأجزاء أو السالب أو الناقص', () => {
    expect(validateEclRates(rates)).toBe(true)
    for (const bad of [null, {}, { ...rates, current: 2.5 }, { ...rates, over90: 101 }, { ...rates, d31_60: -1 }, { ...rates, d61_90: '20' }]) expect(validateEclRates(bad)).toBe(false)
  })
  it('المطلوب = Σ(الشريحة × النسبة) بالقرش لكل شريحة', () => {
    expect(eclRequiredMinor(buckets(10_000, 10_000, 5_000, 2_000), rates)).toBe(100 + 500 + 1_000 + 1_000)
    expect(eclRequiredMinor(buckets(999), rates)).toBe(10) // round(9.99)
    expect(eclRequiredMinor(buckets(0), rates)).toBe(0)
  })
  it('التعديل = المطلوب − القائم: زيادة أو عكس، وصفر بلا قيد', () => {
    expect(eclAdjustmentMinor(2_600, 1_000)).toBe(1_600); expect(eclAdjustmentMinor(800, 1_000)).toBe(-200); expect(eclAdjustmentMinor(500, 500)).toBe(0)
    expect(() => eclAdjustmentMinor(-1, 0)).toThrow('غير صالحة')
    expect(buildEclAdjustmentLines(1_600).map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['5121', 1600, 0], ['1199', 0, 1600]])
    expect(buildEclAdjustmentLines(-200).map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['1199', 200, 0], ['5121', 0, 200]])
    expect(() => buildEclAdjustmentLines(0)).toThrow('لا تعديل')
  })
  it('الديون القائمة بنفس تخصيص FIFO لأعمار الكشف، وأعمارها تطابق شرائح المحرك', () => {
    const rows: StatementRow[] = [
      { date: '2026-01-10', docLabel: 'فاتورة أ', operationMinor: 1_000, debitMinor: 1_000, creditMinor: 0 },
      { date: '2026-02-20', docLabel: 'فاتورة ب', operationMinor: 2_000, debitMinor: 2_000, creditMinor: 0 },
      { date: '2026-03-01', docLabel: 'سند قبض', operationMinor: 1_500, debitMinor: 0, creditMinor: 1_500 },
    ] as StatementRow[]
    const debts = openDebtsFromStatement(rows)
    expect(debts).toEqual([{ date: '2026-02-20', remaining: 1_500 }])
    const aging = agingFromStatement(rows, '2026-05-01')
    expect(aging.totalMinor).toBe(1_500); expect(aging.d31_60Minor + aging.d61_90Minor + aging.over90Minor).toBe(1_500)
    expect(debtAgeDays('0000-00-00', '2026-05-01')).toBe(999); expect(debtAgeDays('2026-04-01', '2026-05-01')).toBe(30); expect(debtAgeDays('2026-06-01', '2026-05-01')).toBe(0)
  })
  it('التخفيض يستهلك الأقدم أولًا ويرفض تجاوز القائم', () => {
    const debts = [{ date: '2026-01-01', remaining: 300 }, { date: '2026-03-01', remaining: 900 }]
    expect(pickOldestDebts(debts, 1_000)).toEqual([{ date: '2026-01-01', remaining: 300 }, { date: '2026-03-01', remaining: 700 }])
    expect(() => pickOldestDebts(debts, 1_201)).toThrow('يتجاوز')
  })
  it('نصيب المخصص للتخفيض = Σ(كل دين × نسبة شريحته) بحدود الرصيد، ولا يُحسب بلا نسب', () => {
    const picked = [{ date: '2026-01-01', remaining: 300 }, { date: '2026-03-01', remaining: 700 }]
    // 2026-05-01: الأول +90 (50٪ = 150) · الثاني 61–90 (20٪ = 140) ⇒ 290
    expect(eclShareForDebts(picked, '2026-05-01', rates, 10_000)).toBe(290)
    expect(eclShareForDebts(picked, '2026-05-01', rates, 100)).toBe(100)
    expect(() => eclShareForDebts(picked, '2026-05-01', { ...rates, over90: NaN }, 10_000)).toThrow('غير محددة')
  })
  it('قيد التخفيض: 1199 بال نصيب · 5121 بالباقي · 1104 دائنًا بالإجمالي؛ والسطور الصفرية تُحذف', () => {
    expect(buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 290 }).map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['1199', 290, 0], ['5121', 710, 0], ['1104', 0, 1000]])
    expect(buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 1_000 }).map((l) => l.accountCode)).toEqual(['1199', '1104'])
    expect(buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 0 }).map((l) => l.accountCode)).toEqual(['5121', '1104'])
    expect(() => buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 1_001 })).toThrow('غير صالح')
  })
  it('بند ضريبة تخفيض الدين المعدوم: مع إشعار دائن — 2102 مدينًا بالضريبة والمخصص بحدود الخسارة الصافية', () => {
    // 20,000 إجمالي منها 2,609 ضريبة: المخصص المحسوب 12,000 يكفي لتغطية الصافي 17,391 ⇒ يُستعمل كاملًا
    expect(buildBadDebtWriteOffLines({ amountMinor: 20_000, provisionShareMinor: 12_000, outputVatReversedMinor: 2_609 }).map((l) => [l.accountCode, l.debit, l.credit]))
      .toEqual([['1199', 12_000, 0], ['2102', 2_609, 0], ['5121', 5_391, 0], ['1104', 0, 20_000]])
    // مخصص بنسبة 100% من الإجمالي: يُستعمل بحدود الخسارة الصافية (لا سطر مصروف سالب) — والفائض يُعكسه تعديل المخصص
    expect(buildBadDebtWriteOffLines({ amountMinor: 20_000, provisionShareMinor: 20_000, outputVatReversedMinor: 2_609 }).map((l) => [l.accountCode, l.debit, l.credit]))
      .toEqual([['1199', 17_391, 0], ['2102', 2_609, 0], ['1104', 0, 20_000]])
    expect(buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 0, outputVatReversedMinor: 130 }).map((l) => l.accountCode)).toEqual(['2102', '5121', '1104'])
    expect(() => buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 0, outputVatReversedMinor: 1_000 })).toThrow(/أقل من مبلغ التخفيض/)
    expect(() => buildBadDebtWriteOffLines({ amountMinor: 1_000, provisionShareMinor: 0, outputVatReversedMinor: -1 })).toThrow(/أقل من مبلغ التخفيض/)
    // التلميح: الضريبة المتوقعة بسعر النشاط من مبلغ شامل — ولا تُفترض عند سعر صفر
    expect(expectedOutputVatMinor(20_000, 15)).toBe(2_609)
    expect(expectedOutputVatMinor(20_000, 0)).toBe(0)
    expect(expectedOutputVatMinor(0, 15)).toBe(0)
  })
})

describe('خسارة العقد الضعيف (IFRS 15 §59–65)', () => {
  it('الخسارة = max(0, التكلفة − الإيراد)؛ الحركة = الخسارة − المخصص القائم (زيادة أو عكس أو صفر)', () => {
    expect(onerousPosition({ expectedRevenueMinor: 100_000, expectedCostMinor: 130_000, provisionMinor: 0 })).toEqual({ lossMinor: 30_000, movementMinor: 30_000 })
    expect(onerousPosition({ expectedRevenueMinor: 100_000, expectedCostMinor: 130_000, provisionMinor: 45_000 })).toEqual({ lossMinor: 30_000, movementMinor: -15_000 })
    expect(onerousPosition({ expectedRevenueMinor: 100_000, expectedCostMinor: 90_000, provisionMinor: 0 })).toEqual({ lossMinor: 0, movementMinor: 0 })
    expect(() => onerousPosition({ expectedRevenueMinor: 100_000, expectedCostMinor: -1, provisionMinor: 0 })).toThrow('غير صالحة')
    expect(buildOnerousProvisionLines(30_000, 'برج').map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['5122', 30000, 0], ['2119', 0, 30000]])
    expect(buildOnerousProvisionLines(-15_000, 'برج').map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['2119', 15000, 0], ['5122', 0, 15000]])
    expect(() => buildOnerousProvisionLines(0, 'برج')).toThrow('لا تغيير')
  })
})

describe('تكاليف الحصول/الوفاء (IFRS 15 §91–104)', () => {
  it('الرأسمالة: الأصل مدينًا والمصروف الأصلي دائنًا — فقط لمصروف قابل من القائمة', () => {
    expect([...CAPITALIZABLE_EXPENSE_ACCOUNTS]).toContain('5113'); expect(CAPITALIZABLE_EXPENSE_ACCOUNTS.has('5102')).toBe(false)
    expect(buildContractCostCapitalizationLines({ kind: 'obtain', amountMinor: 2_000, expenseAccountCode: '5113' }).map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['1115', 2000, 0], ['5113', 0, 2000]])
    expect(buildContractCostCapitalizationLines({ kind: 'fulfil', amountMinor: 2_000, expenseAccountCode: '5110' })[0].accountCode).toBe('1116')
    expect(() => buildContractCostCapitalizationLines({ kind: 'obtain', amountMinor: 2_000, expenseAccountCode: '5102' })).toThrow('ليس من المصروفات')
  })
  it('الطفو خطًا مستقيمًا بالأيام الشاملة، بحدود المبلغ، وصفر قبل البداية', () => {
    expect(straightLineDueMinor({ amountMinor: 12_000, startDate: '2026-01-01', endDate: '2026-12-31', asOf: '2026-01-31' })).toBe(1_019) // 31/365 = 1019.18
    expect(straightLineDueMinor({ amountMinor: 12_000, startDate: '2026-01-01', endDate: '2026-12-31', asOf: '2027-05-01' })).toBe(12_000)
    expect(straightLineDueMinor({ amountMinor: 12_000, startDate: '2026-03-01', endDate: '2026-12-31', asOf: '2026-01-31' })).toBe(0)
    expect(() => straightLineDueMinor({ amountMinor: 12_000, startDate: '2026-12-31', endDate: '2026-01-01', asOf: '2026-06-01' })).toThrow('مدة العقد')
  })
  it('الطفو بنسبة الإيراد المعترف به بحدود المبلغ، ورفض أساس بلا إيراد عقد', () => {
    expect(revenueBasedDueMinor({ amountMinor: 10_000, recognizedRevenueMinor: 25_000, contractRevenueMinor: 100_000 })).toBe(2_500)
    expect(revenueBasedDueMinor({ amountMinor: 10_000, recognizedRevenueMinor: 150_000, contractRevenueMinor: 100_000 })).toBe(10_000)
    expect(() => revenueBasedDueMinor({ amountMinor: 10_000, recognizedRevenueMinor: 1, contractRevenueMinor: 0 })).toThrow('أساس إيراد')
  })
  it('المستحق هذا الشهر = التراكمي − المطفأ، بحدود المتبقي بعد الإعدام', () => {
    expect(amortizationDueMinor(1_600, { amountMinor: 12_000, amortizedMinor: 1_000, writtenOffMinor: 0 })).toBe(600)
    expect(amortizationDueMinor(20_000, { amountMinor: 12_000, amortizedMinor: 10_000, writtenOffMinor: 1_500 })).toBe(500)
    expect(amortizationDueMinor(800, { amountMinor: 12_000, amortizedMinor: 1_000, writtenOffMinor: 0 })).toBe(0)
  })
  it('قيد الطفو يعيد للمصروف الأصلي؛ وإعدام العقد الخاسر يذهب إلى 5122', () => {
    expect(buildContractCostAmortizationLines({ kind: 'fulfil', amountMinor: 600, expenseAccountCode: '5110' }).map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['5110', 600, 0], ['1116', 0, 600]])
    expect(buildContractCostWriteOffLines({ kind: 'obtain', amountMinor: 1_500 }).map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['5122', 1500, 0], ['1115', 0, 1500]])
    expect(() => buildContractCostAmortizationLines({ kind: 'obtain', amountMinor: 0, expenseAccountCode: '5113' })).toThrow('غير صالح')
  })
})

describe('حارس تاريخ حركات IFRS عند الدمج والحفظ (1.0.83)', () => {
  const ecl = { id: 1, number: 'ECL-0001', date: '2026-12-10', asOf: '2026-12-10', rates: { current: 1, d31_60: 5, d61_90: 20, over90: 50 }, buckets: { currentMinor: 1000, d31_60Minor: 0, d61_90Minor: 0, over90Minor: 0, totalMinor: 1000 }, requiredMinor: 10, previousMinor: 0, adjustmentMinor: 10, journalEntryId: 1, note: '', approvedBy: 'a', requestedBy: 'a', createdAt: 'x' }
  const bd = { id: 1, number: 'BDW-0001', customerId: 3, date: '2026-12-10', amountMinor: 500, provisionShareMinor: 50, expenseMinor: 450, reason: 'r', evidenceReference: 'e', allocations: [{ docKey: 'sale:1', appliedMinor: 500 }], journalEntryId: 2, approvedBy: 'a', requestedBy: 'a', createdAt: 'x' }
  const asset = { id: 1, number: 'CCA-0001', kind: 'fulfil', projectId: 7, date: '2026-10-01', sourceEntryId: 9, expenseAccountCode: '5110', amountMinor: 12000, amortization: 'straight_line', startDate: '2026-10-01', endDate: '2027-09-30', amortizedMinor: 0, writtenOffMinor: 0, journalEntryId: 3, status: 'active', notes: '', amortizations: [], writeOffs: [], approvedBy: 'a', requestedBy: 'a', createdAt: 'x' }
  const current = { eclAdjustments: [ecl], badDebtWriteOffs: [bd], contractCostAssets: [asset], onerousEstimates: [] }

  it('اللقطة المطابقة تمر؛ وإضافة حركة طفو بأصل ثابت تمر', () => {
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [asset] })).not.toThrow()
    const moved = { ...asset, amortizedMinor: 1019, amortizations: [{ id: 1, date: '2026-11-01', amountMinor: 1019, journalEntryId: 20, basis: 'خط مستقيم' }] }
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [moved] })).not.toThrow()
  })
  it('إسقاط أو تغيير مستند موثق (تعديل مخصص · تخفيض دين · تقدير) مرفوض', () => {
    expect(() => assertIfrsHistoryPreserved(current, { ...current, eclAdjustments: [] })).toThrow(/تسقط أو تغيّر/)
    expect(() => assertIfrsHistoryPreserved(current, { ...current, badDebtWriteOffs: [{ ...bd, amountMinor: 400 }] })).toThrow(/تسقط أو تغيّر/)
    expect(() => assertIfrsHistoryPreserved(current, { ...current, onerousEstimates: [{ id: 1 }] })).not.toThrow()
  })
  it('أصل تكلفة العقد: أصله لا يتغير، والمطفأ لا ينقص، وحركة الطفو لا تُحذف ولا تُعدل', () => {
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [{ ...asset, amountMinor: 13000 }] })).toThrow(/تغيّر أصل تكلفة عقد/)
    const moved = { ...asset, amortizedMinor: 1019, amortizations: [{ id: 1, date: '2026-11-01', amountMinor: 1019, journalEntryId: 20, basis: 'b' }] }
    const after = { ...current, contractCostAssets: [moved] }
    expect(() => assertIfrsHistoryPreserved(after, { ...after, contractCostAssets: [asset] })).toThrow(/تُنقص/)
    expect(() => assertIfrsHistoryPreserved(after, { ...after, contractCostAssets: [{ ...moved, amortizations: [] }] })).toThrow(/تحذف حركة طفو/)
    expect(() => assertIfrsHistoryPreserved(after, { ...after, contractCostAssets: [{ ...moved, amortizations: [{ ...moved.amortizations[0], amountMinor: 1000 }] }] })).toThrow(/تغيّر حركة طفو/)
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [] })).toThrow(/تسقط أصل تكلفة عقد/)
  })
  it('الحالة تتبع المبالغ: مطفأ بالكامل بعد آخر طفو، وإلغاء الرأسمالة فقط قبل أي طفو', () => {
    const done = { ...asset, amortizedMinor: 12000, status: 'fully_amortized', amortizations: [{ id: 1, date: '2026-11-01', amountMinor: 12000, journalEntryId: 20, basis: 'b' }] }
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [done] })).not.toThrow()
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [{ ...done, status: 'active' }] })).toThrow(/الحالة لا تتبع/)
    expect(() => assertIfrsHistoryPreserved(current, { ...current, contractCostAssets: [{ ...asset, status: 'reversed' }] })).not.toThrow()
    const moved = { ...asset, amortizedMinor: 1019, amortizations: [{ id: 1, date: '2026-11-01', amountMinor: 1019, journalEntryId: 20, basis: 'b' }] }
    const after = { ...current, contractCostAssets: [moved] }
    expect(() => assertIfrsHistoryPreserved(after, { ...after, contractCostAssets: [{ ...moved, status: 'reversed' }] })).toThrow(/الحالة لا تتبع/)
  })
})
