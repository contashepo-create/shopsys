/**
 * إرسال مستند PDF عبر واتساب (v1.0.13) — الوجه الموحّد لكل المستندات:
 * فاتورة مبيعات / فاتورة مشتريات / مرتجع مبيعات / مرتجع مشتريات / عرض سعر.
 *
 * الحقيقة التقنية الصريحة: wa.me لا يقبل إرفاق ملفات برابط — لذا النمط هو:
 * يولّد نسخة سطح المكتب PDF حقيقياً بنفس قوالب الطباعة (printToPDF)،
 * يحفظه بمجلد «التنزيلات/Tahakom-PDF»، يفتح المجلد بالملف محدداً
 * ليسحبه المستخدم إلى المحادثة، ويفتح محادثة واتساب برسالة جاهزة.
 * (Electron 44 لا يوفر حافظة ملفات — لا ادعاء «الصق Ctrl+V» كاذب.)
 * في المتصفح لا يوجد محرك PDF — رسالة صادقة بدل الادعاء.
 */
import type { ReceiptModel, ReceiptSettings, InvoiceTemplate } from '../../core/receipt.ts'
import type { CurrencyConfig } from '../../core/money.ts'
import { buildModelHtml } from './printDoc.ts'
import { waChatLink, documentWaPhone, safePdfFileName, docShareMessage } from '../../core/whatsapp.ts'

type ToastLike = { show: (msg: string, kind?: 'success' | 'error') => void }

interface ShareDocPdfArgs {
  model: ReceiptModel
  cur: CurrencyConfig
  settings: ReceiptSettings
  /** قالب الطباعة للـ PDF — الافتراضي A4 (الأنسب للإرسال) */
  template?: InvoiceTemplate
  /** مستند كميات فقط (سند التسليم بلا أسعار) — نفس طبقة الإخفاء في الطباعة */
  hidePrices?: boolean
  docLabel: string
  docNumber: string
  /** رقم الطرف (عميل/مورد) — فارغ = يفتح واتساب لاختيار الجهة */
  partyPhone?: string
  /** بلد المنشأة للرقم المحلي؛ الرقم الدولي الصريح يظل كما أدخله المستخدم. */
  countryCode?: string | null
  shopName: string
  toast: ToastLike
}

export function shareDocPdfViaWhatsapp(args: ShareDocPdfArgs): void {
  const { model, cur, settings, template = 'a4', docLabel, docNumber, partyPhone = '', shopName, toast } = args
  const bridge = (globalThis as { shopsysPdfShare?: (html: string, fileName: string, waLink?: string) => Promise<{ ok: boolean; path?: string; copied: boolean; error?: string }> }).shopsysPdfShare
  if (typeof bridge !== 'function') {
    toast.show('إرسال PDF واتساب متاح في نسخة سطح المكتب — من المتصفح استخدم «طباعة ← حفظ كـ PDF»', 'error')
    return
  }
  let phone: string
  try { phone = documentWaPhone(partyPhone, args.countryCode) } catch (error) {
    toast.show((error as Error).message, 'error')
    return
  }
  const html = buildModelHtml(model, cur, settings, template, { hidePrices: args.hidePrices })
  const fileName = safePdfFileName(docLabelToPrefix(docLabel), docNumber)
  const link = waChatLink(phone ? '+' + phone : '', docShareMessage(docLabel, docNumber, shopName))
  toast.show(`جارٍ توليد PDF لـ ${docLabel} ${docNumber}…`)
  void bridge(html, fileName, link).then((result) => {
    if (!result.ok) { toast.show(`تعذر توليد PDF: ${result.error ?? 'خطأ غير معروف'}`, 'error'); return }
    toast.show('✅ الملف جاهز والمجلد مفتوح — اسحبه إلى محادثة واتساب')
  }).catch((e: unknown) => toast.show(`تعذر الإرسال: ${(e as Error).message}`, 'error'))
}

/** يحوّل التسمية العربية لبادئة ملف لاتينية — بلا عربية بأسماء الملفات المشاركة */
function docLabelToPrefix(docLabel: string): string {
  if (docLabel.includes('مرتجع') && docLabel.includes('شراء')) return 'PRN'
  if (docLabel.includes('مرتجع')) return 'SRN'
  if (docLabel.includes('شراء')) return 'PUR'
  if (docLabel.includes('عرض') || docLabel.includes('مناقصة')) return 'QOT'
  if (docLabel.includes('سند تسليم') || docLabel.includes('سندات تسليم')) return 'DN'
  return 'INV'
}
