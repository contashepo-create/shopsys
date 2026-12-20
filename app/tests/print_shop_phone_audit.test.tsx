import { afterEach, expect, it } from 'vitest'
import { act as actBranch, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { A4_STYLES, DEFAULT_RECEIPT_SETTINGS, buildSimpleDocModel, thermalPrintSnapshot } from '../src/core/receipt.ts'
import { renderInvoiceA4Html } from '../src/ui/print/printInvoiceA4.ts'
import { renderReceiptHtml } from '../src/ui/print/printReceipt.ts'
import { buildModelHtml, printModelWithTemplate } from '../src/ui/print/printDoc.ts'
import { QuickPrintSettings } from '../src/ui/components/QuickPrintSettings.tsx'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'
import { useAppStore, resolveBranchAppSettings } from '../src/stores/app.store.ts'
const initial = useAppStore.getState()
const cur = { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
const settings = { ...DEFAULT_RECEIPT_SETTINGS, identityPhone: '010 1234 5678', headerLines: ['العنوان: الرياض', 'الهاتف: 010 1234 5678', '01012345678', 'الرقم الضريبي: 99912345', 'جوال: 0555000022'] }
const model = buildSimpleDocModel({ docTitle: 'فاتورة', invoiceNumber: 'S-1', refCode: '', dateIso: '2026-11-05', partyLabel: 'عميل', paymentLabel: 'نقدي', rows: [], totalMinor: 0, paidMinor: 0, settings })
afterEach(() => { cleanup(); usePrintPreview.getState().closePreview(); useAppStore.setState(initial) })
it('يخفي هاتف هوية المنشأة والترويسة المسماة في كل قوالب الفاتورة ويعيدهما عند تفعيله', () => {
 for (const style of A4_STYLES) for (const paper of ['a4', 'a5'] as const) {
  const options = { ...settings, a4Style: style.id }
  const visible = renderInvoiceA4Html(model, cur, options, paper)
  const hidden = renderInvoiceA4Html(model, cur, { ...options, showShopPhone: false }, paper)
  expect(visible).toContain('010 1234 5678')
  expect(hidden).not.toContain('010 1234 5678')
  expect(hidden).not.toContain('01012345678')
  expect(hidden).not.toContain('0555000022')
  expect(hidden).toContain('العنوان: الرياض')
  expect(hidden).toContain('99912345')
 }
 const hidden = renderReceiptHtml(model, cur, { ...settings, showShopPhone: false })
 expect(hidden).not.toContain('01012345678')
 expect(hidden).not.toContain('0555000022')
 expect(hidden).toContain('99912345')
 for (const template of ['thermal', 'a4', 'a5', 'tax', 'compact', 'delivery'] as const) expect(buildModelHtml(model, cur, { ...settings, showShopPhone: false }, template)).not.toContain('010 1234 5678')
})
it('تغير لوحة المعاينة الخيار وتعيد بناء المستند دون تغيير نموذج الفرع الآخر', () => {
 useAppStore.setState({ receipt: settings })
 printModelWithTemplate(model, cur, settings, 'a4')
 const preview = usePrintPreview.getState().handle!
 expect(preview.html).toContain('010 1234 5678')
 render(<QuickPrintSettings wide />)
 fireEvent.click(screen.getByLabelText('هاتف المنشأة'))
 expect(useAppStore.getState().receipt.showShopPhone).toBe(false)
 expect(preview.rebuild?.()).not.toContain('010 1234 5678')
 fireEvent.click(screen.getByLabelText('هاتف المنشأة'))
 expect(preview.rebuild?.()).toContain('010 1234 5678')
})
it('حل هوية المنشأة يحفظ الهاتف في النموذج ويظهر الافتراضي حتى للخيارات القديمة', () => {
 const state = useAppStore.getState()
 const resolved = resolveBranchAppSettings({ ...state, companySetup: { ...state.companySetup, phone: '01012345678' } }, null)
 expect(resolved.receipt.identityPhone).toBe('01012345678')
 expect(resolved.receipt.headerLines).toContain('الهاتف: 01012345678')
 const legacy = { ...settings, showShopPhone: undefined } as unknown as typeof settings
 expect(renderReceiptHtml(model, cur, legacy)).toContain('010 1234 5678')
})
it('تغيير إعدادات الرول يفصل تصميمه عن A4 ويحافظ على هوية الفرع والسلوك القديم', () => {
 useAppStore.setState({ receipt: settings, baseReceipt: settings })
 render(<QuickPrintSettings />)
 fireEvent.change(document.querySelector('[data-quick-paper]')!, { target: { value: '58' } })
 fireEvent.click(screen.getByLabelText('هاتف المنشأة'))
 const current = useAppStore.getState().receipt
 expect(current.paperWidth).toBe('80')
 expect(current.showShopPhone).toBe(true)
 expect(current.thermalPrint).toMatchObject({ paperWidth: '58', showShopPhone: false })
 expect(renderReceiptHtml(model, cur, current)).toContain('size: 48mm auto')
 expect(renderReceiptHtml(model, cur, current)).not.toContain('010 1234 5678')
 expect(renderReceiptHtml(model, cur, current)).toContain('99912345')
 expect(renderInvoiceA4Html(model, cur, current)).toContain('010 1234 5678')
 useAppStore.getState().updateReceipt({ showShopPhone: false, accentColor: '#aabbcc' })
 fireEvent.click(screen.getByLabelText('هاتف المنشأة'))
 const changed = useAppStore.getState().receipt
 expect(changed.showShopPhone).toBe(false)
 expect(changed.thermalPrint?.showShopPhone).toBe(true)
 expect(changed.thermalPrint?.accentColor).toBe(settings.accentColor)
 expect(renderReceiptHtml(model, cur, changed)).toContain('010 1234 5678')
 expect(renderInvoiceA4Html(model, cur, changed)).not.toContain('010 1234 5678')
 expect(renderReceiptHtml(model, cur, settings)).toContain('size: 72mm auto')
})
it('إعدادات الرول تحفظ لكل فرع دون تعديل إعداد الفرع الرئيسي', () => {
 useAppStore.getState().setActiveBranchContext(null)
 useAppStore.getState().updateReceipt({ ...settings, thermalPrint: undefined })
 render(<QuickPrintSettings />)
 fireEvent.change(document.querySelector('[data-quick-paper]')!, { target: { value: '58' } })
 expect(useAppStore.getState().receipt.thermalPrint?.paperWidth).toBe('58')
 actBranch(() => useAppStore.getState().setActiveBranchContext({ id: 82, nameAr: 'فرع اختبار', isMain: false, warehouseId: 2 }))
 fireEvent.change(document.querySelector('[data-quick-paper]')!, { target: { value: '80' } })
 expect(useAppStore.getState().receipt.thermalPrint?.paperWidth).toBe('80')
 actBranch(() => useAppStore.getState().setActiveBranchContext(null))
 expect(useAppStore.getState().receipt.thermalPrint?.paperWidth).toBe('58')
 useAppStore.getState().removeBranchBusinessProfile(82)
})
it('تذييل الرول مستقل عن A4 ويحافظ على مرجع المستند', () => {
 useAppStore.setState({ receipt: settings, baseReceipt: settings })
 render(<QuickPrintSettings />)
 fireEvent.change(document.querySelector('[data-quick-footer]')!, { target: { value: 'تذييل حراري منفصل' } })
 const current = useAppStore.getState().receipt
 expect(current.footerText).toBe(settings.footerText)
 expect(current.thermalPrint?.footerText).toBe('تذييل حراري منفصل')
 const withRef = { ...model, footerText: `مرجع 123 — ${settings.footerText}` }
 expect(renderReceiptHtml(withRef, cur, current)).toContain('مرجع 123 — تذييل حراري منفصل')
 expect(renderInvoiceA4Html(withRef, cur, current)).toContain(settings.footerText)
 expect(renderInvoiceA4Html(withRef, cur, current)).not.toContain('تذييل حراري منفصل')
})
it('ملخص ضريبة الرول مستقل حتى عندما تخفي فاتورة A4 ملخصها', () => {
 const thermalOff = { ...settings, showTaxSummary: true, thermalPrint: { ...thermalPrintSnapshot(settings), showTaxSummary: false } }
 const taxable = { ...model, taxLabel: 'ضريبة 15٪', taxLabelWhenVisible: 'ضريبة 15٪', taxMinor: 1500, taxBaseMinor: 10000 }
 expect(renderReceiptHtml(taxable, cur, thermalOff)).not.toContain('ضريبة 15٪')
 expect(renderInvoiceA4Html(taxable, cur, thermalOff)).toContain('ضريبة 15٪')
 const largeOff = { ...settings, showTaxSummary: false, thermalPrint: { ...thermalPrintSnapshot(settings), showTaxSummary: true } }
 expect(renderReceiptHtml({ ...taxable, taxLabel: null }, cur, largeOff)).toContain('ضريبة 15٪')
 expect(renderInvoiceA4Html({ ...taxable, taxLabel: null }, cur, largeOff)).not.toContain('ضريبة 15٪')
})
