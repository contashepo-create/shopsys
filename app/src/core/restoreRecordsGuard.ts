/** منع إسقاط هويات السجلات الأساسية عند الاستعادة؛ ليس فحصاً لصحة محتواها. */
const GROUPS = ['branches', 'customers', 'suppliers', 'projects', 'items', 'warehouses', 'sales', 'purchases', 'saleReturns', 'purchaseReturns', 'stockMoves', 'vouchers'] as const

type Snapshot = Record<string, unknown>
function identities(state: Snapshot, group: typeof GROUPS[number]): Set<number> {
  const value = state[group]
  // المجموعات التي لم توجد في إصدار قديم تعادل مجموعة فارغة، لا البيانات غير الصالحة.
  if (value === undefined) return new Set()
  if (!Array.isArray(value)) throw new Error(`مجموعة ${group} في الاستعادة غير صالحة`)
  const result = new Set<number>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`سجل ${group} في الاستعادة غير صالح`)
    const id = (entry as { id?: unknown }).id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || result.has(id)) throw new Error(`معرف ${group} في الاستعادة غير صالح أو مكرر`)
    result.add(id)
  }
  return result
}

export function assertRestoreRecordsPreserved(current: Snapshot, incoming: Snapshot): void {
  for (const group of GROUPS) {
    const oldIds = identities(current, group), newIds = identities(incoming, group)
    for (const id of oldIds) if (!newIds.has(id)) throw new Error(`النسخة تسقط سجلاً محلياً من ${group} #${id} — لم تُستعد البيانات`)
  }
}
