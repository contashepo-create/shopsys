/**
 * خطابات الضمان — فحص التأمين الابتدائي/النهائي (مراجعة 2026-12-12 الثانية).
 * القاعدة: قيمة الخطاب التزام محتمل بلا قيد؛ الهامش نقدية مجمدة (1109) والمصاريف مصروف (5108)
 * عند الإصدار؛ الرد يحرر الهامش والمصادرة تجعله خسارة. ما كان بلا اختبار قبله:
 *  · خطاب بمصاريف فقط (بلا هامش) كان يُصدر ثم يتعذّر تسويته إلى الأبد («لا هامش لهذا الخطاب»).
 *  · قيدا الإصدار والتسوية يقعان اليوم بلا حارس السنة المالية المقفلة.
 *  · ربط خطاب قائم بمشروع عند التعديل كان يتجاوز شرط «المشروع جارٍ» المطبَّق عند الإصدار.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import type { FiscalYear } from '../src/core/fiscal.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, allowNegativeTreasury: true } })
  useRawDataStore.setState({
    ...original, branches: [], activeBranchId: null, currentUserId: null, appUsers: [],
    bonds: [], journal: [], projects: [], customers: [], auditLog: [], idFloors: {},
    treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
  } as never)
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

const closedYear: FiscalYear = { id: 1, nameAr: '2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'closed' }
const bondArgs = (patch: Record<string, unknown> = {}) => ({
  projectId: null, bondNumber: 'BG-101', type: 'bid' as const, beneficiary: 'جهة حكومية',
  amountMinor: 100_000, marginMinor: 10_000, feesMinor: 500, bank: '1101', issueDate: '2026-12-12', expiryDate: '2027-06-30', ...patch,
})
const linesOf = (id: number | null) => S().journal.find((row) => row.id === id)!.lines.map((l) => [l.accountCode, l.debit, l.credit])

describe('خطابات الضمان: الإصدار والرد والمصادرة', () => {
  it('الإصدار: الهامش مدين 1109 والمصاريف 5108 والبنك دائنًا بالمجموع؛ قيمة الخطاب نفسها لا تُقيَّد', () => {
    const bond = S().issueBond(bondArgs() as never)
    expect(bond).toMatchObject({ id: 1, status: 'active', issueEntryId: 1, settleEntryId: null })
    expect(S().journal).toHaveLength(1)
    expect(linesOf(bond.issueEntryId)).toEqual([['1109', 10_000, 0], ['5108', 500, 0], ['1101', 0, 10_500]])
    // البيانات النصية تُحفظ مقصوصة الطرفين كما تُدخل من الشاشة
    S().settleBond(bond.id, 'released')
    expect(S().issueBond(bondArgs({ bondNumber: ' BG-102 ', beneficiary: ' جهة ', feesMinor: 0 }) as never)).toMatchObject({ bondNumber: 'BG-102', beneficiary: 'جهة' })
  })

  it('الرد: البنك مدينًا و1109 دائنًا — الهامش يعود حراً والمصاريف لا تُرد؛ ولا تُسوَّى حالتان', () => {
    const bond = S().issueBond(bondArgs() as never)
    const settled = S().settleBond(bond.id, 'released')
    expect(settled).toMatchObject({ status: 'released', settleEntryId: 2 })
    expect(linesOf(settled.settleEntryId)).toEqual([['1101', 10_000, 0], ['1109', 0, 10_000]])
    expect(() => S().settleBond(bond.id, 'forfeited')).toThrow(/مُسوَّى بالفعل/)
    expect(S().journal).toHaveLength(2)
  })

  it('المصادرة: الهامش خسارة — 5108 مدينًا و1109 دائنًا', () => {
    const bond = S().issueBond(bondArgs() as never)
    const settled = S().settleBond(bond.id, 'forfeited')
    expect(settled.status).toBe('forfeited')
    expect(linesOf(settled.settleEntryId)).toEqual([['5108', 10_000, 0], ['1109', 0, 10_000]])
  })

  it('خطاب بمصاريف فقط (بلا هامش): يُصدر بقيد المصروف وحده، وتُسوَّى حالته إداريًا بلا قيد — ردًّا أو مصادرة', () => {
    const bond = S().issueBond(bondArgs({ marginMinor: 0 }) as never)
    expect(S().journal).toHaveLength(1)
    expect(linesOf(bond.issueEntryId)).toEqual([['5108', 500, 0], ['1101', 0, 500]])
    expect(S().settleBond(bond.id, 'released')).toMatchObject({ status: 'released', settleEntryId: null })
    expect(S().journal).toHaveLength(1)
    const second = S().issueBond(bondArgs({ bondNumber: 'BG-102', marginMinor: 0 }) as never)
    expect(S().settleBond(second.id, 'forfeited')).toMatchObject({ status: 'forfeited', settleEntryId: null })
    expect(S().journal).toHaveLength(2)
  })

  it('التحقق: لا إصدار بلا هامش ولا مصاريف، والهامش لا يتجاوز قيمة الخطاب، والبيانات ناقصة تُرفض', () => {
    expect(() => S().issueBond(bondArgs({ marginMinor: 0, feesMinor: 0 }) as never)).toThrow(/لا هامش ولا مصاريف/)
    expect(() => S().issueBond(bondArgs({ marginMinor: 100_001 }) as never)).toThrow(/لا يتجاوز قيمة الخطاب/)
    expect(() => S().issueBond(bondArgs({ beneficiary: ' ' }) as never)).toThrow(/الجهة المستفيدة مطلوبة/)
    expect(S().bonds).toEqual([])
  })

  it('تعديل خطاب نشط: البيانات وحدها تتغير — القيمة والهامش والمصاريف والبنك ثابتة، والربط بمشروع يخضع لشرط الجريان', () => {
    const bond = S().issueBond(bondArgs() as never)
    expect(() => S().updateBond(bond.id, { projectId: 99 } as never)).toThrow(/المشروع غير موجود/)
    const updated = S().updateBond(bond.id, { beneficiary: ' جهة أخرى ', bondNumber: 'BG-202', type: 'performance', amountMinor: 5, marginMinor: 5, bank: '9999' } as never)
    expect(updated).toMatchObject({ beneficiary: 'جهة أخرى', bondNumber: 'BG-202', type: 'performance', amountMinor: 100_000, marginMinor: 10_000, feesMinor: 500, bank: '1101', status: 'active' })
    expect(S().bonds[0]).toMatchObject({ amountMinor: 100_000, bank: '1101' })
    S().settleBond(bond.id, 'released')
    expect(() => S().updateBond(bond.id, { beneficiary: 'بعد التسوية' })).toThrow(/مُسوَّى — لا يُعدَّل/)
  })

  it('الصلاحية في المتجر: من لا يملك ops.activity.use لا يصدر ولا يعدّل ولا يسوّي — والمالك (بلا جلسة) يفعل', () => {
    const bond = S().issueBond(bondArgs() as never)
    useRawDataStore.setState({ appUsers: [{ id: 1, nameAr: 'كاشير', roleId: 'cashier', pinHash: 'x', active: true }], currentUserId: 1 } as never)
    expect(() => S().issueBond(bondArgs({ bondNumber: 'BG-102' }) as never)).toThrow(/لا تملك صلاحية إدارة خطابات الضمان/)
    expect(() => S().updateBond(bond.id, { beneficiary: 'جهة' })).toThrow(/لا تملك صلاحية إدارة خطابات الضمان/)
    expect(() => S().settleBond(bond.id, 'released')).toThrow(/لا تملك صلاحية إدارة خطابات الضمان/)
    expect(S().bonds[0]?.status).toBe('active')
    expect(S().journal).toHaveLength(1)
    useRawDataStore.setState({ currentUserId: null, appUsers: [] } as never)
    expect(S().settleBond(bond.id, 'released').status).toBe('released')
  })

  it('حارس السنة المقفلة: لا إصدار ولا تسوية بقيد في سنة مقفلة؛ وتسوية خطاب بلا هامش إدارية فلا يمنعها القفل', () => {
    useAppStore.setState({ ...app, fiscalYears: [closedYear], setup: { ...app.setup, allowNegativeTreasury: true } } as never)
    expect(() => S().issueBond(bondArgs() as never)).toThrow(/السنة المالية المقفلة «2026»/)
    expect(S().bonds).toEqual([])
    useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, allowNegativeTreasury: true } } as never)
    const withMargin = S().issueBond(bondArgs() as never)
    const feesOnly = S().issueBond(bondArgs({ bondNumber: 'BG-102', marginMinor: 0 }) as never)
    useAppStore.setState({ ...app, fiscalYears: [closedYear] } as never)
    expect(() => S().settleBond(withMargin.id, 'released')).toThrow(/السنة المالية المقفلة «2026»/)
    expect(S().bonds.find((row) => row.id === withMargin.id)?.status).toBe('active')
    expect(S().settleBond(feesOnly.id, 'released').status).toBe('released')
    expect(S().journal).toHaveLength(2)
  })
})
