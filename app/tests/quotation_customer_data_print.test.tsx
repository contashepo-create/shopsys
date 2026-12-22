/* عرض السعر 2026-12-05 (طلب المالك): بيانات العميل كاملة في المطبوع، الحقول غير المكتوبة لا تظهر
   ولا يظهر اسم حقل فارغ، بلا «كلام غير عملي»، ولا صف «طريقة الدفع» لمستند لا يُدفع، وإعدادات طباعة
   متاحة من القائمة والمحرر كالفاتورة. القرار الموثّق (customer_contact_document_history): المطبوع يعرض
   لقطة التواصل وقت الربط لا البطاقة الحالية — يُحترم هنا أيضاً. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'
import { QuotationsPage } from '../src/ui/pages/QuotationsPage.tsx'
import { A4_STYLES, DEFAULT_RECEIPT_SETTINGS, buildSimpleDocModel } from '../src/core/receipt.ts'
import { captureCustomerContact, documentCustomerLines } from '../src/core/customerProfile.ts'
import { renderInvoiceA4Html } from '../src/ui/print/printInvoiceA4.ts'
import { renderReceiptHtml } from '../src/ui/print/printReceipt.ts'

const raw = useRawDataStore.getState(), app = useAppStore.getState()
const cur = { code: 'SAR', symbol: 'ر.س', decimals: 2 as const, name: '' }
const CUSTOMER_NAME = 'شركة النور للتجارة'
const card = {
  ...EMPTY_EXTENDED, nameAr: CUSTOMER_NAME, creditLimitMinor: 0, notes: '', customerType: 'company' as const,
  phone: '0551234567', buildingNo: '1234', address: 'حي العليا', city: 'الرياض', postalCode: '12345',
  taxNumber: '300123456700003', commercialReg: '1010123456', email: '', nationalId: '',
  // البطاقة الحالية بعد الربط — المطبوع لا يعرضها (قرار لقطة التواصل)
  contactPerson: 'سارة', contactRole: 'مديرة', contactPhone: '050999', contactEmail: '',
}
const customer = { ...card, id: 1 }
const snapshot = captureCustomerContact({ ...customer, contactPerson: '<خالد>', contactRole: 'مدير مشتريات', contactPhone: '050123', contactEmail: '' }, '2026-11-01T00:00:00.000Z', 'المستخدم')
const quote = {
  id: 7, branchId: null, quoteNumber: 'QT-7', kind: 'quotation' as const, clientName: CUSTOMER_NAME, clientId: 1, customerContactHistory: [snapshot],
  titleAr: 'أعمال كهربائية', date: '2026-11-04', validUntil: '2027-01-01',
  lines: [{ nameAr: 'خدمة', descriptionAr: 'تفاصيل', qty: 1, unitAr: 'قطعة', unitPriceMinor: 1000, estCostMinor: 0, vatPercent: 0 }],
  status: 'draft' as const, notes: '', projectId: null, winProbability: 50, bidBondMinor: 0,
}

const quotationModel = () => buildSimpleDocModel({
  docTitle: 'عرض سعر', invoiceNumber: quote.quoteNumber, refCode: 'QT', dateIso: quote.date, partyLabel: quote.clientName,
  customerLines: documentCustomerLines(customer, quote.customerContactHistory, quote.clientId), paymentLabel: '',
  meta: [{ label: 'عنوان الأعمال', value: quote.titleAr }, { label: 'ساري حتى', value: quote.validUntil }],
  rows: quote.lines.map((l) => ({ nameAr: `${l.nameAr} — ${l.descriptionAr}`, qty: l.qty, unitPriceMinor: l.unitPriceMinor, totalMinor: l.qty * l.unitPriceMinor })),
  totalMinor: 1000, paidMinor: 1000, operatorName: 'الموظف', settings: DEFAULT_RECEIPT_SETTINGS, tax: { label: 'الضريبة', minor: 0, baseMinor: 1000 },
})

beforeEach(() => {
  useAppStore.getState().setActiveBranchContext(null)
  useAppStore.setState({ setup: { ...app.setup, activityId: 'contracting' as const, countryCode: 'SA', modules: ['contracting'] as typeof app.setup.modules }, companySetup: { ...app.setup, activityId: 'contracting' as const, countryCode: 'SA', modules: ['contracting'] as typeof app.setup.modules }, receipt: { ...app.receipt, silentPrint: false, showOperator: true } })
  useRawDataStore.setState({ ...raw, branches: [], activeBranchId: null, currentUserId: null, loggedOut: false, customers: [customer], projects: [], projectDeletionRecords: [], quotations: [quote], quotationDeletionRecords: [], projectExtracts: [], clientAdvances: [], boqItems: [] })
})
afterEach(() => { cleanup(); usePrintPreview.getState().closePreview(); useRawDataStore.setState(raw); useAppStore.setState(app) })

describe('documentCustomerLines — الحقول الممتلئة فقط', () => {
  it('كل حقل ممتلئ سطر «تسمية: قيمة»، والتواصل من لقطة الربط لا من البطاقة الحالية', () => {
    const lines = documentCustomerLines(customer, quote.customerContactHistory, 1)
    expect(lines).toEqual([
      'نوع العميل: شركة', 'الجوال: 0551234567', 'العنوان: 1234، حي العليا، الرياض 12345',
      'الرقم الضريبي: 300123456700003', 'السجل التجاري: 1010123456',
      'مسؤول التواصل: <خالد> (مدير مشتريات)', 'هاتف التواصل: 050123',
    ])
    expect(lines.join('\n')).not.toContain('سارة')
    expect(lines.join('\n')).not.toContain('050999')
  })
  it('لا تسمية حقل فارغ ولا نص «غير محدد»/«عند الربط»/«لم تُحفظ»', () => {
    const lines = documentCustomerLines({ ...customer, phone: '', address: '', city: '', buildingNo: '', postalCode: '', taxNumber: '', commercialReg: '' }, undefined, 1)
    expect(lines).toEqual(['نوع العميل: شركة', 'مسؤول التواصل: سارة (مديرة)', 'هاتف التواصل: 050999'])
    const empty = documentCustomerLines({ ...EMPTY_EXTENDED, nameAr: 'فارغ', customerType: undefined }, undefined, null)
    expect(empty).toEqual([])
    const text = [...lines, ...empty].join('\n')
    for (const banned of ['غير محدد', 'عند الربط', 'لم تُحفظ', 'البريد:', 'الهوية/الإقامة:', '—\n']) expect(text).not.toContain(banned)
  })
  it('بطاقة غير موجودة (عميل حر) لا تنتج سطوراً', () => {
    expect(documentCustomerLines(undefined, undefined, null)).toEqual([])
    expect(documentCustomerLines(null, [snapshot], 1)).toEqual([])
  })
})

describe('طباعة عرض السعر A4 — كل الأنماط', () => {
  for (const paper of ['a4', 'a5'] as const) for (const style of A4_STYLES) it(`${style.id}/${paper}: بيانات العميل كاملة + عنوان الأعمال وسريانه + بلا طريقة دفع`, () => {
    const html = renderInvoiceA4Html(quotationModel(), cur, { ...DEFAULT_RECEIPT_SETTINGS, a4Style: style.id, showOperator: false }, paper)
    for (const expected of ['شركة النور للتجارة', 'نوع العميل: شركة', 'الجوال: 0551234567', 'العنوان: 1234، حي العليا، الرياض 12345', 'الرقم الضريبي: 300123456700003', 'السجل التجاري: 1010123456', 'مسؤول التواصل: &lt;خالد&gt; (مدير مشتريات)', 'هاتف التواصل: 050123', 'عنوان الأعمال', 'أعمال كهربائية', 'ساري حتى', '2027-01-01', 'QT-7']) expect(html).toContain(expected)
    for (const banned of ['طريقة الدفع', '<خالد>', 'سارة', '050999', 'عند الربط', 'غير محدد', 'لم تُحفظ', 'مدفوع', 'متبقي']) expect(html).not.toContain(banned)
    expect(html).toContain('class="cl"')
  })
  it('الفاتورة بلا customerLines/meta لا تتغير: لا سطور عميل إضافية، وصف الدفع يظهر مع تسمية غير فارغة', () => {
    const invoice = buildSimpleDocModel({ docTitle: 'فاتورة ضريبية', invoiceNumber: 'INV-1', refCode: '', dateIso: '2026-11-04', partyLabel: CUSTOMER_NAME, paymentLabel: 'نقدي', rows: [{ nameAr: 'صنف', qty: 1, unitPriceMinor: 1000, totalMinor: 1000 }], totalMinor: 1000, paidMinor: 1000, settings: DEFAULT_RECEIPT_SETTINGS })
    const html = renderInvoiceA4Html(invoice, cur, { ...DEFAULT_RECEIPT_SETTINGS, a4Style: 'modern' })
    expect(html).toContain('طريقة الدفع')
    expect(html).toContain('نقدي')
    expect(html).not.toContain('class="cl"')
    expect(html).not.toContain('الرقم الضريبي:')
  })
})

describe('طباعة عرض السعر الحرارية', () => {
  it('سطور العميل + عنوان الأعمال وسريانه، وبلا طريقة دفع', () => {
    const html = renderReceiptHtml(quotationModel(), cur, { ...DEFAULT_RECEIPT_SETTINGS, showOperator: false })
    for (const expected of ['شركة النور للتجارة', 'الجوال: 0551234567', 'الرقم الضريبي: 300123456700003', 'مسؤول التواصل: &lt;خالد&gt; (مدير مشتريات)', 'عنوان الأعمال', 'ساري حتى', '2027-01-01']) expect(html).toContain(expected)
    for (const banned of ['طريقة الدفع', 'سارة', 'عند الربط', 'غير محدد']) expect(html).not.toContain(banned)
  })
})

describe('صفحة عروض الأسعار — إعدادات الطباعة والطباعة ببيانات العميل', () => {
  it('رأس القائمة: زر «إعدادات الطباعة» يفتح النافذة السريعة', () => {
    render(<MemoryRouter><QuotationsPage /></MemoryRouter>)
    expect(document.querySelector('[data-print-settings-popup]')).toBeNull()
    fireEvent.click(screen.getByTitle(/إعدادات الطباعة السريعة/))
    expect(document.querySelector('[data-print-settings-popup]')).toBeTruthy()
  })
  it('زر الطباعة في القائمة يفتح المعاينة ببيانات العميل الكاملة وتتبع تعديل البطاقة (الهوية الرسمية) دون البطاقة الحالية للتواصل', () => {
    render(<MemoryRouter><QuotationsPage /></MemoryRouter>)
    fireEvent.click(screen.getByTitle('طباعة العرض (A4)'))
    const preview = usePrintPreview.getState().handle!
    expect(preview.html).toContain('الجوال: 0551234567')
    expect(preview.html).toContain('الرقم الضريبي: 300123456700003')
    expect(preview.html).toContain('مسؤول التواصل: &lt;خالد&gt; (مدير مشتريات)')
    expect(preview.html).not.toContain('سارة')
    expect(preview.html).not.toContain('طريقة الدفع')
    act(() => { useRawDataStore.setState({ customers: [{ ...customer, phone: '0500000000' }] }) })
    const rebuilt = preview.rebuild?.() ?? ''
    expect(rebuilt).toContain('الجوال: 0500000000')
    expect(rebuilt).not.toContain('0551234567')
    expect(rebuilt).toContain('&lt;خالد&gt;')
  })
  it('المحرر: زر إعدادات الطباعة في الإطار + المعاينة تعرض بيانات العميل المختار', () => {
    render(<MemoryRouter><QuotationsPage /></MemoryRouter>)
    fireEvent.click(screen.getByTitle('فتح العرض وتعديله'))
    fireEvent.click(document.querySelector('[data-print-settings-button]')!)
    expect(document.querySelector('[data-print-settings-popup]')).toBeTruthy()
    fireEvent.click(screen.getAllByLabelText('إغلاق النافذة').at(-1)!)
    expect(document.querySelector('[data-print-settings-popup]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /معاينة/ }))
    const preview = usePrintPreview.getState().handle!
    expect(preview.html).toContain('السجل التجاري: 1010123456')
    expect(preview.html).toContain('هاتف التواصل: 050123')
    expect(preview.html).not.toContain('طريقة الدفع')
    expect(preview.html).not.toContain('عميل غير محدد')
  })
})
