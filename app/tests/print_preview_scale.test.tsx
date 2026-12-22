import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { applyPreviewScale } from '../src/ui/print/previewScale.ts'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'

const print = vi.hoisted(() => vi.fn())
vi.mock('../src/ui/print/printReceipt.ts', () => ({ printHtml: print }))
const { ThermalPreview } = await import('../src/ui/components/ThermalPreview.tsx')
afterEach(() => { cleanup(); usePrintPreview.getState().closePreview(); print.mockClear() })
it('يضيف المقياس للوثيقة دون حذف أو قص المحتوى ويقيده في المجال الآمن', () => {
 const source = '<html><head><title>فاتورة</title></head><body>بند أول وبند أخير</body></html>'
 expect(applyPreviewScale(source, 100)).toBe(source)
 expect(applyPreviewScale(source, 75)).toContain('zoom: 75%')
 expect(applyPreviewScale(source, 75)).toContain('بند أول وبند أخير')
 expect(applyPreviewScale(source, 1)).toContain('zoom: 40%')
 expect(applyPreviewScale(source, 500)).toContain('zoom: 120%')
})
it('الشريط يغير المعاينة ونفس النسبة تذهب للطباعة ثم يعاد الضبط للمستند التالي', async () => {
 render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
 act(() => { usePrintPreview.getState().openPreview({ html: '<html><head></head><body>بيانات حية</body></html>', wide: true }) })
 fireEvent.change(screen.getByLabelText('مقياس الطباعة'), { target: { value: '70' } })
 await waitFor(() => expect((screen.getByTitle('معاينة المستند') as HTMLIFrameElement).contentDocument?.documentElement.innerHTML).toContain('zoom: 70%'))
 fireEvent.click(document.querySelector('[data-thermal-print]')!)
 expect(print).toHaveBeenCalledOnce(); expect(print.mock.calls[0][0]).toContain('zoom: 70%'); expect(print.mock.calls[0][0]).toContain('بيانات حية')
 act(() => { usePrintPreview.getState().openPreview({ html: '<html><head></head><body>آخر</body></html>', wide: true }) })
 expect((screen.getByLabelText('مقياس الطباعة') as HTMLInputElement).value).toBe('100')
})
it('يتوقف عن الطباعة إذا فشل تحديث المستند ويستأنف بعد تصحيحه', () => {
 let valid = true
 const rebuild = () => { if (!valid) throw new Error('invalid'); return '<html><body>الصورة الحديثة</body></html>' }
 render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
 act(() => usePrintPreview.getState().openPreview({ html: rebuild(), wide: true, rebuild }))
 valid = false
 fireEvent.click(document.querySelector('[data-thermal-print]')!)
 expect(print).not.toHaveBeenCalled()
 expect(screen.getByRole('alert').textContent).toContain('الصورة المعروضة قديمة')
 expect((document.querySelector('[data-thermal-print]') as HTMLButtonElement).disabled).toBe(true)
 valid = true
 act(() => usePrintPreview.getState().refresh())
 fireEvent.click(document.querySelector('[data-thermal-print]')!)
 expect(print).toHaveBeenCalledOnce()
 expect(print.mock.calls[0][0]).toContain('الصورة الحديثة')
})
it('تقدير A4 يصغّر المستند القريب من صفحة ويحافظ على الطويل والتغيير اليدوي', async () => {
 const { estimateA4Scale } = await import('../src/ui/print/previewScale.ts')
 expect(estimateA4Scale(560, 500)).toBe(100)
 expect(estimateA4Scale(560, 900)).toBe(80)
 expect(estimateA4Scale(560, 3000)).toBe(100)
 expect(estimateA4Scale(0, 0)).toBe(100)
})
it('يبدأ تقدير A4 تلقائياً ويحترم تعديل المستخدم بعد ذلك', async () => {
 render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
 act(() => usePrintPreview.getState().openPreview({ html: '<html><head></head><body>بيانات</body></html>', wide: true }))
 const frame = screen.getByTitle('معاينة المستند') as HTMLIFrameElement
 const body = frame.contentDocument!.body
 const measure = vi.spyOn(body, 'getBoundingClientRect').mockReturnValue({ width: 560, height: 900, x: 0, y: 0, top: 0, left: 0, right: 560, bottom: 900, toJSON: () => ({}) } as DOMRect)
 try {
   await waitFor(() => expect((screen.getByLabelText('مقياس الطباعة') as HTMLInputElement).value).toBe('80'))
   fireEvent.change(screen.getByLabelText('مقياس الطباعة'), { target: { value: '100' } })
   await waitFor(() => expect((screen.getByLabelText('مقياس الطباعة') as HTMLInputElement).value).toBe('100'))
 } finally { measure.mockRestore() }
})
it('إعدادات التقرير السريعة تغيّر التقارير فقط ولا ترث الطباعة الصامتة للفاتورة', async () => {
 const { useAppStore } = await import('../src/stores/app.store.ts')
 const initial = useAppStore.getState()
 try {
  initial.updateReceipt({ silentPrint: true, accentColor: '#112233' })
  render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
  act(() => usePrintPreview.getState().openPreview({ html: '<html><body>تقرير</body></html>', wide: true, settingsKind: 'report', rebuild: () => `<html><body>${useAppStore.getState().reportPrint.accentColor}</body></html>` }))
  fireEvent.click(document.querySelector('[data-thermal-settings]')!)
  expect(document.querySelector('[data-report-quick-settings]')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('لون التقرير'), { target: { value: '#abcdef' } })
  expect(useAppStore.getState().reportPrint.accentColor).toBe('#abcdef')
  expect(useAppStore.getState().receipt.accentColor).toBe('#112233')
  await waitFor(() => expect(usePrintPreview.getState().handle?.html).toContain('#abcdef'))
  fireEvent.click(document.querySelector('[data-thermal-print]')!)
  expect(print.mock.calls.at(-1)?.[1]).toMatchObject({ silent: false, fromPreview: true })
 } finally { useAppStore.setState(initial) }
})
