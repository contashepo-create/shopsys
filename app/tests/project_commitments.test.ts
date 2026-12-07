/**
 * التزامات المتعهدَين (Committed costs) — قرار المالك 2026-12-07:
 *  • الالتزام ينشأ بالاعتماد: أمر الشراء من إرساله للمورد (sent) قبل الاستلام، وعقد الباطن من اعتماده (active).
 *  • الاستلام/الشهادة تنقله من «ملتزم» إلى «فعلي» — المفتوح فقط يبقى التزامًا.
 *  • حارس: اعتماد يرفع (الفعلي + الملتزم) فوق موازنة الفئة ⇒ CommitmentOverBudgetError ما لم يُؤكَّد صراحة.
 *  • القراءة فقط — لا قيد.
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { CommitmentOverBudgetError, budgetVarianceReport, projectCommitments } from '../src/core/contracting.ts'
import { computeProjectEvm } from '../src/core/projectOps.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  const setup = { ...app.setup, completed: true, countryCode: 'EG', activityId: 'contracting' as const, modules: ['contracting'] as never, allowNegativeTreasury: true }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, customers: [], suppliers: [], items: [], projects: [], boqItems: [], projectBudgets: [], projectCosts: [], purchaseOrders: [], subContracts: [], subCertificates: [], payrollSlips: [], payrollRuns: [], journal: [], clientAdvances: [] })
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

function project() {
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' })
  return S().addProject({ nameAr: 'مشروع', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 1_000_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
}
const LINE = { itemId: 0, nameAr: 'أسمنت', qty: 10, receivedQty: 0, unitAr: 'كيس', unitPriceMinor: 100, vatPercent: 0, notes: '' }
function po(projectId: number | null, qty = 10) {
  return S().addPurchaseOrder({ supplierId: null, supplierName: 'مورد', date: '2026-02-01', expectedDate: '2026-02-10', warehouseId: null, lines: [{ ...LINE, qty }], notes: '', projectId })
}

it('نواة: أوامر مُرسلة/جزئية مرتبطة بالمشروع فقط التزام مواد؛ المسودة والمكتمل والملغى وغير المرتبط صفر', () => {
  const r = projectCommitments({
    projectId: 1,
    purchaseOrders: [
      { id: 1, orderNumber: 'PO-1', status: 'sent', projectId: 1, supplierName: 'أ', lines: [{ nameAr: '', qty: 10, receivedQty: 0, unitPriceMinor: 100 }] },
      { id: 2, orderNumber: 'PO-2', status: 'partial', projectId: 1, supplierName: 'ب', lines: [{ nameAr: '', qty: 10, receivedQty: 4, unitPriceMinor: 100 }] },
      { id: 3, orderNumber: 'PO-3', status: 'draft', projectId: 1, supplierName: 'ج', lines: [{ nameAr: '', qty: 10, receivedQty: 0, unitPriceMinor: 100 }] },
      { id: 4, orderNumber: 'PO-4', status: 'closed', projectId: 1, supplierName: 'د', lines: [{ nameAr: '', qty: 10, receivedQty: 10, unitPriceMinor: 100 }] },
      { id: 5, orderNumber: 'PO-5', status: 'sent', projectId: 2, supplierName: 'هـ', lines: [{ nameAr: '', qty: 10, receivedQty: 0, unitPriceMinor: 100 }] },
      { id: 6, orderNumber: 'PO-6', status: 'sent', projectId: null, supplierName: 'و', lines: [{ nameAr: '', qty: 10, receivedQty: 0, unitPriceMinor: 100 }] },
    ],
    subcontracts: [], certificates: [],
  })
  expect(r.rows.materials).toBe(1600)
  expect(r.totalMinor).toBe(1600)
  expect(r.sources.map((s) => s.number)).toEqual(['PO-1', 'PO-2'])
  expect(r.sources[1].openMinor).toBe(600)
})

it('نواة: عقد باطن نشط التزام = قيمته − شهاداته؛ المكتمل/الملغى صفر؛ شهادة عقد آخر لا تُخصم', () => {
  const r = projectCommitments({
    projectId: 1, purchaseOrders: [],
    subcontracts: [
      { id: 1, contractNumber: 'SC-1', status: 'active', projectId: 1, contractorName: 'كهرباء', scopeAr: '', contractValueMinor: 5000 },
      { id: 2, contractNumber: 'SC-2', status: 'completed', projectId: 1, contractorName: 'سباكة', scopeAr: '', contractValueMinor: 3000 },
      { id: 3, contractNumber: 'SC-3', status: 'active', projectId: 2, contractorName: 'دهانات', scopeAr: '', contractValueMinor: 9000 },
    ],
    certificates: [{ contractId: 1, amountMinor: 2000 }, { contractId: 2, amountMinor: 100 }, { contractId: 3, amountMinor: 1000 }],
  })
  expect(r.rows.subcontract).toBe(3000)
  expect(r.sources).toHaveLength(1)
  expect(r.sources[0]).toMatchObject({ number: 'SC-1', openMinor: 3000, totalMinor: 5000 })
})

it('نواة: الموازنة تحتسب الملتزم في الاستهلاك والحالة وتعطي «المتاح» — بلا موازنة لا حكم', () => {
  const budgets = [{ kind: 'materials' as const, amountMinor: 1000 }, { kind: 'labor' as const, amountMinor: 0 }]
  const committed = [{ kind: 'materials' as const, amountMinor: 900 }, { kind: 'labor' as const, amountMinor: 500 }]
  const r = budgetVarianceReport(budgets, [], committed)
  const mat = r.rows.find((x) => x.kind === 'materials')!
  expect(mat).toMatchObject({ actualMinor: 0, committedMinor: 900, availableMinor: 100, usagePercent: 90, status: 'warning', varianceMinor: 1000 })
  const labor = r.rows.find((x) => x.kind === 'labor')!
  expect(labor).toMatchObject({ committedMinor: 500, availableMinor: -500, status: 'no-budget' })
  expect(r.totalCommittedMinor).toBe(1400)
  const over = budgetVarianceReport(budgets, [{ kind: 'materials', amountMinor: 300 }], [{ kind: 'materials', amountMinor: 800 }])
  expect(over.rows[0]).toMatchObject({ usagePercent: 110, status: 'over', availableMinor: -100 })
  // غياب المعامل = السلوك السابق حرفيًا
  expect(budgetVarianceReport(budgets, []).rows[0]).toMatchObject({ committedMinor: 0, availableMinor: 1000, usagePercent: 0, status: 'ok' })
})

it('نواة EVM: الملتزم يُعرض بجانب الفعلي ولا يدخل في CPI ولا في التجاوز', () => {
  const lines = [{ boqItemId: 1, code: '1', descriptionAr: 'بند', qty: 10, unitPriceMinor: 1000, estCostMinor: 800, progressPercent: 50 }]
  const r = computeProjectEvm(lines, 3000, 2000)
  expect(r.committedCostMinor).toBe(2000)
  expect(r.actualPlusCommittedMinor).toBe(5000)
  expect(r.cpi).toBe(Math.round((4000 / 3000) * 100) / 100)
  expect(r.costOverrun).toBe(false)
})

it('مستودع: أمر شراء مشروعي — مسودة بلا التزام، الإرسال يلتزم المفتوح، الاستلام الجزئي ينقصه، الإلغاء يحرره', () => {
  const p = project()
  S().setProjectBudget(p.id, [{ kind: 'materials', amountMinor: 5000 }])
  const order = po(p.id)
  expect(order.projectId).toBe(p.id)
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(0)
  S().setPurchaseOrderStatus(order.id, 'sent')
  expect(S().getProjectCommitments(p.id)).toMatchObject({ totalMinor: 1000, purchaseOrdersMinor: 1000, subcontractsMinor: 0 })
  let row = S().getProjectBudgetVariance(p.id).rows.find((r) => r.kind === 'materials')!
  expect(row).toMatchObject({ budgetMinor: 5000, actualMinor: 0, committedMinor: 1000, availableMinor: 4000, usagePercent: 20, status: 'ok' })
  expect(S().getProjectBudgetVariance(p.id).totalCommittedMinor).toBe(1000)
  expect(S().getProjectEvm(p.id).committedCostMinor).toBe(1000)
  S().receivePurchaseOrder(order.id, [{ itemId: 0, qty: 4 }])
  expect(S().purchaseOrders[0].status).toBe('partial')
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(600)
  // أمر ثانٍ مُرسل يُضاف التزامًا، وإلغاؤه يحرره (الأمر المستلم جزئياً لا يُلغى بقاعدة قائمة)
  const second = po(p.id, 5)
  S().setPurchaseOrderStatus(second.id, 'sent')
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(1100)
  S().setPurchaseOrderStatus(second.id, 'cancelled')
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(600)
  S().receivePurchaseOrder(order.id, [{ itemId: 0, qty: 6 }])
  expect(S().purchaseOrders[0].status).toBe('closed')
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(0)
  row = S().getProjectBudgetVariance(p.id).rows.find((r) => r.kind === 'materials')!
  expect(row.committedMinor).toBe(0)
})

it('مستودع: أمر شراء بلا مشروع لا يُلتزم، وبمشروع غير موجود يُرفض', () => {
  const p = project()
  const general = po(null)
  S().setPurchaseOrderStatus(general.id, 'sent')
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(0)
  expect(() => po(999)).toThrow(/المشروع/)
  expect(S().purchaseOrders).toHaveLength(1)
  expect(() => S().getProjectCommitments(999)).toThrow(/الفرع|غير موجود/)
})

it('حارس: إرسال أمر يرفع المواد فوق موازنتها ⇒ CommitmentOverBudgetError بلا تغيير حالة؛ التأكيد الصريح يعتمد والحالة over', () => {
  const p = project()
  S().setProjectBudget(p.id, [{ kind: 'materials', amountMinor: 800 }])
  const order = po(p.id) // 1000 > 800
  const before = S()
  expect(() => S().setPurchaseOrderStatus(order.id, 'sent')).toThrow(CommitmentOverBudgetError)
  expect(S()).toBe(before)
  try { S().setPurchaseOrderStatus(order.id, 'sent'); throw new Error('كان يجب أن يرمي') }
  catch (e) { expect(e).toBeInstanceOf(CommitmentOverBudgetError); expect((e as CommitmentOverBudgetError)).toMatchObject({ kind: 'materials', consumedMinor: 1000, budgetMinor: 800 }); expect((e as Error).message).toMatch(/فوق موازنتها/) }
  S().setPurchaseOrderStatus(order.id, 'sent', { confirmCommitmentOverBudget: true })
  expect(S().purchaseOrders[0].status).toBe('sent')
  const row = S().getProjectBudgetVariance(p.id).rows.find((r) => r.kind === 'materials')!
  expect(row).toMatchObject({ committedMinor: 1000, availableMinor: -200, usagePercent: 125, status: 'over' })
})

it('حارس: التزامان متتاليان يُجمعان — الأول ضمن الموازنة، الثاني يتجاوزها بالاشتراك؛ فئة بلا موازنة لا حارس عليها', () => {
  const p = project()
  S().setProjectBudget(p.id, [{ kind: 'materials', amountMinor: 1500 }])
  const a = po(p.id, 10), b = po(p.id, 6)
  S().setPurchaseOrderStatus(a.id, 'sent')
  expect(() => S().setPurchaseOrderStatus(b.id, 'sent')).toThrow(CommitmentOverBudgetError)
  // بلا موازنة لعقود الباطن: اعتماد عقد بأي قيمة لا يُحرس (قرار 2026-10-21: صفر = لا مقارنة)
  const sc = S().addSubContract({ projectId: p.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 9_999_999, retentionPercent: 0, startDate: '2026-01-01', notes: '' } as never)
  expect(S().getProjectCommitments(p.id).subcontractsMinor).toBe(9_999_999)
  expect(sc.status).toBe('active')
})

it('عقد باطن: التزام من الاعتماد، الشهادة تنقله إلى فعلي، الإكمال يحرره؛ الحارس على موازنة «مقاولون»', () => {
  const p = project()
  S().setProjectBudget(p.id, [{ kind: 'subcontract', amountMinor: 5000 }])
  const before = S()
  expect(() => S().addSubContract({ projectId: p.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 6000, retentionPercent: 0, startDate: '2026-01-01', notes: '' } as never)).toThrow(CommitmentOverBudgetError)
  expect(S()).toBe(before)
  const sc = S().addSubContract({ projectId: p.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 6000, retentionPercent: 0, startDate: '2026-01-01', notes: '', confirmCommitmentOverBudget: true } as never)
  expect(S().getProjectCommitments(p.id)).toMatchObject({ totalMinor: 6000, subcontractsMinor: 6000 })
  expect(S().getProjectEvm(p.id)).toMatchObject({ committedCostMinor: 6000, actualCostMinor: 0, actualPlusCommittedMinor: 6000 })
  S().addSubCertificate({ contractId: sc.id, amountMinor: 2500, description: 'أعمال' })
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(3500)
  // الشهادة أصبحت تكلفة فعلية 5110 على المشروع ⇒ المتاح ينقص مرتين بمنطق مختلف: الفعلي 2500 + الملتزم 3500 = 6000
  const row = S().getProjectBudgetVariance(p.id).rows.find((r) => r.kind === 'subcontract')!
  expect(row).toMatchObject({ actualMinor: 2500, committedMinor: 3500, availableMinor: -1000, status: 'over' })
  // المتاح سالب أصلًا (−1000) ⇒ أي عقد جديد موجب يُحرس ويحتاج تأكيدًا
  expect(() => S().addSubContract({ projectId: p.id, contractorName: 'ثانٍ', scopeAr: 'أعمال ثانية', contractValueMinor: 1, retentionPercent: 0, startDate: '2026-01-01', notes: '' } as never)).toThrow(CommitmentOverBudgetError)
  S().addSubContract({ projectId: p.id, contractorName: 'ثانٍ', scopeAr: 'أعمال ثانية', contractValueMinor: 1000, retentionPercent: 0, startDate: '2026-01-01', notes: '', confirmCommitmentOverBudget: true } as never)
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(4500)
  expect(S().getProjectCommitments(p.id).sources).toHaveLength(2)
})

it('عقد باطن: رفع قيمة عقد نشط يُحرس كالتزام إضافي، وإقفال العقد (إفراج المحتجز) يحرر ما تبقى', () => {
  const p = project()
  S().setProjectBudget(p.id, [{ kind: 'subcontract', amountMinor: 5000 }])
  const sc = S().addSubContract({ projectId: p.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 3000, retentionPercent: 10, startDate: '2026-01-01', notes: '' } as never)
  expect(() => S().updateSubContract(sc.id, { contractValueMinor: 5001 })).toThrow(CommitmentOverBudgetError)
  expect(S().subContracts[0].contractValueMinor).toBe(3000)
  // التخفيض لا يُحرس (يحرر التزامًا) — والرفع ضمن المتاح يمرّ بلا تأكيد
  S().updateSubContract(sc.id, { contractValueMinor: 2000 })
  S().updateSubContract(sc.id, { contractValueMinor: 4500 })
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(4500)
  S().addSubCertificate({ contractId: sc.id, amountMinor: 4000, description: 'أعمال' })
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(500)
  S().releaseSubRetention(sc.id, '1101')
  expect(S().subContracts[0].status).toBe('completed')
  expect(S().getProjectCommitments(p.id).totalMinor).toBe(0)
})
