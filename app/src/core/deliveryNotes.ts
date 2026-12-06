/**
 * سندات التسليم (Delivery Notes) — طلب المالك 2026-12-06.
 *
 * سند التسليم **مستند توثيقي لا قيد محاسبي ولا مخزني** (قرار المالك): يوثّق ما
 * سُلِّم للعميل أو الموقع من أصناف وكميات بتوقيع المستلم، وتُرحَّل الآثار
 * المالية والمخزنية مع الفاتورة وحدها — قبل السند أو بعده — فهو «مثل الفاتورة»
 * في الشكل والمحرر والطباعة، لا في الأثر.
 *
 * «مثل الفاتورة» (قرار المالك): يستمد بيانات المنشأة من إعدادات الطباعة المحفوظة
 * وبيانات العميل من بطاقته المحفوظة (ولقطة جهة التواصل وقت الربط كالفاتورة)، ويُطبع
 * بنفس محرك قوالب الفواتير (حراري/A4/A5) بتخصيص كامل، ويُشارك PDF عبر واتساب.
 *
 * البنود (قرار المالك): من الكتالوج أو بنود حرّة، أو «تعبئة من» فاتورة مرحّلة
 * أو عرض سعر أو جدول كميات مشروع بضغطة — النقل نسخ كميات وأسماء بلا أي أثر
 * على المصدر (لا تُقفل الفاتورة ولا يُستهلك العرض).
 */
import type { Minor } from './money.ts'
import type { CustomerContactEvent } from './customerProfile.ts'

export type DeliveryNoteStatus = 'open' | 'delivered' | 'cancelled'

export const DELIVERY_NOTE_STATUS_AR: Record<DeliveryNoteStatus, string> = {
  open: 'مفتوح',
  delivered: 'مُسلَّم',
  cancelled: 'ملغي',
}

/** انتقالات الحالة المسموحة — سند مفتوح يُسلَّم بتوقيع أو يُلغى؛ المُسلَّم يُلغى (تسليم خاطئ)؛ الملغي يُعاد فتحاً */
export const DELIVERY_NOTE_TRANSITIONS: Record<DeliveryNoteStatus, DeliveryNoteStatus[]> = {
  open: ['delivered', 'cancelled'],
  delivered: ['cancelled'],
  cancelled: ['open'],
}

export interface DeliveryNoteLine {
  /** صنف الكتالوج الذي أُدرج منه البند؛ null = بند حرّ أو بند جدول كميات */
  itemId: number | null
  /** كود الصنف أو ترقيم بند جدول الكميات (1-2…) — يُطبع بجانب الاسم؛ '' = بلا */
  code: string
  nameAr: string
  qty: number
  unitAr: string
  /** سعر الوحدة بالقرش — 0 = بلا سعر؛ يُطبع فقط عندما يكون السند showPrices */
  unitPriceMinor: Minor
  notes: string
}

/** المستند الذي عُبِّئ منه السند — تتبع إداري بلا أثر على المصدر */
export type DeliveryNoteSource =
  | { kind: 'invoice'; id: number; number: string }
  | { kind: 'quotation'; id: number; number: string }
  | { kind: 'boq'; id: number; number: string }

export interface DeliveryNote {
  id: number
  noteNumber: string // DN-0001
  /** فرع السند — يُختم تلقائياً من الفرع النشط عند الإنشاء */
  branchId?: number | null
  date: string // YYYY-MM-DD
  /** العميل المسجَّل — null = مستلم نقدي/حرّ */
  customerId: number | null
  customerName: string
  /** لقطة جهة التواصل وقت الربط — كما في الفاتورة: المطبوع يعرض ما التُقط لا ما تغيّر بعده */
  customerContactHistory?: CustomerContactEvent[]
  warehouseId: number | null
  status: DeliveryNoteStatus
  lines: DeliveryNoteLine[]
  source?: DeliveryNoteSource | null
  /** عنوان التسليم — يُستمد من بطاقة العميل عند الحفظ إن تُرك فارغاً */
  deliveryAddress: string
  /** المُسلَّم إليه — الاسم كما يُكتب في خانة التوقيع */
  receiverName: string
  receiverIdType: string
  receiverIdNumber: string
  /** توقيع المستلم — Data URL PNG من لوحة التوقيع؛ يُطبع في خانة «توقيع المستلم» */
  receiverSignatureDataUrl?: string | null
  signedAt?: string | null
  vehiclePlate: string
  driverName: string
  notes: string
  /** مرجع داخلي أو رقم أمر شراء/طلبية العميل (LPO) — اختياري للتوافق مع السندات المحفوظة قبله؛ يُطبع في بيانات السند (نفس «المرجع» في أمر الشراء) */
  reference?: string
  /** هل تُطبع الأسعار والإجماليات؟ إذن التسليم الافتراضي كميات فقط */
  showPrices: boolean
  createdBy: string
  createdAt: string
  updatedAt?: string
}

