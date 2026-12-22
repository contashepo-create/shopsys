/**
 * D-3 — توكن اعتماد المشرف (مراجعة شاملة §6-6، منفَّذ 2026-12-16).
 * قبل: الواجهة تتحقق من رقم المشرف ثم تمرّر اسمًا مجرَّدًا للمخزن، وكان المخزن يثق به — فأي استدعاء
 * يتجاوز الواجهة (شبكة المحل) يعتمد عملية حساسة باسم «المالك» بلا رقم.
 * بعد: approveByPin يُسجّل اعتمادًا حيًّا (اسم + طالب + صلاحية + 120ث + استخدام واحد)، والغلاف المركزي
 * يرفض الاسم المجرد لغير جلسة المالك إلا بختم المستخدم نفسه (يملك صلاحية الحقل) أو باعتماد حيّ مطابق.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashPin } from '../src/core/audit.ts'
import { ACTION_APPROVAL_FIELDS, SELF_STAMP } from '../src/core/actionPermissions.ts'
import { clearSupervisorApprovals, registerSupervisorApproval, resolveApprovalArgs, SupervisorApprovalError } from '../src/core/supervisorApproval.ts'
import { useDataStore } from '../src/data/repo.ts'

const now = 1_700_000_000_000
const ctx = (requesterId: number | null, perms: string[] = [], requesterName: string | null = null) =>
  ({ requesterId, requesterPerms: new Set(perms), requesterName })

function resolve(action: string, args: unknown[], c: ReturnType<typeof ctx>) {
  return resolveApprovalArgs(action, args, c, now).args
}

describe('D-3 — نواة توكن الاعتماد', () => {
  beforeEach(clearSupervisorApprovals)

  it('اسم مجرد من غير المالك بلا اعتماد حيّ ⇒ مرفوض ولا يُنفَّذ', () => {
    expect(() => resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(5))).toThrow(SupervisorApprovalError)
    expect(() => resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(5))).toThrow(/غير موثوق/)
  })

  it('اعتماد حيّ مطابق (الاسم + الطالب + الصلاحية) ⇒ مقبول مرة واحدة فقط', () => {
    registerSupervisorApproval({ approvedBy: 'المالك', byUserId: null, requesterId: 5, permId: 'inv.item.delete' }, now)
    expect(resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(5))).toEqual([7, { approvedBy: 'المالك' }])
    expect(() => resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(5))).toThrow(/غير موثوق/)
  })

  it('الاعتماد مقيَّد بالطالب: مستخدم آخر لا يستفيد من اعتماد زميله', () => {
    registerSupervisorApproval({ approvedBy: 'المالك', byUserId: null, requesterId: 5, permId: 'inv.item.delete' }, now)
    expect(() => resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(6))).toThrow(/غير موثوق/)
  })

  it('الاعتماد مقيَّد بالصلاحية: اعتماد «تسوية مخزون» لا يحذف صنفًا', () => {
    registerSupervisorApproval({ approvedBy: 'المالك', byUserId: null, requesterId: 5, permId: 'inv.adjust' }, now)
    expect(() => resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(5))).toThrow(/لا يغطي صلاحية/)
  })

  it('الاعتماد ينتهي بعد 120 ثانية', () => {
    registerSupervisorApproval({ approvedBy: 'المالك', byUserId: null, requesterId: 5, permId: 'inv.item.delete' }, now)
    expect(() => resolveApprovalArgs('removeItem', [7, { approvedBy: 'المالك' }], ctx(5), now + 120_001)).toThrow(/انتهت صلاحيته/)
  })

  it('من يملك صلاحية الحقل يختم باسمه هو فقط — نسب الاعتماد لـ«المالك» يلزم له اعتماد حيّ', () => {
    expect(resolve('removeItem', [7, { approvedBy: 'نورا' }], ctx(5, ['inv.item.delete'], 'نورا'))).toEqual([7, { approvedBy: 'نورا' }])
    expect(() => resolve('removeItem', [7, { approvedBy: 'المالك' }], ctx(5, ['inv.item.delete'], 'نورا'))).toThrow(/غير موثوق/)
  })

  it('جلسة المالك (بلا مستخدم فعال) تقبل الاسم المجرد — المالك الجذر', () => {
    expect(resolve('removeItem', [7, { approvedBy: 'أحمد' }], ctx(null))).toEqual([7, { approvedBy: 'أحمد' }])
  })

  it('الوسيط الموضوعي (رقم الوسيط) والحقول المتعددة في الفعل الواحد', () => {
    registerSupervisorApproval({ approvedBy: 'سارة', byUserId: 9, requesterId: 5, permId: 'sales.credit.override' }, now)
    registerSupervisorApproval({ approvedBy: 'سارة', byUserId: 9, requesterId: 5, permId: 'sales.price.edit' }, now)
    const sale = { customerId: 1, lines: [], creditLimitOverrideBy: 'سارة', priceFloorOverrideBy: 'سارة', expiryOverrideBy: null }
    expect(resolve('postSale', [sale], ctx(5))).toEqual([sale])
    expect(() => resolve('postSale', [{ ...sale, creditLimitOverrideBy: 'سارة' }], ctx(5))).toThrow(/غير موثوق/) // استُهلك
    expect(resolve('setRestaurantOrderLines', [1, [], 'خطأ', 'سارة'], ctx(5, ['sales.void.override'], 'سارة'))).toEqual([1, [], 'خطأ', 'سارة'])
  })

  it('SELF_STAMP: القرار باسم المستخدم الحالي فقط — لا يُنسب لغيره', () => {
    expect(resolve('decideApproval', [3, 'approved', 'نورا', ''], ctx(5, ['docs.approve'], 'نورا'))).toEqual([3, 'approved', 'نورا', ''])
    expect(() => resolve('decideApproval', [3, 'approved', 'المالك', ''], ctx(5, ['docs.approve'], 'نورا'))).toThrow(/لغير المستخدم الحالي/)
  })

  it('لا يُعدّل كائنات المستدعي', () => {
    const approval = { approvedBy: 'المالك' }
    resolve('removeItem', [7, approval], ctx(null))
    expect(approval).toEqual({ approvedBy: 'المالك' })
  })
})

describe('D-3 — بوابة الإفصاح: كل فعل يقرأ اسم معتمد من وسائطه must be in ACTION_APPROVAL_FIELDS', () => {
  const KEYS = ['approvedBy', 'decidedBy', 'priceFloorOverrideBy', 'creditLimitOverrideBy', 'expiryOverrideBy', 'deductionOverrideBy']
  it('لا فعلًا يثق باسم معتمد دون إفصاح (وإلا عاد الاسم المجرد مقبولًا كما كان)', () => {
    const source = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    const actions: { name: string; body: string }[] = []
    let current: { name: string; body: string } | null = null
    for (const line of source.split('\n')) {
      const m = /^      ([a-zA-Z]+): (?:async )?\(/.exec(line)
      if (m) { if (current) actions.push(current); current = { name: m[1], body: line } }
      else if (current) current.body += '\n' + line
    }
    if (current) actions.push(current)
    const code = (b: string) => b.replace(/\/\*.*?\*\//gs, '').replace(/(?<!:)\/\/.*$/gm, '')
    const undeclared = actions
      .filter((a) => {
        const c = code(a.body)
        const first = c.split('\n')[0]
        return KEYS.some((k) => new RegExp(`\\b(approval|args|input|rawArgs)\\.${k}\\b`).test(c) || new RegExp(`[(,]\\s*${k}\\s*[,)]`).test(first))
      })
      .filter((a) => !(a.name in ACTION_APPROVAL_FIELDS))
      .map((a) => a.name)
    expect(undeclared, 'أفعال تقرأ اسم معتمد دون إفصاح في ACTION_APPROVAL_FIELDS').toEqual([])
    // المُفصَح عنه موجود فعلًا
    const missing = Object.keys(ACTION_APPROVAL_FIELDS).filter((n) => !actions.some((a) => a.name === n))
    expect(missing).toEqual([])
    // كل صلاحية مذكورة في الإفصاح موجودة في كتالوج الصلاحيات أو هي ختم الذات
    expect(ACTION_APPROVAL_FIELDS.approvePromotionBelowCost.positions?.[1]).toEqual([SELF_STAMP])
  })
})

const original = useDataStore.getState()
const S = () => useDataStore.getState()

describe('D-3 — على مستوى المخزن', () => {
  beforeEach(async () => {
    useDataStore.setState(original)
    clearSupervisorApprovals()
    S().setOwnerPin(await hashPin('246810'))
    S().addAppUser({ nameAr: 'كاشير التوكن', roleId: 'cashier', pinHash: await hashPin('135790'), employeeId: null, phone: '', email: '', mustChangePin: false, initialPin: null })
    const cashier = S().appUsers.find((u) => u.nameAr === 'كاشير التوكن')!
    S().addItem({ nameAr: 'صنف التوكن', sku: 'TOK-1', unit: 'قطعة', salePriceMinor: 1000, costMinor: 500, taxRatePct: 15, category: 'عام', isOpening: true, openingQty: 3 } as never)
    useDataStore.setState({ ...S(), currentUserId: cashier.id } as never)
  })
  afterEach(() => useDataStore.setState(original))

  /** منح المستخدم صلاحيات إضافية (يتطلب جلسة مالك لإدارة المستخدمين) ثم العودة إلى جلسته. */
  function grantSelf(perms: string[]): void {
    const me = S().appUsers.find((u) => u.nameAr === 'كاشير التوكن')!
    useDataStore.setState({ ...S(), currentUserId: null } as never)
    S().setUserPermExceptions(me.id, perms, [])
    useDataStore.setState({ ...S(), currentUserId: me.id } as never)
  }

  it('الكاشير بلا صلاحية الحذف وبلا اعتماد ⇒ مرفوض برسالة الصلاحية (لا يكفي ذكر اسم)', () => {
    const item = S().items.find((i) => i.sku === 'TOK-1')!
    expect(() => S().removeItem(item.id)).toThrow(/صلاحية/)
    expect(S().items.some((i) => i.id === item.id)).toBe(true)
  })

  it('الكاشير يحذف صنفًا باسم «المالك» نصًّا ⇒ مرفوض والصنف باقٍ', () => {
    const item = S().items.find((i) => i.sku === 'TOK-1')!
    expect(() => S().removeItem(item.id, { approvedBy: 'المالك' })).toThrow(/غير موثوق/)
    expect(S().items.some((i) => i.id === item.id)).toBe(true)
  })

  it('كاشير بلا صلاحية الحذف: اعتماد المالك يجتاز الغلاف لكن جسم الفعل يبقي الحذف لصاحب الصلاحية', async () => {
    const item = S().items.find((i) => i.sku === 'TOK-1')!
    const { approvedBy } = await S().approveByPin('246810', 'inv.item.delete')
    expect(() => S().removeItem(item.id, { approvedBy })).toThrow(/حذف الأصناف متاح/)
    expect(S().items.some((i) => i.id === item.id)).toBe(true)
  })

  it('صاحب صلاحية الحذف: بعد اعتماد المالك برقمه ⇒ الحذف باسمه ينفَّذ مرة واحدة فقط', async () => {
    grantSelf(['inv.item.delete', 'inv.item.manage'])
    const item = S().items.find((i) => i.sku === 'TOK-1')!
    const { approvedBy } = await S().approveByPin('246810', 'inv.item.delete')
    expect(approvedBy).toBe('المالك')
    S().removeItem(item.id, { approvedBy })
    expect(S().items.some((i) => i.id === item.id)).toBe(false)
    S().addItem({ nameAr: 'صنف ثانٍ', sku: 'TOK-2', unit: 'قطعة', salePriceMinor: 1000, costMinor: 500, taxRatePct: 15, category: 'عام', isOpening: true, openingQty: 1 } as never)
    const second = S().items.find((i) => i.sku === 'TOK-2')!
    expect(() => S().removeItem(second.id, { approvedBy })).toThrow(/غير موثوق/)
  })

  it('رقم مشرف لصلاحية أخرى لا يفتح الحذف', async () => {
    grantSelf(['inv.item.delete'])
    const item = S().items.find((i) => i.sku === 'TOK-1')!
    const { approvedBy } = await S().approveByPin('246810', 'inv.adjust')
    expect(() => S().removeItem(item.id, { approvedBy })).toThrow(/لا يغطي صلاحية/)
  })

  it('اعتماد البيع بخسارة: بلا صلاحية مرفوض، وبالصلاحية باسم صاحبها فقط', () => {
    const promo = { id: 1, nameAr: 'عرض', isActive: true, endIso: '2099-01-01T00:00:00.000Z', belowCostApprovedBy: null, belowCostApprovedAt: null, priority: 1, lines: [] } as never
    useDataStore.setState({ ...S(), promotions: [promo] } as never)
    expect(() => S().approvePromotionBelowCost(1, 'كاشير التوكن')).toThrow(/صلاحية/)
    grantSelf(['sales.price.edit'])
    expect(() => S().approvePromotionBelowCost(1, 'المالك')).toThrow(/لغير المستخدم الحالي/)
    expect(S().approvePromotionBelowCost(1, 'كاشير التوكن').belowCostApprovedBy).toBe('كاشير التوكن')
  })

  it('قرار سير العمل: هوية المعتمِد من الجلسة — لا باسم «المالك» من مستخدم بلا صلاحية', () => {
    useDataStore.setState({ ...S(), currentUserId: null } as never)
    S().setApprovalFlow('quotation_to_project', [{ roleAr: 'مهندس الموقع', employeeId: null }], true, 0)
    const req = S().requestApproval('quotation_to_project', 'طلب اختبار', 1)
    const cashier = S().appUsers.find((u) => u.nameAr === 'كاشير التوكن')!
    useDataStore.setState({ ...S(), currentUserId: cashier.id } as never)
    expect(() => S().decideApproval(req.id, 'approved', 'المالك', '')).toThrow(/لغير المستخدم الحالي|صلاحية/)
    useDataStore.setState({ ...S(), currentUserId: null } as never)
    expect(S().decideApproval(req.id, 'approved', 'المالك', '').status).toBe('approved')
  })
})
