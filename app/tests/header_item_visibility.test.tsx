/**
 * إظهار/إخفاء كل بند من بنود الترويسة (طلب المالك 2026-12-06):
 *  • سطور المنشأة الحرة: مفتاح لكل سطر (headerLineItems) ويُحترم في كل القوالب
 *  • بنود هوية المنشأة المولّدة (العنوان/الهاتف/البريد/الرقم الضريبي/السجل): مفتاح لكل بند
 *  • اسم المنشأة: مفتاح مستقل (showCompanyName) في الحراري وA4 بكل أنماطه
 *  • بنود بيانات العميل: مفتاح لكل بند؛ في عرض السعر يُطبَّق مباشرة، وفي فاتورة
 *    البيع فقط بعد تفعيل «بيانات العميل التفصيلية» (showCustomerDetails) حتى لا يتغير
 *    شكل الفاتورة القائم افتراضياً.
 */
import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import {
  A4_STYLES, DEFAULT_RECEIPT_SETTINGS, buildReceiptModel, buildSimpleDocModel,
  headerLineItemsOf, visibleHeaderLines, IDENTITY_HEADER_KEYS, CUSTOMER_FIELD_KEYS,
  type HeaderLineItem, type ReceiptSettings,
} from '../src/core/receipt.ts'
import { documentCustomerLines, invoiceCustomerLines } from '../src/core/customerProfile.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { renderInvoiceA4Html } from '../src/ui/print/printInvoiceA4.ts'
import { renderReceiptHtml } from '../src/ui/print/printReceipt.ts'
import { buildModelHtml } from '../src/ui/print/printDoc.ts'
import { PrintSettingsPage } from '../src/ui/pages/PrintSettingsPage.tsx'

const initial = useAppStore.getState()
const cur = { code: 'SAR', symbol: 'ر.س', decimals: 2 as const, name: '' }
const identity = { ...initial.companySetup, shopName: 'مؤسسة تحكم', city: 'الرياض', street: 'طريق الملك فهد', phone: '0112223344', email: 'info@tahakom.sa', commercialRegister: '1010123456' }
const einvoice = { ...initial.baseEinvoice, taxNumber: '310123456700003' }
const base: ReceiptSettings = {
  ...DEFAULT_RECEIPT_SETTINGS,
  identityPhone: '0112223344',
  headerLines: ['العنوان: الرياض', 'الهاتف: 0112223344', 'الرقم الضريبي: 310123456700003'],
  headerLineItems: [
    { text: 'العنوان: الرياض', visible: true },
    { text: 'الهاتف: 0112223344', visible: true },
    { text: 'الرقم الضريبي: 310123456700003', visible: true },
  ],
}
const model = buildSimpleDocModel({
  docTitle: 'عرض سعر', invoiceNumber: 'QT-0001', refCode: '', dateIso: '2026-12-06', partyLabel: 'شركة الأمل',
  paymentLabel: '', customerLines: ['الجوال: 0501234567', 'الرقم الضريبي: 3001234567890003'],
  rows: [], totalMinor: 0, paidMinor: 0, settings: base,
})
afterEach(() => { cleanup(); useAppStore.setState(initial) })

/** يحل الإعدادات الفعلية للفرع الرئيسي كما يفعل المخزن تماماً */
const resolve = (patch: Partial<ReceiptSettings>): ReceiptSettings => {
  act(() => { useAppStore.getState().updateReceipt(patch) })
  return useAppStore.getState().receipt
}
/** يضبط هوية المنشأة ثم يعيد حل الإعدادات الفعلية منها (updateReceipt بلا تغيير = إعادة الحل) */
const primeIdentity = (): void => {
  act(() => {
    useAppStore.setState({ companySetup: identity, setup: identity, baseEinvoice: einvoice, einvoice,
      baseReceipt: { ...DEFAULT_RECEIPT_SETTINGS, headerLines: ['سطر حر أول'] }, receipt: DEFAULT_RECEIPT_SETTINGS })
    useAppStore.getState().updateReceipt({})
  })
}

it('السطور الحرة: مفتاح كل سطر يُحترم في الحراري وA4 (كل الأنماط وA5) وقالب المعاينة الحية', () => {
  const items: HeaderLineItem[] = [...(base.headerLineItems ?? []), { text: 'البريد: info@tahakom.sa', visible: false }]
  const settings = { ...base, headerLineItems: items, headerLines: visibleHeaderLines(items) }
  expect(settings.headerLines).toEqual(['العنوان: الرياض', 'الهاتف: 0112223344', 'الرقم الضريبي: 310123456700003'])
  for (const style of A4_STYLES) for (const paper of ['a4', 'a5'] as const) {
    const html = renderInvoiceA4Html(model, cur, { ...settings, a4Style: style.id }, paper)
    expect(html).toContain('الهاتف: 0112223344')
    expect(html).not.toContain('info@tahakom.sa')
  }
  const thermal = renderReceiptHtml(model, cur, settings)
  expect(thermal).toContain('الرقم الضريبي: 310123456700003')
  expect(thermal).not.toContain('info@tahakom.sa')
  for (const template of ['thermal', 'a4', 'a5', 'tax', 'compact', 'delivery'] as const) {
    expect(buildModelHtml(model, cur, settings, template)).not.toContain('info@tahakom.sa')
  }
  // الإعدادات القديمة بلا headerLineItems: كل السطور ظاهرة (لا تغيير في السلوك القائم)
  const legacy = { ...base, headerLineItems: undefined }
  expect(headerLineItemsOf(legacy).map((i) => i.visible)).toEqual([true, true, true])
  expect(renderReceiptHtml(model, cur, legacy)).toContain('الرقم الضريبي: 310123456700003')
})