/** مدخل الإنشاء — كل ما في السند عدا ما يولّده المخزن (المعرّف والرقم والتوقيت والحالة والتوقيع) */
export type DeliveryNoteInput = Omit<DeliveryNote, 'id' | 'noteNumber' | 'createdAt' | 'updatedAt' | 'status' | 'signedAt' | 'receiverSignatureDataUrl' | 'branchId' | 'createdBy'>

/** ما يجوز تعديله بعد الحفظ — الحالة والتوقيع والفرع لا يُعدَّلون من هنا بل بإجراءاتهم الخاصة */
export type DeliveryNoteChanges = Partial<
  Pick<DeliveryNote, 'date' | 'customerId' | 'customerName' | 'customerContactHistory' | 'warehouseId' | 'lines' | 'source' | 'deliveryAddress' | 'vehiclePlate' | 'driverName' | 'notes' | 'reference' | 'showPrices'>
>

/** ما يُحفظ عند توقيع المستلم — اسمه وهويته وتوقيعه المرسوم */
export interface DeliveryNoteSignature {
  receiverName: string
  receiverIdType?: string
  receiverIdNumber?: string
  dataUrl: string
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/**
 * تحقق مستند توثيقي: اسم المستلم وتاريخ وبند واحد بكمية موجبة على الأقل —
 * والسعر إن وُجد قرش صحيح غير سالب. لا فحص مخزون ولا رصيد: السند لا يقيّد شيئاً.
 */
export const DELIVERY_NOTE_REFERENCE_MAX = 80

/** المرجع كما يُحفظ: مهذَّباً وبحد أقصى — السندات القديمة بلا مرجع ⇒ '' */
export function normalizeDeliveryNoteReference(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, DELIVERY_NOTE_REFERENCE_MAX) : ''
}

export function validateDeliveryNote(input: { customerName: string; date: string; lines: readonly DeliveryNoteLine[]; reference?: unknown }): string[] {
  const errors: string[] = []
  if (typeof input.reference === 'string' && input.reference.trim().length > DELIVERY_NOTE_REFERENCE_MAX) errors.push(`المرجع طويل جداً (${DELIVERY_NOTE_REFERENCE_MAX} حرفاً كحد أقصى)`)
  if (!text(input.customerName)) errors.push('اسم العميل (المستلم) مطلوب')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(input.date))) errors.push('تاريخ السند مطلوب')
  if (!input.lines.length) errors.push('أضف بنداً واحداً على الأقل قبل التسجيل')
  input.lines.forEach((line, index) => {
    const label = `البند ${index + 1}${text(line.nameAr) ? ` «${text(line.nameAr)}»` : ''}`
    if (!text(line.nameAr)) errors.push(`اسم ${label} مطلوب`)
    if (!Number.isFinite(line.qty) || line.qty <= 0) errors.push(`كمية ${label} يجب أن تكون أكبر من صفر`)
    if (!Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) errors.push(`سعر ${label} غير صالح`)
  })
  return errors
}

/** إجماليات العرض فقط — لا تُرحَّل ولا تُقابل بأي رصيد */
export function deliveryNoteTotals(lines: readonly DeliveryNoteLine[]): { itemCount: number; qty: number; totalMinor: Minor } {
  return lines.reduce(
    (sum, line) => ({
      itemCount: sum.itemCount + 1,
      qty: Math.round((sum.qty + (Number.isFinite(line.qty) ? line.qty : 0)) * 1000) / 1000,
      totalMinor: sum.totalMinor + Math.round((Number.isFinite(line.qty) ? line.qty : 0) * Math.max(0, line.unitPriceMinor || 0)),
    }),
    { itemCount: 0, qty: 0, totalMinor: 0 },
  )
}

