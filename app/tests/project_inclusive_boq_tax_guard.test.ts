import { afterEach, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
const original = useRawDataStore.getState(), app = useAppStore.getState()
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })
it('يمنع احتساب سعر بند شامل كصافٍ وإضافة الضريبة مجدداً بلا أي قيد أو تغيير تقدم', () => {
 useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'SA', activityId: 'contracting', allowNegativeTreasury: true } })
 useRawDataStore.setState({ ...original, projects: [], projectExtracts: [], boqItems: [], journal: [], branches: [], activeBranchId: null, currentUserId: null, changeOrders: [], clientAdvances: [], projectSurveys: [] })
 const s = useRawDataStore.getState()
 const project = s.addProjectWithBoq({ nameAr: 'تجربة', clientName: '', retentionPercent: 0, startDate: '2026-01-01', notes: '', contractValueMinor: 100000, contractGrossMinor: 115000, contractVatPercent: 15 }, [{ code: 'A', descriptionAr: 'أعمال', unit: 'م', qty: 10, unitPriceMinor: 11500, estCostMinor: 0 }])
 const item = useRawDataStore.getState().boqItems[0]
 const baseline = useRawDataStore.getState()
 expect(() => s.addProjectExtract({ projectId: project.id, description: 'نسبة', payment: 'cash', vatPercent: 15, extractLines: [{ boqItemId: item.id, newProgressPercent: 50 }] })).toThrow(/شاملة للضريبة/)
 expect(() => s.addProjectExtract({ projectId: project.id, description: 'كمية', payment: 'cash', vatPercent: 15, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 5 }] })).toThrow(/شاملة للضريبة/)
 expect(useRawDataStore.getState().journal).toBe(baseline.journal)
 expect(useRawDataStore.getState().projectExtracts).toHaveLength(0)
 expect(useRawDataStore.getState().boqItems[0].progressPercent).toBe(0)
 // المسار الصافي اليدوي ليس مستخلصاً بندياً ولا يُمنع إذا لم توجد بنود سابقة.
 const manual = s.addProjectExtract({ projectId: project.id, description: 'صافي', payment: 'cash', vatPercent: 15, grossMinor: 50000 })
 expect(manual.totals).toMatchObject({ grossMinor: 50000, vatMinor: 7500, dueMinor: 57500 })
})
