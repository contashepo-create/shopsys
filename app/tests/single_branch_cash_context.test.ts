import { afterEach, expect, it } from 'vitest'
import { getEffectiveActiveBranch, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
const original = useRawDataStore.getState(), app = useAppStore.getState()
const main = { id: 1, nameAr: 'الرئيسي', isMain: true, warehouseId: 1, treasuryCode: '1101', active: true, customModulesMode: 'all', enabledModules: [] } as const
const other = { ...main, id: 2, nameAr: 'الفرعي', isMain: false, treasuryCode: '1102' }
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })
it('الفرع الرئيسي الوحيد يحدد تلقائياً للمالك ويُسجّل سند الصرف عليه', () => {
  useAppStore.setState({ setup: { ...app.setup, allowNegativeTreasury: true }, fiscalYears: [] })
  useRawDataStore.setState({ ...original, branches: [main] as never, activeBranchId: null, currentUserId: null, journal: [], vouchers: [] })
  const state = useRawDataStore.getState()
  expect(getEffectiveActiveBranch(state)?.id).toBe(1)
  const voucher = state.postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '5108', amountMinor: 100, description: 'مصروف' })
  expect((useRawDataStore.getState().vouchers.find(v => v.id === voucher.id) as { branchId?: number } | undefined)?.branchId).toBe(1)
  expect(useRawDataStore.getState().journal[0].branchId).toBe(1)
})
it('فرع المستخدم الفرعي المربوط لا يستبدل بالرئيسي، والمفقود أو الشامل لا يخمّن', () => {
  useRawDataStore.setState({ ...original, branches: [main, other] as never, activeBranchId: null, currentUserId: 5, appUsers: [{ id: 5, nameAr: 'موظف', roleId: 'cashier', pinHash: '', active: true, branchId: 2 }] as never })
  expect(getEffectiveActiveBranch(useRawDataStore.getState())?.id).toBe(2)
  useRawDataStore.setState({ branches: [main] as never })
  expect(getEffectiveActiveBranch(useRawDataStore.getState())).toBeNull()
  useRawDataStore.setState({ branches: [main, other] as never, currentUserId: null })
  expect(getEffectiveActiveBranch(useRawDataStore.getState())).toBeNull()
})