/** رقم السند التالي كما سيُمنح فعلاً — من **أكبر معرّف + 1** لا من العدد (حذف سند قديم لا يكرر رقماً) */
export function pendingDeliveryNoteNumber(existing: readonly { id: number }[]): string {
  const next = existing.reduce((max, row) => Math.max(max, row.id), 0) + 1
  return `DN-${String(next).padStart(4, '0')}`
}

/* ─── «تعبئة من»: تحويل بنود المصدر إلى بنود سند — نسخ أسماء وكميات فقط ─── */

/** من فاتورة بيع مرحّلة — الكمية والاسم والوحدة من سطور الفاتورة، والسعر اختياري للطباعة */
export function deliveryNoteLinesFromSale(sale: { lines: readonly { itemId: number; nameAr: string; qty: number; unitPriceMinor: number; unitCostMinor?: number; notes?: string; serials?: string[] }[] }, items: readonly { id: number; sku?: string; baseUnit?: string; isService?: boolean }[] = []): DeliveryNoteLine[] {
  return sale.lines.map((line) => {
    const item = items.find((row) => row.id === line.itemId)
    return {
      itemId: line.itemId,
      code: item?.sku ?? '',
      nameAr: line.nameAr,
      qty: line.qty,
      unitAr: item?.baseUnit || (item?.isService ? 'خدمة' : 'قطعة'),
      unitPriceMinor: line.unitPriceMinor,
      notes: [line.notes?.trim() ?? '', line.serials?.length ? `سيريال: ${line.serials.join(' · ')}` : ''].filter(Boolean).join(' — '),
    }
  })
}

/** من عرض سعر — البند الحر يحمل اسمه ووحدته؛ الكود يبقى فارغاً */
export function deliveryNoteLinesFromQuotation(quotation: { lines: readonly { itemId?: number; nameAr: string; qty: number; unitAr: string; unitPriceMinor: number }[] }): DeliveryNoteLine[] {
  return quotation.lines.map((line) => ({
    itemId: line.itemId ?? null,
    code: '',
    nameAr: line.nameAr,
    qty: line.qty,
    unitAr: line.unitAr,
    unitPriceMinor: line.unitPriceMinor,
    notes: '',
  }))
}

/** من جدول كميات مشروع — ترقيم البند كوداً ووحدته كما في الجدول */
export function deliveryNoteLinesFromBoq(boq: readonly { code: string; descriptionAr: string; unit: string; qty: number; unitPriceMinor: number }[]): DeliveryNoteLine[] {
  return boq.map((item) => ({
    itemId: null,
    code: item.code,
    nameAr: item.descriptionAr,
    qty: item.qty,
    unitAr: item.unit,
    unitPriceMinor: item.unitPriceMinor,
    notes: '',
  }))
}

/** عنوان التسليم من بطاقة العميل — المبنى والشارع والمدينة والرمز البريدي كما في سطور الطباعة */
export function deliveryAddressFromCustomer(customer: { buildingNo?: string; address?: string; city?: string; postalCode?: string } | null | undefined): string {
  if (!customer) return ''
  const street = [text(customer.buildingNo), text(customer.address)].filter(Boolean).join('، ')
  return [street, text(customer.city)].filter(Boolean).join('، ') + (text(customer.postalCode) ? ` ${text(customer.postalCode)}` : '')
}

/** هل يجوز الانتقال بين حالتين؟ — رسالة عربية صريحة كأخطاء بقية المستندات */
export function assertDeliveryNoteTransition(from: DeliveryNoteStatus, to: DeliveryNoteStatus): void {
  if (from === to) return
  if (!DELIVERY_NOTE_TRANSITIONS[from]?.includes(to)) {
    throw new Error(`لا يمكن تغيير حالة سند التسليم من «${DELIVERY_NOTE_STATUS_AR[from]}» إلى «${DELIVERY_NOTE_STATUS_AR[to]}»`)
  }
}
