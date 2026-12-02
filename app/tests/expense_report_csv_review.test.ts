import { expect, it } from 'vitest'
import { costCenterExpensesCsv, expenseSummaryCsv, expenseDetailsCsv, invoiceExpenseCategoriesCsv } from '../src/core/expenseReports.ts'

it('يحصن نصوص CSV من الصيغ ويوضح وحدة المبالغ وحدود التحليل دون تغيير القيم الرقمية السالبة', () => {
  const summary = expenseSummaryCsv([{ accountCode: '5101', accountName: ' =1+1', totalMinor: -100, txCount: 1, sharePercent: 0 }])
  expect(summary).toContain('وحدة صغرى')
  expect(summary).toContain('"\' =1+1"')
  expect(summary).toContain('"-100"')
  const details = expenseDetailsCsv([{ entryId: 1, entryNumber: 1, date: '2026-01-01', accountCode: '5101', sourceType: 'manual', description: '@SUM(1)', amountMinor: 1 }])
  expect(details).toContain('"\'@SUM(1)"')
  const center = costCenterExpensesCsv([{ projectId: 1, totalMinor: 100, paidMinor: 0, accruedMinor: 100, txCount: 1 }], () => '+formula')
  expect(center).toContain('دون تسويات لاحقة')
  expect(center).toContain('"\'+formula"')
  const category = invoiceExpenseCategoriesCsv([{ label: '-formula', accountCode: '5101', totalMinor: 100, paidMinor: 0, accruedMinor: 100, taxMinor: 0, txCount: 1, costCenterCount: 0 }])
  expect(category).toContain('دون تسويات لاحقة')
  expect(category).toContain('"\'-formula"')
})
