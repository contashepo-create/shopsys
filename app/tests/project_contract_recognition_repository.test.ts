/**
 * البند 5 — المستودع: قيمة العقد الشاملة للضريبة تُفكّ مرة عند الإدخال، وأساس الاعتراف
 * (IFRS 15) يُحفظ بدليله ويرفض ما خالفه عند الإنشاء والتعديل — بلا أثر جزئي.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { renderProjectHtml } from '../src/ui/print/printProject.ts'

const S = () => useDataStore.getState()
const original = useDataStore.getState(), app = useAppStore.getState()

beforeEach(() => {
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', modules: ['contracting'] as never[] }
  useAppStore.setState({ setup, companySetup: setup })
  useDataStore.setState({ ...original, projects: [], projectExtracts: [], boqItems: [], branches: [], activeBranchId: null, currentUserId: null })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

const base = { nameAr: 'مبنى إداري', clientName: 'جهة حكومية', retentionPercent: 5, startDate: '2026-01-01', notes: '' }

describe('إنشاء مشروع بعقد شامل للضريبة وبأساس اعتراف موثق', () => {
  it('يخزّن الصافي كقيمة العقد ويحفظ الشاملة ونسبتها للتوثيق، مع الأساس ودليله', () => {
    const project = S().addProject({ ...base, contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15, revenueRecognition: 'over_time', revenueRecognitionEvidence: 'البند 3 — إنشاء على أرض الجهة' })
    expect(project).toMatchObject({ contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15, revenueRecognition: 'over_time', revenueRecognitionEvidence: 'البند 3 — إنشاء على أرض الجهة' })
    expect(S().projects[0]).toMatchObject({ id: project.id, revenueRecognition: 'over_time' })
    // المشروع القديم/الصافي: الحقول الجديدة غائبة لا مزعومة
    const plain = S().addProject({ ...base, nameAr: 'عقد صافٍ', contractValueMinor: 50_000 })
    expect(plain.contractGrossMinor).toBeUndefined()
    expect(plain.revenueRecognition).toBeUndefined()
  })

  it('يرفض الإجمالي الذي لا يطابق الصافي بعد فك الضريبة، أو نسبة بلا إجمالي، ولا يكتب شيئاً', () => {
    expect(() => S().addProject({ ...base, contractValueMinor: 100_001, contractGrossMinor: 115_000, contractVatPercent: 15 })).toThrow(/لا تطابق القيمة الشاملة/)
    expect(() => S().addProject({ ...base, contractValueMinor: 100_000, contractVatPercent: 15 })).toThrow(/تُسجَّلان معاً أو لا تُسجَّلان/)
    expect(() => S().addProject({ ...base, contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 115 })).toThrow(/نسبة ضريبة العقد غير صالحة/)
    expect(() => S().addProject({ ...base, contractValueMinor: 100_000, contractGrossMinor: 0, contractVatPercent: 15 })).toThrow(/قيمة العقد الشاملة غير صالحة/)
    expect(S().projects).toEqual([])
  })

  it('يرفض أساساً بلا دليل، ودليلاً بلا أساس، وأساساً مجهولاً', () => {
    expect(() => S().addProject({ ...base, contractValueMinor: 100_000, revenueRecognition: 'point_in_time' })).toThrow(/دليل أساس الاعتراف/)
    expect(() => S().addProject({ ...base, contractValueMinor: 100_000, revenueRecognitionEvidence: 'دليل بلا أساس' })).toThrow(/اختر أساس الاعتراف أولاً/)
    expect(() => S().addProject({ ...base, contractValueMinor: 100_000, revenueRecognition: 'monthly' as never, revenueRecognitionEvidence: 'x' })).toThrow(/أساس الاعتراف بالإيراد غير صالح/)
    expect(S().projects).toEqual([])
  })
})

describe('تعديل المشروع: الأساس يُحدَّث بدليله وبلا أثر عند الرفض', () => {
  it('يضيف الأساس لاحقاً ويغيّره، ويرفض التعديل الناقص دون تغيير المحفوظ', () => {
    const project = S().addProject({ ...base, contractValueMinor: 100_000 })
    const updated = S().updateProject(project.id, { revenueRecognition: 'point_in_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح' })
    expect(updated).toMatchObject({ revenueRecognition: 'point_in_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح' })
    expect(S().projects[0].revenueRecognition).toBe('point_in_time')
    // تغيير الأساس يُبقي دليله السابق؛ الدليل يُحذف صراحةً لا ضمنياً — فالرفض فقط عند إفراغه
    expect(S().updateProject(project.id, { revenueRecognition: 'over_time' })).toMatchObject({ revenueRecognition: 'over_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح' })
    expect(() => S().updateProject(project.id, { revenueRecognition: 'over_time', revenueRecognitionEvidence: '   ' })).toThrow(/دليل أساس الاعتراف/)
    expect(S().projects[0]).toMatchObject({ revenueRecognition: 'over_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح' })
    // إزالة الأساس تُبطل الدليل معه
    const cleared = S().updateProject(project.id, { revenueRecognition: null, revenueRecognitionEvidence: '' })
    expect(cleared).toMatchObject({ revenueRecognition: null, revenueRecognitionEvidence: '' })
    expect(() => S().updateProject(project.id, { revenueRecognition: null, revenueRecognitionEvidence: 'دليل يتيم' })).toThrow(/اختر أساس الاعتراف أولاً/)
  })

  it('قيمة العقد الشاملة تُسجَّل عند التعديل قبل أول مستخلص وترفض بعده (أمر التغيير هو الباب)', () => {
    const project = S().addProject({ ...base, contractValueMinor: 100_000 })
    const updated = S().updateProject(project.id, { contractValueMinor: 200_000, contractGrossMinor: 230_000, contractVatPercent: 15 })
    expect(updated).toMatchObject({ contractValueMinor: 200_000, contractGrossMinor: 230_000, contractVatPercent: 15 })
    S().addProjectExtract({ projectId: project.id, description: 'مستخلص أول', grossMinor: 50_000, vatPercent: 15, payment: 'cash' })
    expect(() => S().updateProject(project.id, { contractValueMinor: 300_000, contractGrossMinor: 345_000, contractVatPercent: 15 })).toThrow(/أمر تغيير/)
    expect(() => S().updateProject(project.id, { contractValueMinor: 200_000, contractGrossMinor: 253_000, contractVatPercent: 15 })).toThrow(/لا تطابق القيمة الشاملة/)
    expect(S().projects[0]).toMatchObject({ contractValueMinor: 200_000, contractGrossMinor: 230_000 })
  })
})

describe('جدول الكميات بعقد شامل للضريبة: أسعار البنود شاملة والصافي المفكوك هو قيمة العقد', () => {
  const line = { code: 'A', descriptionAr: 'أعمال', unit: 'م2', qty: 10, unitPriceMinor: 11_500, estCostMinor: 0 }
  it('الإنشاء يطابق مجموع البنود مع الشاملة، ويرفض الصافي غير المفكوك منها', () => {
    const project = S().addProjectWithBoq({ ...base, contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15 }, [line])
    expect(project).toMatchObject({ contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15 })
    expect(S().boqItems.map(item => [item.unitPriceMinor, item.projectId])).toEqual([[11_500, project.id]])
    // الصافي لا يطابق الشاملة بعد الفكّ ⇒ يُرفض من حارس الحقول أولاً (ولا يصل إلى مطابقة البنود)
    expect(() => S().addProjectWithBoq({ ...base, nameAr: 'خاطئ', contractValueMinor: 100_001, contractGrossMinor: 115_000, contractVatPercent: 15 }, [line])).toThrow(/لا تطابق القيمة الشاملة/)
    // الشاملة نفسها لا تساوي مجموع البنود ⇒ حارس البنود هو الرافض
    expect(() => S().addProjectWithBoq({ ...base, nameAr: 'خاطئ بنود', contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15 }, [{ ...line, unitPriceMinor: 10_000 }])).toThrow(/لا تطابق مجموع بنود المشروع/)
    expect(() => S().addProjectWithBoq({ ...base, nameAr: 'خاطئ 2', contractValueMinor: 100_000, contractGrossMinor: 120_000, contractVatPercent: 15 }, [line])).toThrow(/لا تطابق/)
    expect(S().projects).toHaveLength(1)
  })
  it('تعديل سعر بند يعيد فكّ الضريبة: الصافي والشاملة يتحدثان معاً', () => {
    const project = S().addProjectWithBoq({ ...base, contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15 }, [line])
    const updated = S().updateProjectWithBoq({ id: project.id, expectedFingerprint: S().previewProjectEditFingerprint(project.id), changes: {}, sections: [], lines: [{ ...line, unitPriceMinor: 23_000 }] })
    expect(updated).toMatchObject({ contractValueMinor: 200_000, contractGrossMinor: 230_000, contractVatPercent: 15 })
    expect(S().boqItems[0].unitPriceMinor).toBe(23_000)
  })
})

describe('طباعة بيان المشروع تُظهر الشاملة للضريبة وأساس الاعتراف', () => {
  it('القيمة الشاملة ونسبتها والأساس بدليله في المطبوع، وتنبيه حين لا أساس', () => {
    const project = S().addProject({ ...base, contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15, revenueRecognition: 'point_in_time', revenueRecognitionEvidence: 'البند 9 <تسليم>' })
    const html = renderProjectHtml({ shopName: 'شركة', project, items: [], orders: [], history: [], fmt: String, currency: 'ر.س' })
    expect(html).toContain('قيمة العقد كما وردت (شاملة 15٪)')
    expect(html).toContain('<b>115000 ر.س</b>')
    expect(html).toContain('أساس الاعتراف بالإيراد (IFRS 15):</b> عند نقطة زمنية (التسليم) — دليل العقد: البند 9 &lt;تسليم&gt;')
    const legacy = S().addProject({ ...base, nameAr: 'قديم', contractValueMinor: 100_000 })
    const legacyHtml = renderProjectHtml({ shopName: 'شركة', project: legacy, items: [], orders: [], history: [], fmt: String, currency: 'ر.س' })
    expect(legacyHtml).not.toContain('شاملة')
    expect(legacyHtml).toContain('غير محدد في بيانات المشروع')
  })
})
