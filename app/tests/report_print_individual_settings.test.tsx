import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DEFAULT_REPORT_PRINT, renderReportShell, reportSettingsKey } from '../src/core/reportPrint.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'
import { ThermalPreview } from '../src/ui/components/ThermalPreview.tsx'
import { printHtml } from '../src/ui/print/printReceipt.ts'
const initial = useAppStore.getState()
const report = (title: string) => renderReportShell({ title, subtitle: '', companyName: 'شركة', bodyHtml: '<p>بيانات</p>', settings: useAppStore.getState().reportPrint })
afterEach(() => { cleanup(); usePrintPreview.getState().closePreview(); useAppStore.getState().setActiveBranchContext(null); useAppStore.getState().removeBranchBusinessProfile(83); useAppStore.setState(initial) })
it('يحفظ إعداد تقرير وحده ويعيد فتحه دون تغيير تقرير آخر أو الفاتورة', async () => {
 useAppStore.setState({ reportPrint: DEFAULT_REPORT_PRINT, baseReportPrint: DEFAULT_REPORT_PRINT })
 const initialInvoice = useAppStore.getState().baseReceipt
 render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
 act(() => printHtml(report('ميزان المراجعة')))
 expect(usePrintPreview.getState().handle?.reportKey).toBe(reportSettingsKey('ميزان المراجعة'))
 fireEvent.click(document.querySelector('[data-thermal-settings]')!)
 fireEvent.change(screen.getByLabelText('لون التقرير'), { target: { value: '#abcdef' } })
 fireEvent.change(screen.getByLabelText('ورق التقرير'), { target: { value: 'A5' } })
 await waitFor(() => expect(usePrintPreview.getState().handle?.html).toContain('#abcdef'))
 expect(useAppStore.getState().baseReceipt).toEqual(initialInvoice)
 expect(useAppStore.getState().reportPrint.paper).toBe('A4')
 expect(report('ميزان المراجعة')).toContain('#abcdef')
 expect(report('ميزان المراجعة')).toContain('size: A5')
 expect(report('دفتر اليومية')).not.toContain('#abcdef')
 expect(report('دفتر اليومية')).toContain('size: A4')
})
it('إعدادات التقرير لا تنتقل من الرئيسي لفرع جديد', () => {
 useAppStore.setState({ reportPrint: DEFAULT_REPORT_PRINT, baseReportPrint: DEFAULT_REPORT_PRINT })
 const key = reportSettingsKey('ميزان المراجعة')
 const base = useAppStore.getState().reportPrint
 useAppStore.getState().updateReportPrint({ reportOverrides: { [key]: { ...base, footerText: 'خاص بالرئيسي' } } })
 expect(report('ميزان المراجعة')).toContain('خاص بالرئيسي')
 useAppStore.getState().setActiveBranchContext({ id: 83, nameAr: 'فرع آخر', isMain: false, warehouseId: 2 })
 expect(report('ميزان المراجعة')).not.toContain('خاص بالرئيسي')
 useAppStore.getState().setActiveBranchContext(null)
 expect(report('ميزان المراجعة')).toContain('خاص بالرئيسي')
})
it('المعرّف الثابت يحفظ تفضيل نوع التقرير عند تغيّر رقم المستند', () => {
 const key = reportSettingsKey('project-expense-document')
 const base = { ...DEFAULT_REPORT_PRINT, reportOverrides: { [key]: { ...DEFAULT_REPORT_PRINT, footerText: 'تفضيل المستند' } } }
 const make = (title: string) => renderReportShell({ settingsId: 'project-expense-document', title, subtitle: '', companyName: 'شركة', bodyHtml: '', settings: base })
 expect(make('مصروف مشروع 1')).toContain('تفضيل المستند')
 expect(make('مصروف مشروع 2')).toContain('تفضيل المستند')
 expect(renderReportShell({ settingsId: 'other-document', title: 'مصروف مشروع 1', subtitle: '', companyName: 'شركة', bodyHtml: '', settings: base })).not.toContain('تفضيل المستند')
})
