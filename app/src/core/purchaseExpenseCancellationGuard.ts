import type { JournalEntry } from './ledger.ts'

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => sameValue(value, b[index]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>
  const keys = Object.keys(left).filter(key => left[key] !== undefined).sort()
  const other = Object.keys(right).filter(key => right[key] !== undefined).sort()
  return keys.length === other.length && keys.every((key, index) => key === other[index] && sameValue(left[key], right[key]))
}

/**
 * An expense cancellation is evidence in an immutable journal entry, not a
 * deletion of the original invoice or payable. Only a fully unpaid, exempt
 * period expense owed to an independent party is currently supported.
 * Validate the whole evidence graph on writes, merges, sync and restore.
 */
export function assertPurchaseExpenseCancellationsSafe(snapshot: Record<string, unknown>): void {
  const journal = snapshot.journal
  if (!Array.isArray(journal)) return // legacy state without a journal
  const cancellations = (journal as JournalEntry[]).filter(entry => entry?.sourceType === 'purchase_expense_cancel' || entry?.purchaseExpenseCancellation != null)
  if (!cancellations.length) return
  const fail = (): never => { throw new Error('إثبات إلغاء مصروف الشراء أو الاستحقاق المرتبط غير متطابق — يلزم المراجعة') }
  if (!Array.isArray(snapshot.purchases) || !Array.isArray(snapshot.purchaseExpensePayables) || !Array.isArray(snapshot.vouchers)) fail()
  const purchases = snapshot.purchases as Record<string, unknown>[]
  const payables = snapshot.purchaseExpensePayables as Record<string, unknown>[]
  const vouchers = snapshot.vouchers as Record<string, unknown>[]
  const seen = new Set<number>()
  for (const entry of cancellations) {
    const proof = entry.purchaseExpenseCancellation
    const id = entry.sourceId
    if (entry.sourceType !== 'purchase_expense_cancel' || !proof || !Number.isSafeInteger(id) || (id as number) <= 0 || seen.has(id as number) || entry.reversedByEntryId != null || entry.reversesEntryId != null) fail()
    seen.add(id as number)
    if (!Number.isSafeInteger(proof!.purchaseId) || !Number.isSafeInteger(proof!.expenseIndex) || proof!.expenseIndex < 0 || !Number.isSafeInteger(proof!.originEntryId) || typeof proof!.evidenceReference !== 'string' || !proof!.evidenceReference.trim() || typeof proof!.reason !== 'string' || !proof!.reason.trim()) fail()
    const payableMatches = payables.filter(row => row?.id === id)
    const purchaseMatches = purchases.filter(row => row?.id === proof!.purchaseId)
    if (payableMatches.length !== 1 || purchaseMatches.length !== 1) fail()
    const payable = payableMatches[0], purchase = purchaseMatches[0]
    if (!sameValue(payable, proof!.payableSnapshot) || payable.purchaseId !== purchase.id || payable.expenseIndex !== proof!.expenseIndex || payable.paidMinor !== 0 || payable.status !== 'open' || !Array.isArray(payable.settlementEntryIds) || payable.settlementEntryIds.length || payable.vehicleId != null || payable.vehicleCostEntryId != null) fail()
    if (vouchers.some(row => row?.purchaseExpensePayableId === id)) fail()
    if (!Array.isArray(purchase.expenses) || purchase.projectId != null || purchase.fx != null || purchase.journalEntryId !== proof!.originEntryId) fail()
    const expense = (purchase.expenses as Record<string, unknown>[])[proof!.expenseIndex]
    if (!expense || !sameValue(expense, proof!.expenseSnapshot) || expense.paidBy !== 'payable' || expense.costTreatment !== 'period' || (expense.taxTreatment ?? 'exempt') !== 'exempt' || expense.late || expense.vehicleId != null || expense.costCenterId != null || typeof expense.nameAr !== 'string' || typeof expense.beneficiaryName !== 'string' || !expense.beneficiaryName.trim()) fail()
    const amount = expense.amountMinor
    const expenseAccount = expense.accountCode ?? '5108'
    const payableAccount = expense.payableAccountCode ?? '2117'
    if (!Number.isSafeInteger(amount) || (amount as number) <= 0 || payable.amountMinor !== amount || payable.description !== expense.nameAr || payable.beneficiaryName !== (expense.beneficiaryName as string).trim() || payable.payableAccountCode !== payableAccount || expenseAccount !== '5108' || payableAccount !== '2117') fail()
    const origin = (journal as JournalEntry[]).filter(row => row?.id === proof!.originEntryId)
    if (origin.length !== 1 || origin[0].sourceType !== 'purchase' || origin[0].sourceId !== purchase.id || origin[0].reversedByEntryId != null || !Array.isArray(origin[0].lines) || (origin[0].branchId ?? null) !== (entry.branchId ?? null)) fail()
    const label = `${expense.nameAr} — ${expense.beneficiaryName}`
    const expenseLines = origin[0].lines.filter(line => line.accountCode === expenseAccount && line.debit === amount && line.credit === 0 && line.note === `مصروف داخلي — ${label}` && line.costCenterId == null)
    const payableLines = origin[0].lines.filter(line => line.accountCode === payableAccount && line.debit === 0 && line.credit === amount && line.note === `مصروف مستحق — ${label}`)
    if (expenseLines.length !== 1 || payableLines.length !== 1) fail()
    if (!Array.isArray(entry.lines) || entry.lines.length !== 2 || entry.lines[0].accountCode !== payableAccount || entry.lines[0].debit !== amount || entry.lines[0].credit !== 0 || entry.lines[1].accountCode !== expenseAccount || entry.lines[1].debit !== 0 || entry.lines[1].credit !== amount || entry.lines.some(line => line.costCenterId != null || line.partyId != null || line.partyKind != null)) fail()
  }
}