it('اسم المنشأة: مفتاح مستقل يخفيه من كل القوالب ويُبقي سطور الترويسة', () => {
  const hidden = { ...base, showCompanyName: false }
  for (const style of A4_STYLES) for (const paper of ['a4', 'a5'] as const) {
    const html = renderInvoiceA4Html(model, cur, { ...hidden, a4Style: style.id }, paper)
    expect(html).not.toContain('مؤسسة تحكم')
    expect(html).toContain('العنوان: الرياض')
  }
  const thermal = renderReceiptHtml(model, cur, hidden)
  expect(thermal).not.toContain('class="center shop"')
  expect(renderReceiptHtml(model, cur, { ...hidden, showCompanyName: undefined })).toContain('class="center shop"')
  expect(renderReceiptHtml(model, cur, { ...hidden, showCompanyName: true })).toContain('class="center shop"')
})

it('المخزن: كتابة headerLineItems تحدّث headerLines الظاهرة فقط، والكاتب القديم لـheaderLines يشتق القائمة الكاملة', () => {
  const resolved = resolve({ headerLineItems: [{ text: 'سطر أول', visible: true }, { text: 'سطر مخفي', visible: false }] })
  expect(resolved.headerLines).toEqual(['سطر أول'])
  expect(resolved.headerLineItems).toEqual([{ text: 'سطر أول', visible: true }, { text: 'سطر مخفي', visible: false }])
  const legacyWrite = resolve({ headerLines: ['سطر قديم أ', 'سطر قديم ب'] })
  expect(legacyWrite.headerLines).toEqual(['سطر قديم أ', 'سطر قديم ب'])
  expect(legacyWrite.headerLineItems).toEqual([{ text: 'سطر قديم أ', visible: true }, { text: 'سطر قديم ب', visible: true }])
})

it('بنود هوية المنشأة المولّدة: إخفاء الرقم الضريبي وحده من الترويسة ومن ترويسة التقارير، والباقي ظاهر', () => {
  act(() => {
    useAppStore.setState({ companySetup: identity, setup: identity, baseEinvoice: einvoice, einvoice,
      baseReceipt: { ...DEFAULT_RECEIPT_SETTINGS, headerLines: [] }, receipt: DEFAULT_RECEIPT_SETTINGS })
    useAppStore.getState().updateReceipt({})
  })
  const before = useAppStore.getState().receipt
  expect(before.headerLines).toContain('الرقم الضريبي: 310123456700003')
  expect(before.headerLines).toContain('الهاتف: 0112223344')
  const visibility = Object.fromEntries(IDENTITY_HEADER_KEYS.map((key) => [key, key !== 'taxNumber']))
  const after = resolve({ identityLineVisibility: visibility as ReceiptSettings['identityLineVisibility'] })
  expect(after.headerLines).not.toContain('الرقم الضريبي: 310123456700003')
  expect(after.headerLines).toContain('الهاتف: 0112223344')
  expect(after.headerLines).toContain('العنوان: الرياض، طريق الملك فهد')
  // headerLineItems في الإعدادات الفعلية = السطور الحرة وحدها بلا سطور الهوية المولّدة
  expect(after.headerLineItems ?? []).not.toContainEqual(expect.objectContaining({ text: 'الهاتف: 0112223344' }))
  // ترويسة التقارير تتبع نفس الإخفاء
  expect(useAppStore.getState().reportPrint.headerLine ?? '').not.toContain('الرقم الضريبي')
  expect(useAppStore.getState().reportPrint.headerLine ?? '').toContain('الهاتف: 0112223344')
  const all = resolve({ identityLineVisibility: Object.fromEntries(IDENTITY_HEADER_KEYS.map((key) => [key, false])) as ReceiptSettings['identityLineVisibility'] })
  expect(all.headerLines).toEqual([])
})

