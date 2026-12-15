/**
 * مراجعة الويب والمزامنة 2026-12-15 (W-5/W-6) — حارس الصلاحيات عبر شبكة المحل (LAN):
 *
 * الخلل: مضيف LAN كان يلتقط غلاف الدالة المحروس **قبل** تبديل currentUserId إلى مستخدم
 * الجلسة. حارس الصلاحيات في المتجر يقرأ currentUserId من الحالة المُلتقَطة، فكان كل نداء
 * عبر الشبكة يُقيَّم كمستخدم المضيف (المالك غالباً) ويتجاوز الحارس كاملاً: كاشير مقترن
 * يستطيع الشراء (postPurchase) وحذف موظف واستيراد موظفين على المضيف.
 * كما أن 53 فعلًا هدّامًا غير مالي (remove · delete · import · wipe) لم تكن في خريطة
 * الأفعال أصلًا — كانت محمية بصلاحية المسار في الواجهة فقط، والشبكة لا تمرّ بالواجهة.
 *
 * هذا الاختبار يثبت: الكاشير مرفوض من المالي والهدّام · المدير يجتاز ما يملك ·
 * دوال الجلسة الشرعية (تغيير الرقم السري) تبقى متاحة.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { LanHostCore } from '../src/data/lan/hostCore.ts'
import { hashPin } from '../src/core/audit.ts'
import { FINANCIAL_ACTION_PERMISSIONS } from '../src/core/actionPermissions.ts'

const initial = useRawDataStore.getState()
const app0 = useAppStore.getState()

beforeEach(() => {
  useRawDataStore.setState({ ...initial, appUsers: [], currentUserId: null, loggedOut: false } as never)
})
afterEach(() => { useRawDataStore.setState(initial as never); useAppStore.setState(app0 as never) })

const S = () => useRawDataStore.getState()
const tick = () => new Promise((r) => setTimeout(r, 15))

/** جهاز مقترن ومسجّل دخوله باسم مستخدم — يُعيد دالة نداء تنتظر النتيجة */
async function pairedClient(host: LanHostCore, userId: number, pin: string) {
  const sent: { op: string; [k: string]: unknown }[] = []
  const id = host.attach({ send: (m) => sent.push(m as never), deviceName: 'جهاز-اختبار' })
  host.handle(id, { op: 'pair', code: '482913', deviceName: 'جهاز-اختبار' } as never)
  host.handle(id, { op: 'hello', token: sent[0].token as string, deviceName: 'جهاز-اختبار' } as never)
  const call = async (fn: string, args: unknown[] = []) => {
    const callId = sent.length + 1000
    host.handle(id, { op: 'call', id: callId, fn, args } as never)
    for (let i = 0; i < 100; i++) {
      const r = sent.find((m) => m.op === 'result' && m.id === callId)
      if (r) return r as unknown as { ok: boolean; error?: string }
      await tick()
    }
    return { ok: false, error: 'TIMEOUT' }
  }
  const login = await call('login', [userId, pin])
  expect(login.ok).toBe(true)
  return { call }
}

describe('حارس الصلاحيات عبر شبكة المحل (LAN)', () => {
  it('كاشير مقترن: مرفوض من الشراء والحذف والاستيراد؛ المدير يجتاز ما يملك؛ تغيير الرقم السري متاح', async () => {
    S().setOwnerPin(await hashPin('111111')) as never
    S().addAppUser({ nameAr: 'كاشير', roleId: 'cashier', pinHash: await hashPin('222222') } as never)
    S().addAppUser({ nameAr: 'مدير', roleId: 'branch_manager', pinHash: await hashPin('333333') } as never)
    const cashier = S().appUsers.find((u) => u.nameAr === 'كاشير')!
    const manager = S().appUsers.find((u) => u.nameAr === 'مدير')!
    S().addSupplier({ nameAr: 'مورد قابل للحذف', phone: '', notes: '' } as never)
    const supplier = S().suppliers.at(-1)!
    S().addEmployee({ nameAr: 'موظف', phone: '', jobTitle: '', hireDate: '2026-01-01', baseSalaryMinor: 0, allowancesMinor: 0, active: true, notes: '', taxNumber: '', commercialReg: '', email: '' } as never)
    const employee = S().employees.at(-1)!
    S().addItem({ nameAr: 'صنف', sku: 'X1', barcodes: [], categoryId: 1, baseUnit: 'قطعة', extraUnits: [], costMinor: 100, stockQty: 5, priceMinor: 200, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true } as never)
    const item = S().items.at(-1)!

    const host = new LanHostCore(useRawDataStore as never, '482913', 'المضيف')
    const cashierClient = await pairedClient(host, cashier.id, '222222')

    // (W-6) الفعل المالي: كان يمرّ لأن الحارس يرى مستخدم المضيف
    const purchase = await cashierClient.call('postPurchase', [{ supplierId: supplier.id, date: new Date().toISOString().slice(0, 10), lines: [{ itemId: item.id, qty: 1, unitPriceMinor: 100 }], expenses: [], paidMinor: 0, notes: '' }])
    expect(purchase.ok).toBe(false)
    expect(purchase.error).toMatch(/لا تملك صلاحية/)
    // (W-5) الهدّام غير المالي: كان بلا حارس داخل المتجر
    for (const [fn, args] of [['removeSupplier', [supplier.id]], ['removeEmployee', [employee.id]], ['importEmployees', [[]]], ['wipeBranchData', [1]], ['removeItem', [item.id]]] as const) {
      const r = await cashierClient.call(fn, [...args])
      expect(r.ok, fn).toBe(false)
      expect(r.error, fn).toMatch(/لا تملك صلاحية/)
    }
    expect(S().suppliers.some((x) => x.id === supplier.id)).toBe(true)
    expect(S().employees.some((x) => x.id === employee.id)).toBe(true)
    // دوال الجلسة الشرعية تبقى متاحة (الرقم الحالي صحيح)
    const changed = await cashierClient.call('changeOwnPin', [cashier.id, '222222', '444444'])
    expect(changed.ok).toBe(true)

    // المدير يملك pur.supplier.manage فيحذف موردًا بلا مراجع — لا حجب زائد
    const managerClient = await pairedClient(host, manager.id, '333333')
    const removed = await managerClient.call('removeSupplier', [supplier.id])
    expect(removed.ok, removed.error).toBe(true)
    expect(S().suppliers.some((x) => x.id === supplier.id)).toBe(false)
  })

  it('الخريطة: كل دالة هدّامة (حذف/استيراد/تصفير/استعادة) في المتجر محرسة بصلاحية', () => {
    const destructive = Object.keys(useRawDataStore.getState()).filter(
      (k) => typeof (useRawDataStore.getState() as unknown as Record<string, unknown>)[k] === 'function' && /^(remove|delete|import|wipe)/.test(k),
    )
    const unguarded = destructive.filter((k) => !(k in FINANCIAL_ACTION_PERMISSIONS))
    // restoreNotifications ليست هدّامة (استرجاع إشعارات محلية) — خارج النمط عمدًا
    expect(unguarded).toEqual([])
    expect(destructive.length).toBeGreaterThan(40)
  })
})
