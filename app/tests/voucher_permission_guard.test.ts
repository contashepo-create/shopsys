import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '../src/data/repo.ts'

/**
 * مراجعة ممنهجة (2026-12-16): `postVoucher` كان بلا حارس صلاحية عام (فحصه الداخلي لمسار سداد
 * قسائم الرواتب فقط) — فحص سلوكي أثبت أن كاشيرًا يصدر سند قبض من المخزن. الآن الحارس المركزي
 * يغلّفه بـ`acc.vouchers`: الكاشير مرفوض، والمحاسب/مدير الفرع/جلسة المالك مسموحون.
 */
const original = useDataStore.getState()
const S = () => useDataStore.getState()
const receipt = { kind: 'receipt' as const, treasury: '1101', counterAccountCode: '3101', amountMinor: 1_000, description: 'سند اختبار' }

function loginAs(nameAr: string, roleId: string): void {
  S().addAppUser({ nameAr, roleId: roleId as never, pinHash: 'a'.repeat(64), employeeId: null, phone: '', email: '', mustChangePin: false, initialPin: null } as never)
  const user = S().appUsers.find((u) => u.nameAr === nameAr)!
  useDataStore.setState({ ...S(), currentUserId: user.id } as never)
}

beforeEach(() => { useDataStore.setState(original); useDataStore.setState({ ...original, ownerPinHash: 'owner-hash' } as never) })
afterEach(() => useDataStore.setState(original))

describe('postVoucher محرس مركزيًا بـacc.vouchers', () => {
  it('الكاشير (sales.* فقط) لا يصدر سند قبض — بلا أثر في اليومية', () => {
    loginAs('كاشير السند', 'cashier')
    const before = S().journal.length
    expect(() => S().postVoucher(receipt)).toThrow(/صلاحية/)
    expect(S().journal).toHaveLength(before)
    expect(S().vouchers).toHaveLength(0)
  })

  it('المحاسب ومدير الفرع يصدران السند ويُرحَّل قيده', () => {
    loginAs('محاسب السند', 'accountant')
    const v = S().postVoucher(receipt)
    expect(v.kind).toBe('receipt')
    expect(S().journal.some((e) => e.id === v.journalEntryId)).toBe(true)
  })

  it('مدير الفرع (يملك acc.vouchers ضمنياً) يصدر السند', () => {
    loginAs('مدير السند', 'branch_manager')
    const v = S().postVoucher(receipt)
    expect(v.journalEntryId).toBeTruthy()
  })

  it('منح خزائن صريحة للمستخدم مسار تخويل بديل — داخل الخزينة والحد، وخارجها مرفوض داخليًا', () => {
    loginAs('كاشير منح', 'cashier')
    const me = S().appUsers.find((u) => u.nameAr === 'كاشير منح')!
    useDataStore.setState({ ...S(), appUsers: S().appUsers.map((u) => (u.id === me.id ? { ...u, treasuryAccess: { grants: [{ treasuryCode: '1101', operations: ['receipt'], maxAmountMinor: 5_000 }] } } : u)) } as never)
    expect(S().postVoucher(receipt).kind).toBe('receipt')
    // خارج المنحة (سند صرف أو مبلغ فوق السقف) يرفضه التحقيق الداخلي لا الحارس
    expect(() => S().postVoucher({ ...receipt, amountMinor: 50_000 })).toThrow(/الحد|سقف|المبلغ/)
  })

  it('معرّف مستخدم غير موجود يُرفض برسالة محددة', () => {
    useDataStore.setState({ ...S(), currentUserId: 999 } as never)
    expect(() => S().postVoucher(receipt)).toThrow(/المستخدم/)
  })

  it('جلسة المالك (بلا مستخدم فعال) تبقى المرجع الأعلى', () => {
    useDataStore.setState({ ...S(), currentUserId: null } as never)
    expect(S().postVoucher(receipt).kind).toBe('receipt')
  })
})
