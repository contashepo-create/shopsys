import { describe, expect, it } from 'vitest'
import { buildProjectExpenseLedger, expenseSettlementOfEntry, projectCostCreditorLabel, projectExpenseLedgerExportRows, PROJECT_EXPENSE_LEDGER_HEADERS, type ProjectExpenseLedgerLookups } from '../src/core/projectExpenseLedger.ts'

describe('كشف مصروفات المشروع والتصدير', () => {
  it('يصدر المدفوع والآجل مرة واحدة للمستند متعدد البنود كي تبقى مجاميع Excel صحيحة', () => {
    const ledger = buildProjectExpenseLedger([{
      id: 12,
      date: '2026-10-23',
      kind: 'materials',
      description: 'شراء مواد',
      amountMinor: 3000,
      vatMinor: 0,
      grossMinor: 3000,
      payment: 'mixed',
      paidMinor: 1000,
      dueMinor: 2000,
      journalEntryId: 44,
      lines: [
        { description: 'أسمنت', kind: 'materials', qty: 1, unitPriceMinor: 1000, taxMode: 'none', vatPercent: 0, netMinor: 1000, vatMinor: 0, grossMinor: 1000 },
        { description: 'حديد', kind: 'materials', qty: 1, unitPriceMinor: 2000, taxMode: 'none', vatPercent: 0, netMinor: 2000, vatMinor: 0, grossMinor: 2000 },
      ],
    }], {
      supplierName: () => 'المورد',
      treasuryName: () => 'الخزينة',
      custodyLabel: () => 'عهدة',
      boqLabel: () => '',
      journalEntryNumber: () => 44,
    })

    const rows = projectExpenseLedgerExportRows(ledger.rows, 2)
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row[15])).toEqual([10, 0])
    expect(rows.map((row) => row[16])).toEqual([20, 0])
    expect((rows[0][15] as number) + (rows[1][15] as number)).toBe(10)
    expect((rows[0][16] as number) + (rows[1][16] as number)).toBe(20)
  })
})

