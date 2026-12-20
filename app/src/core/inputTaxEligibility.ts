/**
 * حارس أهلية خصم ضريبة المدخلات عند الترحيل — البند 6 (الفجوة 7 في «مراجعة المشاريع وضريبة السعودية»).
 *
 * الوضع قبل التعديل: مصروف العهدة (`postCustodyExpense`) وتكلفة المشروع (`addProjectCost`) يرفضان ترحيل ضريبة
 * مدخلات (2102 مديناً) لمنشأة غير مؤهلة (`resolveBusinessTax(...).canRecoverInputTax === false`، أي «معفاة»)،
 * بينما فاتورة الشراء (`postPurchase` وتعديلها) وفاتورة شراء السيارات (`addCarPurchaseInvoice`) كانتا تقيّدان
 * ضريبة المدخلات على 2102 بلا أي فحص — فتظهر في بند المدخلات بالإقرار ضريبةٌ لا تحق المنشأة خصمها، ولا
 * يكتشفها إلا تقرير أدلة الخصم (البند 5) بعد الوقوع. صفحة المشتريات تُصفّر الضريبة للمنشأة المعفاة، لكن المتجر
 * كان يقبلها من أي مسار آخر (استيراد/تعديل/سكربت/استعادة قديمة)، ونافذة السيارات تُفعّل «قابلة للاسترداد»
 * افتراضياً بلا نظر للإعدادات.
 *
 * المبدأ: لا تُرحّل ضريبة مدخلات **جديدة أو معاد بناؤها** لمنشأة غير مؤهلة — تُرفض برسالة موحّدة تسمّي المستند
 * وتبين المعالجة (احتساب الضريبة ضمن التكلفة بنسبة 0، أو تصحيح الصفة الضريبية للمنشأة). لا أثر عند صفر، ولا
 * تعديل لأي سجل تاريخي (الفواتير السابقة يعلّمها تقرير الأدلة `business_not_eligible` للمراجعة)، ولا يُمنع
 * مرتجع فاتورة قديمة لأنه يعكس قيدها الأصلي كما هو.
 */
import { resolveBusinessTax, type BusinessTaxStatus } from './taxRegistration.ts'

/** أقل ما يحتاجه الحارس من إعدادات المنشأة — نوع بنيوي بلا اعتماد على طبقة البيانات. */
export interface InputTaxSetupLike {
  taxRegistrationStatus?: BusinessTaxStatus
  vatPercent: number
  /** رقم الفرع النشط؛ وجوده افتراض تشغيلي لا تحقق من الهيئة أو من أهلية مستند بعينه. */
  taxNumber?: string | null
}

/** نص الرسالة الموحّد — بادئتها تطابق رسالتي حارسَي العهدة وتكلفة المشروع. */
export const INPUT_TAX_NOT_ELIGIBLE_MESSAGE = 'المنشأة غير مؤهلة لضريبة مدخلات قابلة للخصم وفق إعداداتها'

/** افتراض عملي وفق الرقم الضريبي أو الصفة؛ لا يتحقق من أهلية كل مستند، ويرفض النسبة غير الصالحة. */
export function inputTaxPolicy(setup: InputTaxSetupLike) {
  const registeredByNumber = typeof setup.taxNumber === 'string' && setup.taxNumber.trim().length > 0
  // الصفر الخاضع يظل صفراً؛ وجود الرقم لا يغير معالجة ضريبة المبيعات.
  const status = registeredByNumber && setup.taxRegistrationStatus === 'exempt' ? 'registered' : setup.taxRegistrationStatus
  return resolveBusinessTax(status, setup.vatPercent)
}

export function inputTaxRecoverable(setup: InputTaxSetupLike): boolean {
  return inputTaxPolicy(setup).canRecoverInputTax
}

/**
 * يرفض ترحيل ضريبة مدخلات `inputVatMinor` (2102 مديناً) لمنشأة غير مؤهلة.
 * - صفر أو سالب لا يفحص هنا (السالب يرفضه المستدعي) ⇒ لا أثر.
 * - `what` اسم المستند كما يظهر للمالك («فاتورة الشراء INV-100»، «فاتورة شراء السيارات CPI-0003»).
 */
export function assertInputTaxRecoverable(setup: InputTaxSetupLike, inputVatMinor: number, what: string): void {
  if (!(inputVatMinor > 0)) return
  if (inputTaxRecoverable(setup)) return
  throw new Error(`${INPUT_TAX_NOT_ELIGIBLE_MESSAGE} — ${what}: احتسب الضريبة ضمن التكلفة (نسبة 0) أو صحّح الصفة الضريبية للمنشأة في الإعدادات قبل الترحيل`)
}
