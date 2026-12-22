/**
 * تفضيلات المستخدم الخاصة (طلب المالك 2026-10-01): كل مستخدم يختار طريقة
 * عمله بنفسه — نمط محرر فاتورة البيع/الشراء الذي يُفتح تلقائياً، وقالب
 * الطباعة المفضل لزر الطباعة السريع. **مفصولة لكل مستخدم تماماً**: تُخزَّن
 * في خريطة `userPrefs` بمفتاح مستقل لكل مستخدم (المالك بمفتاح 'owner')
 * فلا يرى مستخدم تفضيلات آخر ولا تتأثر بها.
 */
import type { InvoiceEditorMode } from './advancedInvoice.ts'
import type { ShortcutOverrides } from './keyboardShortcuts.ts'

export interface UserPreferences {
  /** صورة توقيع اختيارية للمستخدم، وليست توقيعاً رقمياً موثوقاً. */
  signatureImageDataUrl?: string

  /** نمط محرر فاتورة البيع الذي يُفتح به المحرر تلقائياً (بسيط/قياسي/ربحي/متقدم) */
  salesInvoiceMode?: InvoiceEditorMode
  /** نمط محرر فاتورة الشراء الذي يُفتح به المحرر تلقائياً */
  purchaseInvoiceMode?: InvoiceEditorMode
  /**
   * قالب الطباعة المفضل لزر «طباعة» السريع — يُقدَّم على مفتاح «طباعة
   * كاشير» العام إن حُدد؛ غيابه = سلوك المفاتيح العامة كما هو.
   */
  preferredPrintTemplate?: 'thermal' | 'a4'
  /**
   * اختصارات لوحة المفاتيح المخصصة (طلب المالك): تجاوزات جزئية فعل ⇒ مفتاح
   * وظيفة (F1..F12) فوق الافتراضي — تُدار من دليل F12 وتُحل بresolveShortcuts.
   */
  keyboardShortcuts?: ShortcutOverrides
  /** اختصارات التنقل بحسب الفرع الفعّال؛ النطاق الشامل منفصل عن كل فرع. */
  favoritePathsByBranch?: Record<string, string[]>
}

/** صور التوقيع المحلية فقط، مع حد تخزين؛ لا روابط خارجية أو SVG. */
export function validUserSignature(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 600_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
}

/** مفتاح خريطة التفضيلات لمستخدم — 'owner' للمالك (بلا حساب دخول) */
export const userPrefsKey = (currentUserId: number | null | undefined): string =>
  String(currentUserId ?? 'owner')

/** كائن فارغ ثابت — لتفادي إنشاء مرجع جديد كل رندر في منتقيات zustand */
export const EMPTY_USER_PREFERENCES: UserPreferences = {}

export const INVOICE_MODE_LABELS: Record<InvoiceEditorMode, string> = {
  simple: 'بسيط',
  standard: 'قياسي',
  profit: 'ربحي',
  advanced: 'متقدم',
}
