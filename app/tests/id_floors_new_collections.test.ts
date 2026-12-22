/**
 * مراجعة 2026-12-12 (3) — أرضيات المعرّفات للمجموعات التي أُضيفت في 1.0.83/1.0.85.
 * القاعدة: بعد تصفير فرع تُحفظ أرضية كل مجموعة مُصفَّرة في `idFloors` (أكبر معرّف محذوف + 1)،
 * وأي إنشاء لاحق في المجموعة يجب أن يحترم الأرضية فلا يعود رقمٌ محذوف إلى سجل جديد.
 * المجموعات الخمس (تعديل المخصص · تخفيض الدين · تكلفة العقد · العقد الضعيف · إعادة فتح ختامي)
 * كانت تُنشئ بـ`nextId(state.X)` بلا أرضية — يُثبَّت هنا احترامها، مع حارس يمنع التراجع.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { BRANCH_WIPE_KEY_LABELS } from '../src/core/branchWipe.ts'
import { todayLocalIso } from '../src/core/time.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({
    ...app, fiscalYears: [],
    setup: { ...app.setup, completed: true, countryCode: 'SA', allowNegativeTreasury: true, activityId: 'contracting', modules: ['contracting'] as never, accountingMode: 'full', vatPercent: 15, taxRegistrationStatus: 'registered' },
  })
  useRawDataStore.setState({
    ...original, branches: [], activeBranchId: null, currentUserId: null, appUsers: [],
    customers: [], projects: [], boqItems: [], projectExtracts: [], journal: [], auditLog: [],
    eclRates: null, eclAdjustments: [], badDebtWriteOffs: [], contractCostAssets: [], onerousEstimates: [], finalExtractReopens: [],
    treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
  } as never)
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

describe('أرضيات المعرّفات بعد تصفير فرع: المجموعات الجديدة لا تعيد رقمًا محذوفًا', () => {
  it('ECL/BDW/CCA/العقد الضعيف/إعادة الفتح تبدأ فوق الأرضية المحفوظة في idFloors', () => {
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل قديم', phone: '', creditLimitMinor: 0, notes: '' })
    const customer = S().customers[0]
    S().postManualEntry({ date: '2026-01-15', description: 'مستخلص سابق', lines: [{ accountCode: '1104', debit: 100_000, credit: 0, partyKind: 'customer', partyId: customer.id }, { accountCode: '1101', debit: 0, credit: 100_000 }] })
    S().postManualEntry({ date: todayLocalIso(), description: 'عمولة وساطة', lines: [{ accountCode: '5113', debit: 12_000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 12_000 }] })
    const project = S().addProject({ nameAr: 'مشروع', clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 50_000, retentionPercent: 0, startDate: todayLocalIso(), notes: '' })
    const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'رصفة', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
    S().addProjectExtract({ projectId: project.id, description: 'حصر أول', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 400 }] } as never)
    S().addProjectExtract({ projectId: project.id, description: 'ختامي', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 1000 }] } as never)
    // كأن تصفير فرع حذف سجلات سابقة: الأرضية = أكبر معرّف محذوف + 1 = أول رقم يُنشأ بعدها
    useRawDataStore.setState({ idFloors: { eclAdjustments: 5, badDebtWriteOffs: 3, contractCostAssets: 4, onerousEstimates: 2, finalExtractReopens: 6 } } as never)

    S().setEclRates({ current: 1, d31_60: 5, d61_90: 20, over90: 50 })
    S().postEclAdjustment({ expectedAdjustmentMinor: S().getEclProvisionPreview().adjustmentMinor })
    expect(S().eclAdjustments.map((row) => [row.id, row.number])).toEqual([[5, 'ECL-0005']])

    S().postBadDebtWriteOff({ customerId: customer.id, amountMinor: 20_000, reason: 'إعسار', evidenceReference: 'حكم 123' })
    expect(S().badDebtWriteOffs.map((row) => [row.id, row.number])).toEqual([[3, 'BDW-0003']])

    const source = S().journal.find((row) => row.description === 'عمولة وساطة')!
    S().capitalizeContractCost({ kind: 'obtain', sourceEntryId: source.id, amountMinor: 12_000, projectId: null, amortization: 'straight_line', startDate: todayLocalIso(), endDate: '2027-12-31' })
    expect(S().contractCostAssets.map((row) => [row.id, row.number])).toEqual([[4, 'CCA-0004']])

    S().postOnerousEstimate({ projectId: project.id, completionCostMinor: 80_000, note: 'أساس: عروض الباطن' })
    expect(S().onerousEstimates.map((row) => row.id)).toEqual([2])

    S().setFinalExtractReopenEnabled(true)
    const reopened = S().reopenFinalExtract({ projectId: project.id, reason: 'أمر تغيير إضافي من الجهة', evidenceReference: 'CO-0003', confirmed: true })
    expect([reopened.id, reopened.number]).toEqual([6, 'RFX-0006'])
    // أرضية القيود أيضًا محفوظة: قيود هذه العمليات كلها فوق أكبر قيد قائم
    const ids = S().journal.map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('حارس: كل إنشاء مباشر من حالة المجموعات المُصفَّرة يمرّر idFloors', () => {
    const source = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    const offenders: string[] = []
    for (const key of Object.keys(BRANCH_WIPE_KEY_LABELS)) {
      const singleArgument = new RegExp(`nextId\\((?:state|s|get\\(\\))\\.${key}\\)`)
      if (singleArgument.test(source)) offenders.push(key)
    }
    expect(offenders).toEqual([])
  })
})
