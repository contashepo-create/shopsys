/**
 * صلاحيات الأفعال المالية على مستوى المتجر (قرار المالك 2026-12-13، بعد تفويض 2026-12-14).
 * قبل الإصلاح: 102 فعل مالي في المتجر يُنشئ قيدًا بلا أي فحص صلاحية داخل جسمه —
 * الحماية الوحيدة كانت حراسة مسار الصفحة في الواجهة (ROUTE_PERMISSIONS).
 * بعد الإصلاح: عند النداء الأول (من الواجهة عبر getState) يفحص المتجر صلاحيات الفعل؛
 * النداءات الداخلية بين الأفعال (get() الأصلية داخل المخزن — مثل اعتماد مستند ← postSale)
 * لا تمر بالغلاف فلا تُفحص مرتين.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore, useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { FINANCIAL_ACTION_PERMISSIONS, financialActionPermissionError } from '../src/core/actionPermissions.ts'
import { PERMISSIONS, effectivePermissionsFor, rolesWithOverrides } from '../src/core/permissions.ts'

const initial = useRawDataStore.getState()
const app = useAppStore.getState()
const S = () => useRawDataStore.getState()

beforeEach(() => {
  useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'EG', allowNegativeTreasury: true } })
  useRawDataStore.setState({ ...initial, branches: [], activeBranchId: null, currentUserId: null, appUsers: [] } as never)
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app) })

const cashier: { id: number; nameAr: string; roleId: string; pinHash: string; active: boolean; extraPerms?: string[] } = { id: 1, nameAr: 'كاشير', roleId: 'cashier', pinHash: 'x', active: true }
const journalLines = [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }]
const manualEntry = () => ({ date: '2026-12-14', description: 'قيد', lines: journalLines })

describe('حارس صلاحية الأفعال المالية في المتجر', () => {
  it('الخريطة: كل صلاحية معرَّفة في نظام الصلاحيات، وكل قيمة دالة موحَّدة', () => {
    const known = new Set(PERMISSIONS.map((p) => p.id))
    for (const [action, perms] of Object.entries(FINANCIAL_ACTION_PERMISSIONS)) {
      expect(perms.length, action).toBeGreaterThan(0)
      for (const p of perms) expect(known.has(p), `${action}: ${p}`).toBe(true)
    }
    // كل الأفعال في الخريطة موجودة فعلًا في المتجر
    for (const action of Object.keys(FINANCIAL_ACTION_PERMISSIONS)) {
      expect(typeof (S() as unknown as Record<string, unknown>)[action], action).toBe('function')
    }
  })

  it('الدالة المساعدة: المالك (null) لا يُحجب؛ ومن يملك إحدى الصلاحيات يمرّ', () => {
    expect(financialActionPermissionError('postManualEntry', null)).toBeNull()
    expect(financialActionPermissionError('postManualEntry', new Set(['acc.journal.view']))).toBeNull()
    expect(financialActionPermissionError('postManualEntry', new Set(['inv.view']))).toMatch(/لا تملك صلاحية/)
    expect(financialActionPermissionError('unknown-action', new Set())).toBeNull()
  })

  it('النداء من الواجهة بلا صلاحية يُرفض بلا قيد — عبر useRawDataStore وuseDataStore معًا', () => {
    useRawDataStore.setState({ appUsers: [cashier], currentUserId: 1 } as never)
    // الكاشير ليس له acc.journal.view ⇒ القيد اليدوي يُرفض
    expect(() => S().postManualEntry(manualEntry())).toThrow(/لا تملك صلاحية تنفيذ هذه العملية المالية/)
    expect(() => useDataStore.getState().postManualEntry(manualEntry())).toThrow(/لا تملك صلاحية/)
    expect(S().journal).toHaveLength(0)
  })

  it('من يملك صلاحية الفعل (عبر الدور أو إضافة صلاحية) ينفّذ — والمالك بلا جلسة لا يُحجب', () => {
    // كاشير + صلاحية إضافية acc.journal.view
    useRawDataStore.setState({ appUsers: [{ ...cashier, extraPerms: ['acc.journal.view'] }], currentUserId: 1 } as never)
    const entry = S().postManualEntry({ ...manualEntry(), lines: journalLines } as never)
    expect(entry.lines).toHaveLength(2)
    expect(S().journal).toHaveLength(1)
    // المالك
    useRawDataStore.setState({ currentUserId: null, appUsers: [] } as never)
    S().postManualEntry({ ...manualEntry(), lines: journalLines } as never)
    expect(S().journal).toHaveLength(2)
  })

  it('الحارس لا يُغيّر حالة الجلسة ولا يُبقي علم النداء نشطًا بعد الخطأ', () => {
    useRawDataStore.setState({ appUsers: [cashier], currentUserId: 1 } as never)
    expect(() => S().postManualEntry(manualEntry())).toThrow()
    // نداء ثانٍ بعد الخطأ يُفحص من جديد (العلم أُعيد) — ولا يزال محظورًا
    expect(() => S().postManualEntry(manualEntry())).toThrow(/لا تملك صلاحية/)
    useRawDataStore.setState({ currentUserId: null } as never)
    S().postManualEntry({ ...manualEntry(), lines: journalLines } as never)
    expect(S().journal).toHaveLength(1)
  })

  it('الدور المحذوف الصلاحية (deniedPerms) يُحجب رغم أن دوره يملكها', () => {
    const roles = rolesWithOverrides({}, [], null)
    const user = { roleId: 'accountant', deniedPerms: ['acc.journal.view'] }
    expect(effectivePermissionsFor(user, roles).has('acc.journal.view')).toBe(false)
  })
})