describe('كشف مصروفات المشروع يقرأ السداد والضريبة من قيد الدفتر (الطبقة ⑥)', () => {
  const lookups = (entry?: { lines: { accountCode: string; debit: number; credit: number }[] }): ProjectExpenseLedgerLookups => ({
    supplierName: (id) => (id == null ? '—' : `مورد ${id}`),
    treasuryName: (code) => `خزينة ${code}`,
    custodyLabel: () => 'عهدة موظف',
    boqLabel: () => '',
    journalEntryNumber: () => 7,
    journalEntry: entry ? () => entry : undefined,
    payAccounts: ['1101', '1102'],
  })
  const thin = (id: number, amountMinor: number, source: 'purchase' | 'material_issue' | 'sub_certificate' | 'daily_work') => ({
    id, date: '2026-02-03', kind: 'materials' as const, description: 'مستند بلا بنود', amountMinor, payment: 'credit' as const, journalEntryId: 100 + id, source,
  })

  it('يصنّف الطرف الدائن للقيد: خزينة/عهدة مدفوع، 2101 آجل، 1103 مخزون، 2108/2112 محتجز، و2102 ضريبة', () => {
    const s = expenseSettlementOfEntry({ lines: [
      { accountCode: '5110', debit: 5_000_000, credit: 0 },
      { accountCode: '2101', debit: 0, credit: 4_700_000 },
      { accountCode: '2108', debit: 0, credit: 250_000 },
      { accountCode: '2112', debit: 0, credit: 50_000 },
    ] }, ['1101'])
    expect(s).toMatchObject({ vatMinor: 0, paidMinor: 0, dueMinor: 4_700_000, withheldMinor: 300_000, stockMinor: 0, otherMinor: 0, custodyPaidMinor: 0 })
    const p = expenseSettlementOfEntry({ lines: [
      { accountCode: '5110', debit: 2_000_000, credit: 0 },
      { accountCode: '2102', debit: 280_000, credit: 0 },
      { accountCode: '1101', debit: 0, credit: 1_000_000 },
      { accountCode: '1102', debit: 0, credit: 200_000 },
      { accountCode: '1108', debit: 0, credit: 80_000 },
      { accountCode: '2101', debit: 0, credit: 1_000_000 },
    ] }, ['1101', '1102'])
    expect(p).toMatchObject({ vatMinor: 280_000, paidMinor: 1_280_000, custodyPaidMinor: 80_000, dueMinor: 1_000_000, payAccountCodes: ['1101', '1102'] })
    const m = expenseSettlementOfEntry({ lines: [{ accountCode: '5110', debit: 1_000_000, credit: 0 }, { accountCode: '1103', debit: 0, credit: 1_000_000 }] })
    expect(m).toMatchObject({ paidMinor: 0, dueMinor: 0, stockMinor: 1_000_000 })
    // أي التزام 2xxx آخر (مصروف مستحق لجهة) آجل، ودائن خارج التصنيف يُكشف ولا يُبتلع
    expect(expenseSettlementOfEntry({ lines: [{ accountCode: '5110', debit: 10, credit: 0 }, { accountCode: '2999', debit: 0, credit: 10 }] })).toMatchObject({ dueMinor: 10, otherMinor: 0 })
    expect(expenseSettlementOfEntry({ lines: [{ accountCode: '5110', debit: 10, credit: 0 }, { accountCode: '1121', debit: 0, credit: 10 }] }).otherMinor).toBe(10)
  })

  it('المستند بلا بنود يأخذ ضريبته وسداده من قيده: فاتورة شراء مربوطة كانت «بدون ضريبة · آجل بالكامل»', () => {
    const entry = { lines: [
      { accountCode: '5110', debit: 2_000_000, credit: 0 }, { accountCode: '2102', debit: 280_000, credit: 0 },
      { accountCode: '1101', debit: 0, credit: 1_000_000 }, { accountCode: '2101', debit: 0, credit: 1_280_000 },
    ] }
    const ledger = buildProjectExpenseLedger([thin(1, 2_000_000, 'purchase')], lookups(entry))
    const row = ledger.rows[0]
    expect(row).toMatchObject({ netMinor: 2_000_000, vatMinor: 280_000, grossMinor: 2_280_000, docPaidMinor: 1_000_000, docDueMinor: 1_280_000, docWithheldMinor: 0, docStockMinor: 0 })
    expect(row.taxLabel).toBe('ضريبة مدخلات')
    expect(row.paymentSourceLabel).toBe('خزينة 1101 · آجل')
    // بلا قيد (مستدعٍ قديم): لقطة المستند كما كانت
    const snapshot = buildProjectExpenseLedger([thin(1, 2_000_000, 'purchase')], lookups()).rows[0]
    expect(snapshot).toMatchObject({ vatMinor: 0, grossMinor: 2_000_000, docPaidMinor: 0, docDueMinor: 2_000_000 })
    expect(snapshot.paymentSourceLabel).toBe('آجل بالكامل')
  })

  it('إذن الصرف «من المخزون» وشهادة الباطن «آجل + محتجز/مستقطع»، والتصدير يحمل العمودين مرة لكل مستند', () => {
    const issue = buildProjectExpenseLedger([thin(2, 1_000_000, 'material_issue')], lookups({ lines: [{ accountCode: '5110', debit: 1_000_000, credit: 0 }, { accountCode: '1103', debit: 0, credit: 1_000_000 }] }))
    expect(issue.rows[0]).toMatchObject({ docPaidMinor: 0, docDueMinor: 0, docStockMinor: 1_000_000 })
    expect(issue.rows[0].paymentSourceLabel).toContain('من المخزون')
    expect(issue.totals.stockMinor).toBe(1_000_000)
    const cert = buildProjectExpenseLedger([thin(3, 5_000_000, 'sub_certificate')], lookups({ lines: [
      { accountCode: '5110', debit: 5_000_000, credit: 0 }, { accountCode: '2101', debit: 0, credit: 4_700_000 },
      { accountCode: '2108', debit: 0, credit: 250_000 }, { accountCode: '2112', debit: 0, credit: 50_000 },
    ] }))
    expect(cert.rows[0]).toMatchObject({ docPaidMinor: 0, docDueMinor: 4_700_000, docWithheldMinor: 300_000 })
    expect(cert.rows[0].paymentSourceLabel).toBe('محتجز/مستقطع (2108/2112) · آجل')
    const [h] = projectExpenseLedgerExportRows(cert.rows, 2)
    expect(h).toHaveLength(PROJECT_EXPENSE_LEDGER_HEADERS.length)
    const withheldIdx = PROJECT_EXPENSE_LEDGER_HEADERS.indexOf('محتجز/مستقطع (2108/2112)')
    const stockIdx = PROJECT_EXPENSE_LEDGER_HEADERS.indexOf('من المخزون (1103)')
    expect([h[withheldIdx], h[stockIdx]]).toEqual([3000, 0])
    expect(PROJECT_EXPENSE_LEDGER_HEADERS.indexOf('الصافي (5110)')).toBe(11)
  })

  it('عكس التكلفة بالسالب (5110 دائن / 2117 مدين) والالتزامات الأخرى 2xxx آجل، والقيد المشترك نصيب المستند لقطته', () => {
    const rev = expenseSettlementOfEntry({ lines: [{ accountCode: '2117', debit: 300_000, credit: 0 }, { accountCode: '5110', debit: 0, credit: 300_000 }] })
    expect(rev).toMatchObject({ vatMinor: 0, paidMinor: 0, dueMinor: -300_000, withheldMinor: 0, stockMinor: 0, otherMinor: 0 })
    const otherLiability = expenseSettlementOfEntry({ lines: [
      { accountCode: '5110', debit: 2_300_000, credit: 0 }, { accountCode: '2102', debit: 280_000, credit: 0 },
      { accountCode: '1101', debit: 0, credit: 1_000_000 }, { accountCode: '2117', debit: 0, credit: 300_000 }, { accountCode: '2101', debit: 0, credit: 1_280_000 },
    ] }, ['1101'])
    expect(otherLiability).toMatchObject({ vatMinor: 280_000, paidMinor: 1_000_000, dueMinor: 1_580_000, otherMinor: 0 })
    const ledger = buildProjectExpenseLedger([{ ...thin(5, -300_000, 'purchase'), payment: 'credit' }], lookups({ lines: [{ accountCode: '2117', debit: 300_000, credit: 0 }, { accountCode: '5110', debit: 0, credit: 300_000 }] }))
    expect(ledger.rows[0]).toMatchObject({ netMinor: -300_000, vatMinor: 0, grossMinor: -300_000, docPaidMinor: 0, docDueMinor: -300_000 })
    expect(ledger.rows[0].paymentSourceLabel).toContain('عكس تكلفة')
    // قيد مشترك (تسوية أجور: 5110 280,000 لمشروعين + 5108 140,000): نصيب المستند 210,000 مدفوع نقدياً، لا 420,000
    const shared = buildProjectExpenseLedger([{ ...thin(6, 210_000, 'daily_work'), payment: 'cash' }], lookups({ lines: [
      { accountCode: '5110', debit: 280_000, credit: 0 }, { accountCode: '5108', debit: 140_000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 420_000 },
    ] }))
    expect(shared.rows[0]).toMatchObject({ netMinor: 210_000, grossMinor: 210_000, docPaidMinor: 210_000, docDueMinor: 0 })
    expect(shared.rows[0].paymentSourceLabel).toBe('خزينة 1101')
  })

  it('الجهة الدائنة من مصدر القيد: مورد فاتورة الشراء، ومقاول الباطن أو مورده المربوط', () => {
    const parties = {
      purchases: [{ id: 11, supplierId: 4 }, { id: 12, supplierId: 0 }],
      subContracts: [{ id: 1, supplierId: null, contractorName: 'مقاول المحارة' }, { id: 2, supplierId: 9, contractorName: 'مؤسسة السباكة' }],
      subCertificates: [{ id: 50, contractId: 1 }, { id: 51, contractId: 2 }, { id: 52, contractId: 2 }],
      supplierName: (id: number | null | undefined) => (id == null ? '—' : `مورد ${id}`),
    }
    expect(projectCostCreditorLabel({ sourceType: 'purchase', sourceId: 11 }, parties)).toBe('مورد 4')
    expect(projectCostCreditorLabel({ sourceType: 'purchase', sourceId: 12 }, parties)).toBe('شراء نقدي بلا مورد')
    expect(projectCostCreditorLabel({ sourceType: 'sub_certificate', sourceId: 50 }, parties)).toBe('مقاول المحارة')
    expect(projectCostCreditorLabel({ sourceType: 'sub_certificate', sourceId: 52 }, parties)).toBe('مورد 9')
    expect(projectCostCreditorLabel({ sourceType: 'project_cost', sourceId: 1 }, parties)).toBeUndefined()
    expect(projectCostCreditorLabel(undefined, parties)).toBeUndefined()
    // المستند الذي يحمل مورده يبقى أولى من القيد
    const ledger = buildProjectExpenseLedger([{ ...thin(4, 100, 'purchase'), supplierId: 3 }], { ...lookups(), creditorLabel: () => 'مورد من القيد' })
    expect(ledger.rows[0].supplierName).toBe('مورد 3')
    const fromEntry = buildProjectExpenseLedger([thin(4, 100, 'purchase')], { ...lookups(), creditorLabel: () => 'مورد من القيد' })
    expect(fromEntry.rows[0].supplierName).toBe('مورد من القيد')
  })
})
