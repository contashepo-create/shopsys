import { expect, it } from 'vitest'
import { activityRevenueRows } from '../src/core/reports.ts'
import { costCenterBudgetReport, expenseDetails, expensesSummary, journalExpensesByCostCenter } from '../src/core/expenseReports.ts'
import type { JournalEntry } from '../src/core/ledger.ts'

const entry = (id: number, sourceType: JournalEntry['sourceType'], lines: JournalEntry['lines'], reversesEntryId: number | null = null): JournalEntry => ({ id, entryNumber: id, date: '2026-12-31', sourceType, sourceId: null, lines, reversesEntryId, reversedByEntryId: null, description: '', createdAt: '2026-12-31', createdBy: 'test' })
const period = { from: '2026-01-01', to: '2026-12-31' }
it('لا تعكس قيود الإقفال وعواكسها أداء الإيراد والمصروف وتُحترم القيود المستثناة صراحة', () => {
  const journal = [
    entry(1, 'manual', [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }]),
    entry(2, 'manual', [{ accountCode: '5101', debit: 40, credit: 0, costCenterId: 1 }, { accountCode: '1101', debit: 0, credit: 40 }]),
    entry(3, 'year_closing', [{ accountCode: '4101', debit: 100, credit: 0 }, { accountCode: '5101', debit: 0, credit: 40, costCenterId: 1 }, { accountCode: '3102', debit: 0, credit: 60 }]),
    entry(4, 'reversal', [{ accountCode: '4101', debit: 0, credit: 100 }, { accountCode: '5101', debit: 40, credit: 0, costCenterId: 1 }, { accountCode: '3102', debit: 60, credit: 0 }], 3),
    entry(5, 'reversal', [{ accountCode: '4101', debit: 100, credit: 0 }, { accountCode: '5101', debit: 0, credit: 40, costCenterId: 1 }, { accountCode: '3102', debit: 0, credit: 60 }], 4),
  ]
  expect(activityRevenueRows(journal, period).totalMinor).toBe(100)
  expect(activityRevenueRows(journal, period, { excludeEntryIds: new Set([1]) }).totalMinor).toBe(0)
  expect(expensesSummary(journal, period, code => code, new Set()).grandTotalMinor).toBe(40)
  expect(expenseDetails(journal, period, new Set()).totalMinor).toBe(40)
  expect(journalExpensesByCostCenter(journal, period, new Set()).totalMinor).toBe(40)
  const budgets = [{ id: 1, costCenterId: 1, from: period.from, to: period.to, amountMinor: 100 }]
  expect(costCenterBudgetReport(budgets as never, journal, period, new Set())[0].actualMinor).toBe(40)
})
