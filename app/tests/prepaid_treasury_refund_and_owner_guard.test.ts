import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '../src/data/repo.ts'

/**
 * المراجعة الشاملة 5-د (2026-12-16) — ثلاثة إصلاحات بنيوية مع دليل اختبار:
 * 1) ردّ عربون التذكرة/أمر الغسيل عند الإلغاء يخرج من **خزينة القبض نفسها** (كان دائمًا 1101)
 *    ويُمنع إن جعل رصيدها سالبًا؛ السجل الأقدم من الحقل يُشتقّ من قيد العربون نفسه.
 * 2) حساب المالك لا يُعدَّل (رقم/تعطيل/قيود) إلا من المالك نفسه — مدير بصلاحية «المستخدمون» لا يتجاوز سلم الصلاحيات.
 * 3) تواريخ الحضور تُفحص تقويميًا (2026-02-31 مرفوض) لا بشكلًا فقط.
 */
const original = useDataStore.getState()
const S = () => useDataStore.getState()
const seed = (patch: Record<string, unknown>) => useDataStore.setState(patch as never)

beforeEach(() => useDataStore.setState(original))
afterEach(() => useDataStore.setState(original))

const withBank = () => seed({ treasuries: [...S().treasuries, { code: '1102', nameAr: 'بنك الفرع', kind: 'bank' }] })
const balance = (code: string) => S().journal.reduce((sum, e) => sum + e.lines.reduce((s, l) => s + (l.accountCode === code ? l.debit - l.credit : 0), 0), 0)
const openTicket = (prepaidMinor: number, treasury: '1101' | '1102') =>
  S().openTicket({ customerId: null, customerName: 'عميل', customerPhone: '0500000000', deviceName: 'جوال', issue: 'شاشة', estimateMinor: 0, notes: '', prepaidMinor, treasury })

describe('ردّ العربون من خزينة القبض نفسها — تذكرة الصيانة', () => {
  it('عربون قُبض في 1102 يُردّ من 1102 عند الإلغاء، و1101 لا تتحرك', () => {
    withBank()
    const t = openTicket(10_000, '1102')
    expect(t.prepaidTreasury).toBe('1102')
    expect(balance('1102')).toBe(10_000)
    S().setTicketStatus(t.id, 'cancelled')
    expect(S().tickets[0].status).toBe('cancelled')
    expect(balance('1102')).toBe(0)
    expect(balance('1101')).toBe(0)
  })

  it('سجل أقدم من الحقل prepaidTreasury: الخزينة تُشتقّ من قيد العربون نفسه', () => {
    withBank()
    const t = openTicket(5_000, '1102')
    seed({ tickets: S().tickets.map((row) => { const { prepaidTreasury: _drop, ...rest } = row; return rest }) })
    expect(S().tickets[0].prepaidTreasury).toBeUndefined()
    S().setTicketStatus(t.id, 'cancelled')
    expect(balance('1102')).toBe(0)
    expect(balance('1101')).toBe(0)
  })

  it('يُمنع الردّ إن كان سيجعل رصيد خزينة القبض سالبًا — والتذكرة تبقى كما هي', () => {
    withBank()
    const t = openTicket(10_000, '1102')
    S().postVoucher({ kind: 'transfer', treasury: '1102', counterAccountCode: '1101', amountMinor: 10_000, description: 'تحويل للخزينة' })
    expect(balance('1102')).toBe(0)
    expect(() => S().setTicketStatus(t.id, 'cancelled')).toThrow(/سالباً/)
    expect(S().tickets[0].status).toBe('received')
    expect(S().tickets.every((row) => row.status !== 'cancelled')).toBe(true)
  })
})

