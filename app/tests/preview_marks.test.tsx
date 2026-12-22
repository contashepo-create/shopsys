import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { applyPreviewMarks } from '../src/ui/print/previewMarks.ts'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'
import { useRawDataStore } from '../src/data/repo.ts'
const print = vi.hoisted(() => vi.fn())
vi.mock('../src/ui/print/printReceipt.ts', () => ({ printHtml: print }))
const { ThermalPreview } = await import('../src/ui/components/ThermalPreview.tsx')
const initial = useRawDataStore.getState()
const signature = 'data:image/png;base64,' + 'AAAA'.repeat(30)
const body = '<html><head><title>تقرير</title></head><body>المحتوى</body></html>'
afterEach(() => { cleanup(); usePrintPreview.getState().closePreview(); useRawDataStore.setState(initial); print.mockClear() })
it('الطبقة اختيارية ومقيدة؛ لا روابط أو SVG أو سمات قابلة للحقن ولا تتكرر على الصفحات', () => {
 expect(applyPreviewMarks(body, [])).toBe(body)
 expect(applyPreviewMarks(body, [{ dataUrl: 'https://example.org/a.png', x: 0, y: 0, width: 30 }])).toBe(body)
 expect(applyPreviewMarks(body, [{ dataUrl: 'data:image/svg+xml;base64,AAAA', x: 0, y: 0, width: 30 }])).toBe(body)
 const html = applyPreviewMarks(body, [{ dataUrl: signature, x: 200, y: -10, width: Infinity }])
 expect(html).toContain('left:90%'); expect(html).toContain('top:0mm'); expect(html).toContain('width:30mm')
 expect(html).toContain(signature); expect(html).toContain('المحتوى'); expect(html).not.toContain('position:fixed')
 expect(applyPreviewMarks('نص بلا body', [{ dataUrl: signature, x: 0, y: 0, width: 30 }])).toBe('نص بلا body')
})
it('المعاينة تطبع التوقيع والختم بالموقع المختار وتنظف الصور عند فتح مستند جديد', async () => {
 useRawDataStore.setState({ ...initial, loggedOut: false, currentUserId: null, userPrefs: { owner: { signatureImageDataUrl: signature } } })
 render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
 act(() => usePrintPreview.getState().openPreview({ html: body, wide: true }))
 fireEvent.click(screen.getByText('إضافة صورة توقيعي'))
 fireEvent.change(screen.getByLabelText('موضع التوقيع الأفقي'), { target: { value: '20' } })
 fireEvent.change(screen.getByLabelText('موضع التوقيع الرأسي'), { target: { value: '55' } })
 fireEvent.change(screen.getByLabelText('صورة الختم'), { target: { files: [new File(['stamp'], 'stamp.png', { type: 'image/png' })] } })
 await waitFor(() => expect(screen.getByLabelText('موضع الختم الأفقي')).toBeTruthy())
 fireEvent.change(screen.getByLabelText('موضع الختم الرأسي'), { target: { value: '80' } })
 const frame = screen.getByTitle('معاينة المستند') as HTMLIFrameElement
 await waitFor(() => expect(frame.contentDocument?.querySelectorAll('[data-preview-mark-layer] img')).toHaveLength(2))
 fireEvent.click(document.querySelector('[data-thermal-print]')!)
 const sent = print.mock.calls.at(-1)?.[0] as string
 expect(sent).toContain(signature); expect(sent).toContain('top:55mm'); expect(sent).toContain('top:80mm')
 act(() => usePrintPreview.getState().openPreview({ html: body, wide: true }))
 expect((screen.getByRole('checkbox', { name: 'إضافة صورة توقيعي' }) as HTMLInputElement).checked).toBe(false)
 expect(screen.queryByLabelText('موضع الختم الرأسي')).toBeNull()
})
it('يرفض الطباعة عند تعذر وضع الصور في مستند بلا وسم body', () => {
 useRawDataStore.setState({ ...initial, loggedOut: false, currentUserId: null, userPrefs: { owner: { signatureImageDataUrl: signature } } })
 render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
 act(() => usePrintPreview.getState().openPreview({ html: 'نص فقط', wide: true }))
 fireEvent.click(screen.getByText('إضافة صورة توقيعي'))
 expect((document.querySelector('[data-thermal-print]') as HTMLButtonElement).disabled).toBe(true)
 expect(screen.getByRole('alert').textContent).toContain('أزلها')
 expect(print).not.toHaveBeenCalled()
})
it('لا تتسرب صورة ختم متأخرة إلى مستند جديد في نفس جلسة المستخدم', () => {
 const readers: Array<{ result: string | null; onload: (() => void) | null }> = []
 class DelayedReader {
  result: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor() { readers.push(this) }
  readAsDataURL() { /* يتحكم الاختبار بتوقيت الانتهاء */ }
 }
 vi.stubGlobal('FileReader', DelayedReader)
 try {
  render(<MemoryRouter><ThermalPreview /></MemoryRouter>)
  act(() => usePrintPreview.getState().openPreview({ html: body, wide: true }))
  fireEvent.change(screen.getByLabelText('صورة الختم'), { target: { files: [new File(['stamp'], 'stamp.png', { type: 'image/png' })] } })
  act(() => usePrintPreview.getState().openPreview({ html: body.replace('المحتوى', 'مستند آخر'), wide: true }))
  act(() => { readers[0].result = signature; readers[0].onload?.() })
  expect(screen.queryByLabelText('موضع الختم الرأسي')).toBeNull()
  fireEvent.click(document.querySelector('[data-thermal-print]')!)
  expect(print.mock.calls.at(-1)?.[0]).not.toContain(signature)
 } finally { vi.unstubAllGlobals() }
})