it('بيانات العميل: مفتاح كل بند في عرض السعر، وفي الفاتورة بعد تفعيل «التفصيلية» فقط', () => {
  const card = { nameAr: 'شركة الأمل', phone: '0501234567', address: 'الرياض', taxNumber: '3001234567890003', email: 'amal@x.sa', customerType: 'company' as const }
  const all = documentCustomerLines(card, undefined, 1, undefined)
  expect(all).toEqual(expect.arrayContaining(['نوع العميل: شركة', 'الجوال: 0501234567', 'العنوان: الرياض', 'الرقم الضريبي: 3001234567890003', 'البريد: amal@x.sa']))
  const hidden = documentCustomerLines(card, undefined, 1, { phone: false, taxNumber: false })
  expect(hidden).not.toContain('الجوال: 0501234567')
  expect(hidden).not.toContain('الرقم الضريبي: 3001234567890003')
  expect(hidden).toContain('العنوان: الرياض')
  expect(hidden).toContain('البريد: amal@x.sa')
  // الفاتورة: افتراضياً بلا سطور تفصيلية (الشكل القائم)، وبعد التفعيل تحترم المفاتيح
  expect(invoiceCustomerLines(card, base)).toEqual([])
  expect(invoiceCustomerLines(card, { ...base, showCustomerDetails: true, customerFieldVisibility: Object.fromEntries(CUSTOMER_FIELD_KEYS.map((key) => [key, key === 'phone'])) as ReceiptSettings['customerFieldVisibility'] }))
    .toEqual(['الجوال: 0501234567'])
  expect(invoiceCustomerLines(null, { ...base, showCustomerDetails: true })).toEqual([])
  const lines = invoiceCustomerLines(card, { ...base, showCustomerDetails: true })
  const totals = { grossMinor: 0, discountMinor: 0, netMinor: 0, taxBaseMinor: 0, taxMinor: 0, totalMinor: 0, cogsMinor: 0 }
  const saleModel = buildReceiptModel({ invoiceNumber: 'S-1', dateIso: '2026-12-06', lines: [], totals, payment: 'cash', customerName: card.nameAr, customerLines: lines, taxPercent: 15, taxInclusive: true, settings: { ...base, showCustomerDetails: true } })
  for (const style of A4_STYLES) expect(renderInvoiceA4Html(saleModel, cur, { ...base, showCustomerDetails: true, a4Style: style.id })).toContain('الجوال: 0501234567')
  expect(renderReceiptHtml(saleModel, cur, { ...base, showCustomerDetails: true })).toContain('الجوال: 0501234567')
})

it('صفحة إعدادات الطباعة: محرر السطور بمفتاح كل سطر + بنود المنشأة والعميل — والتغيير يُكتب في المخزن فوراً', () => {
  primeIdentity()
  render(<MemoryRouter><PrintSettingsPage /></MemoryRouter>)
  expect((screen.getByLabelText('سطر الترويسة 1') as HTMLInputElement).value).toBe('سطر حر أول')
  fireEvent.click(screen.getByLabelText('ظاهر'))
  expect(useAppStore.getState().receipt.headerLines).not.toContain('سطر حر أول')
  expect(useAppStore.getState().receipt.headerLines).toContain('الهاتف: 0112223344')
  expect(useAppStore.getState().receipt.headerLineItems).toEqual([{ text: 'سطر حر أول', visible: false }])
  fireEvent.click(screen.getByRole('button', { name: '+ إضافة سطر' }))
  fireEvent.change(screen.getByLabelText('سطر الترويسة 2'), { target: { value: 'سطر حر ثانٍ' } })
  expect(useAppStore.getState().receipt.headerLines).toContain('سطر حر ثانٍ')
  expect(useAppStore.getState().receipt.headerLines).not.toContain('سطر حر أول')
  fireEvent.click(screen.getByLabelText('حذف سطر الترويسة 2'))
  expect(useAppStore.getState().receipt.headerLineItems).toEqual([{ text: 'سطر حر أول', visible: false }])
  // بنود هوية المنشأة: إخفاء الرقم الضريبي
  const taxToggle = document.querySelector('[data-identity-toggle="taxNumber"] input[type="checkbox"]') as HTMLInputElement
  expect(taxToggle.checked).toBe(true)
  fireEvent.click(taxToggle)
  expect(useAppStore.getState().receipt.headerLines).not.toContain('الرقم الضريبي: 310123456700003')
  expect(useAppStore.getState().receipt.headerLines).toContain('الهاتف: 0112223344')
  // بنود العميل: إخفاء الجوال
  const phoneToggle = document.querySelector('[data-customer-toggle="phone"] input[type="checkbox"]') as HTMLInputElement
  fireEvent.click(phoneToggle)
  expect(useAppStore.getState().receipt.customerFieldVisibility?.phone).toBe(false)
  expect(useAppStore.getState().receipt.customerFieldVisibility?.address).toBe(true)
  // اسم المنشأة وبيانات العميل التفصيلية ضمن «عناصر الفاتورة»
  fireEvent.click(screen.getByLabelText('اسم المنشأة'))
  expect(useAppStore.getState().receipt.showCompanyName).toBe(false)
  expect((screen.getByLabelText(/بيانات العميل التفصيلية/) as HTMLInputElement).checked).toBe(false)
})