describe('ردّ العربون من خزينة القبض نفسها — المغاسل', () => {
  const openOrder = (prepaidMinor: number, treasury: '1101' | '1102') =>
    S().openLaundryOrder({ customerId: null, customerName: 'عميل', phone: '', promisedAt: '2026-12-01', lines: [{ desc: 'غسيل', service: 'wash', qty: 1, unitPriceMinor: 4000 }], prepaidMinor, treasury, notes: '' })

  it('عربون أمر غسيل في 1102 يُردّ من 1102 عند الإلغاء', () => {
    withBank()
    const o = openOrder(3_000, '1102')
    expect(o.prepaidTreasury).toBe('1102')
    S().cancelLaundryOrder(o.id)
    expect(balance('1102')).toBe(0)
    expect(balance('1101')).toBe(0)
  })

  it('يُمنع الردّ إن صار رصيد خزينة القبض سالباً', () => {
    withBank()
    const o = openOrder(3_000, '1102')
    S().postVoucher({ kind: 'transfer', treasury: '1102', counterAccountCode: '1101', amountMinor: 3_000, description: 'تحويل للخزينة' })
    expect(() => S().cancelLaundryOrder(o.id)).toThrow(/سالباً/)
    expect(S().laundryOrders[0].status).toBe('received')
  })
})

describe('حماية حساب المالك من مدير المستخدمين', () => {
  const seedUsers = (currentUserId: number | null) => seed({
    ownerPinHash: 'owner-hash',
    currentUserId,
    appUsers: [
      { id: 1, nameAr: 'المالك', roleId: 'owner', pinHash: 'a'.repeat(64), active: true, employeeId: null, phone: '', email: '', mustChangePin: false, initialPin: null },
      { id: 2, nameAr: 'مدير الفرع', roleId: 'branch_manager', pinHash: 'b'.repeat(64), active: true, employeeId: null, phone: '', email: '', mustChangePin: false, initialPin: null, extraPerms: ['set.users'] },
    ],
    branches: [], activeBranchId: null,
  })

  it('مدير يملك set.users لا يغيّر رقم المالك ولا يعطّله ولا يقيّد خزائنه', () => {
    seedUsers(2)
    expect(() => S().updateAppUser(1, { pinHash: 'c'.repeat(64) })).toThrow(/المالك نفسه/)
    expect(() => S().updateAppUser(1, { active: false })).toThrow(/المالك نفسه/)
    expect(() => S().updateAppUser(1, { treasuryAccess: { grants: [], defaultTreasuryCode: '1101' } })).toThrow(/المالك نفسه/)
    expect(S().appUsers.find((u) => u.id === 1)?.pinHash).toBe('a'.repeat(64))
    expect(S().appUsers.find((u) => u.id === 1)?.active).toBe(true)
    // المستخدمون الآخرون يبقى تعديلهم متاحًا له
    S().updateAppUser(2, { nameAr: 'مدير الفرع الرئيسي' })
    expect(S().appUsers.find((u) => u.id === 2)?.nameAr).toBe('مدير الفرع الرئيسي')
  })

  it('جلسة المالك (بلا مستخدم فعال) تعدّل حساب المالك-role freely', () => {
    seedUsers(null)
    S().updateAppUser(1, { nameAr: 'صاحب المحل' })
    expect(S().appUsers.find((u) => u.id === 1)?.nameAr).toBe('صاحب المحل')
  })
})

describe('تاريخ الحضور تقويمي لا شكلي', () => {
  it('setAttendanceDay وimportAttendance يرفضان 2026-02-31 ويقبلان 2024-02-29', () => {
    S().addEmployee({ nameAr: 'موظف حضور', phone: '', roleId: null, salaryMinor: 0, active: true } as never)
    const e = S().employees[S().employees.length - 1]
    expect(() => S().setAttendanceDay({ employeeId: e.id, date: '2026-02-31', status: 'present' })).toThrow(/تاريخ غير سليم/)
    expect(() => S().importAttendance({ rows: [{ employeeId: e.id, date: '2026-13-01', status: 'present' }], fileName: 'x.csv', by: 'المالك' })).toThrow(/تاريخ غير سليم/)
    S().setAttendanceDay({ employeeId: e.id, date: '2024-02-29', status: 'present' })
    expect(S().attendanceRecords.some((r) => r.employeeId === e.id && r.date === '2024-02-29')).toBe(true)
  })
})
