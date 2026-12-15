/**
 * أرضيات معرّفات المجموعات المحلية (مراجعة 2026-12-14 — قرار المالك المفوَّض).
 * عقد التصفير في core/branchWipe.ts: «معرّفات ما حُذف لا تُعاد» — تُحفظ في idFloors.
 * 12 موضعًا كانت تنشئ معرّفات بـnextId(متغير محلي) بلا أرضية (custodyTxs · projectCosts ·
 * employeeAdvances · customers من مسار العيادة)، فبعد تصفير فرع تُعاد المعرّفات من 1 وقد
 * يشير سجل تدقيق أو دليل قديم إلى معرّف مُعاد استخدامه لسجل آخر.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()

beforeEach(() => {
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'EG', allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] } as never)
  // مجموعة فارغة (كأنها بعد تصفير) بأرضيات محفوظة من سجلات محذوفة
  useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], employees: [], employeeAdvances: [], projectCosts: [], projects: [], customers: [], journal: [], idFloors: { ...original.idFloors, projectCosts: 30, employeeAdvances: 20, customers: 50 } } as never)
  S().addEmployee({ nameAr: 'موظف', phone: '', roleId: 'cashier', salaryMinor: 30000, active: true } as never)
  S().addCustomer({ nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' } as never)
  S().addProject({ nameAr: 'مشروع', clientId: S().customers[0].id, clientName: 'عميل', contractValueMinor: 50000, retentionPercent: 0, startDate: '2026-01-01', notes: '' } as never)
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

describe('أرضيات المعرّفات للمجموعات المحلية', () => {
  it('تكلفة مشروع بعد التصفير: المعرّف لا يقل عن الأرضية (أكبر محذوف + 1) فلا يبدأ من 1', () => {
    const cost = S().addProjectCost({ projectId: S().projects[0].id, kind: 'other', amountMinor: 1000, payment: 'cash', description: 'تكلفة' } as never)
    expect(cost.id).toBeGreaterThanOrEqual(30) // الأرضية = أكبر معرّف محذوف + 1
  })

  it('سلفة موظف بعد التصفير: المعرّف لا يقل عن الأرضية فلا يُعاد استخدام معرّف محذوف', () => {
    const advance = S().grantEmployeeAdvance({ employeeId: S().employees[0].id, amountMinor: 1000, treasury: '1101', notes: '' } as never)
    expect(advance.id).toBeGreaterThanOrEqual(20)
  })

  it('ثابت: لا nextId بلا أرضية للمجموعات المحلية الثلاث (ولا عملاء مسار العيادة) في repo.ts', () => {
    const src = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    for (const key of ['custodyTxs', 'projectCosts', 'employeeAdvances', 'customers']) {
      expect(src, key).not.toMatch(new RegExp(`nextId\\(${key}\\)`))
      expect(src, key).toMatch(new RegExp(`nextId\\(${key}, state\\.idFloors\\?\\.${key} \\?\\? 0\\)`))
    }
  })
})
