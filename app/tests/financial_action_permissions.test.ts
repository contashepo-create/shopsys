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

  it('إدارة الأصناف (قرار 2026-12-14): صلاحية العرض لا تكفي لإنشاء صنف؛ إدارة الأصناف تكفي — وتحرير السعر يكفي للتعديل وحده', () => {
    const item = { nameAr: 'صنف', sku: 'P-' + Date.now(), barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 0, priceMinor: 0, minQty: 0 }
    // كاشير: يملك inv.view فقط ⇒ مرفوض
    useRawDataStore.setState({ appUsers: [cashier], currentUserId: 1 } as never)
    expect(() => S().addItem(item as never)).toThrow(/لا تملك صلاحية/)
    // أمين مستودع: يملك inv.item.manage ⇒ يمرّ
    useRawDataStore.setState({ appUsers: [{ id: 2, nameAr: 'أمين', roleId: 'warehouse_keeper', pinHash: 'x', active: true }], currentUserId: 2 } as never)
    const created = S().addItem(item as never)
    void created
    expect(S().items.at(-1)?.nameAr).toBe('صنف')
    const id = S().items.at(-1)!.id
    // من يملك تحرير السعر فقط (قوائم الأسعار) يستطيع التعديل دون إنشاء
    useRawDataStore.setState({ appUsers: [{ id: 3, nameAr: 'مسعّر', roleId: 'cashier', pinHash: 'x', active: true, extraPerms: ['sales.price.edit'] }], currentUserId: 3 } as never)
    expect(() => S().addItem({ ...item, sku: 'P2-' + Date.now() } as never)).toThrow(/لا تملك صلاحية/)
    S().updateItem(id, { priceMinor: 500 } as never)
    expect(S().items.find((row) => row.id === id)?.priceMinor).toBe(500)
  })

  it('دور الجزّار (قرار 2026-12-15): الكاشير يُرفض من الشراء؛ دور butcher يغطي الشراء والتقطيع وإنشاء الأصناف — ودور cashier لم يُمسّ', () => {
    // الدور الجديد موجود ويُقيَّم مع نشاط الجزارة
    const rolesButcher = rolesWithOverrides({}, [], 'butcher')
    const butcher = rolesButcher.find((r) => r.id === 'butcher')
    expect(butcher).toBeDefined()
    const perms = effectivePermissionsFor({ roleId: 'butcher' }, rolesButcher)
    for (const p of ['pur.invoice.create', 'inv.adjust', 'inv.item.manage', 'inv.view', 'sales.pos.open', 'sales.invoice.create']) expect(perms.has(p)).toBe(true)
    // ليس في نشاط آخر (لا تسرب)
    const rolesClinic = rolesWithOverrides({}, [], 'clinic')
    expect(rolesClinic.some((r) => r.id === 'butcher')).toBe(false)
    // دور cashier النظامي لم يُمسّ: ما زال بلا شراء ولا إدارة أصناف
    const rolesNone = rolesWithOverrides({}, [], null)
    const cashierPerms = effectivePermissionsFor({ roleId: 'cashier' }, rolesNone)
    expect(cashierPerms.has('pur.invoice.create')).toBe(false)
    expect(cashierPerms.has('inv.item.manage')).toBe(false)
    expect(cashierPerms.has('inv.view')).toBe(true)
    // على الأرض: كاشير يُرفض من الشراء؛ جزّار يمرّ بالسير كاملًا (شراء ← تقطيع ← بيع)
    useRawDataStore.setState({ appUsers: [cashier], currentUserId: 1 } as never)
    expect(() => S().addSupplier({ nameAr: 'مسلخ', phone: '', notes: '' } as never)).not.toThrow()
    const sup = S().suppliers.at(-1)!
    expect(() => S().addItem({ nameAr: 'ذبيحة', sku: 'B1-' + Date.now(), barcodes: [], categoryId: 0, baseUnit: 'كجم', costMinor: 0, priceMinor: 0, minQty: 0 } as never)).toThrow(/لا تملك صلاحية/)
    useAppStore.setState({ setup: { ...useAppStore.getState().setup, activityId: 'butcher' }, companySetup: { ...useAppStore.getState().setup, activityId: 'butcher' } } as never)
    useRawDataStore.setState({ appUsers: [{ id: 7, nameAr: 'جزّار', roleId: 'butcher', pinHash: 'x', active: true }], currentUserId: 7 } as never)
    S().addItem({ nameAr: 'ذبيحة', sku: 'B2-' + Date.now(), barcodes: [], categoryId: 0, baseUnit: 'كجم', costMinor: 15000, priceMinor: 0, minQty: 0 } as never)
    S().addItem({ nameAr: 'فخذ', sku: 'B3-' + Date.now(), barcodes: [], categoryId: 0, baseUnit: 'كجم', costMinor: 0, priceMinor: 30000, minQty: 0 } as never)
    const carcass = S().items.find((i) => i.nameAr === 'ذبيحة')!
    const leg = S().items.find((i) => i.nameAr === 'فخذ')!
    if (S().warehouses.length === 0) S().addWarehouse('المخزن الرئيسي')
    const today = new Date().toISOString().slice(0, 10)
    S().postPurchase({ supplierId: sup.id, date: today, lines: [{ itemId: carcass.id, qty: 10, unitPriceMinor: 15000 }], expenses: [], paidMinor: 0, notes: '' } as never)
    S().postProcessing({ kind: 'butcher', sourceItemId: carcass.id, sourceQty: 10, outputs: [{ itemId: leg.id, qty: 6 }], overheadMinor: 0, wasteQty: 4 } as never)
    const legCost = S().items.find((i) => i.id === leg.id)!.costMinor
    S().postSale({ lines: [{ itemId: leg.id, nameAr: 'فخذ', qty: 2, unitPriceMinor: 30000, unitCostMinor: legCost, discountPercent: 0, soldByWeight: true }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: true, treasury: '1101' } as never)
    expect(S().sales.length).toBeGreaterThan(0)
    expect(S().items.find((i) => i.id === leg.id)!.stockQty).toBeCloseTo(4, 5)
  })

  it('الدور المحذوف الصلاحية (deniedPerms) يُحجب رغم أن دوره يملكها', () => {
    const roles = rolesWithOverrides({}, [], null)
    const user = { roleId: 'accountant', deniedPerms: ['acc.journal.view'] }
    expect(effectivePermissionsFor(user, roles).has('acc.journal.view')).toBe(false)
  })
})
