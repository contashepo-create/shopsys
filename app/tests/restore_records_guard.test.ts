import { describe, expect, it } from 'vitest'
import { assertRestoreRecordsPreserved } from '../src/core/restoreRecordsGuard.ts'

const groups = ['branches', 'customers', 'suppliers', 'projects', 'items', 'warehouses', 'sales', 'purchases', 'saleReturns', 'purchaseReturns', 'stockMoves', 'vouchers']
describe('حماية السجلات الأساسية من الإسقاط في الاستعادة', () => {
  it.each(groups)('يرفض إسقاط سجل من %s', group => {
    expect(() => assertRestoreRecordsPreserved({ [group]: [{ id: 1 }] }, { [group]: [] })).toThrow(/تسقط سجلاً/)
  })
  it('يقبل تغيير الترتيب وإضافة سجل وإصداراً قديماً لم يعرف مجموعة فارغة', () => {
    expect(() => assertRestoreRecordsPreserved({ customers: [{ id: 1 }, { id: 2 }] }, { customers: [{ id: 2 }, { id: 1 }, { id: 3 }] })).not.toThrow()
    expect(() => assertRestoreRecordsPreserved({}, {})).not.toThrow()
  })
  it.each([null, {}, [null], [{ id: 0 }], [{ id: 1 }, { id: 1 }], [{ id: '1' }]])('يرفض الشكل أو المعرّفات غير الواضحة %s', bad => {
    expect(() => assertRestoreRecordsPreserved({}, { customers: bad })).toThrow()
    expect(() => assertRestoreRecordsPreserved({ customers: bad }, {})).toThrow()
  })
})
