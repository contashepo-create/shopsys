import { quotationLineGrossMinor, quotationLineNetMinor, quotationTotals, type QuotationLine } from './contracting.ts'
import { computeTotals, normalizeMovementQty, type CartLine, type CartTotals } from './pos.ts'

/**
 * تحويل قيم العرض إلى تمثيل الفاتورة، أو الرفض إن لم يمكن الحفاظ على مبالغ كل بند.
 * خصم البند يُطوى في سعر الوحدة (سعر الوحدة بعد الخصم) حتى تحمل الفاتورة نفس صافي البند؛
 * أما خصم المستند فينتقل كما هو إلى «خصم الفاتورة» ويتحقق منه assertQuotationInvoiceTotals.
 */
export function quotationInvoicePrices(lines: readonly QuotationLine[], taxEnabled: boolean, invoiceInclusive: boolean, roundingVersion?: 2): { unitPriceMinor: number; vatPercentOverride: number }[] {
  return lines.map((line) => {
    const vat = line.vatPercent ?? 0
    if (!Number.isFinite(vat) || vat < 0 || vat > 100) throw new Error('نسبة ضريبة العرض غير صالحة')
    if (!taxEnabled && vat > 0) throw new Error('لا يمكن نقل عرض خاضع للضريبة إلى فاتورة ضريبتها معطلة؛ فعّل الضريبة أولاً')
    try { normalizeMovementQty(line.qty) } catch { throw new Error('كمية في العرض لا يمكن نقلها للفاتورة بدقة ثلاث خانات؛ أدخل البند يدوياً') }
    const unit = { ...line, qty: 1 }
    const unitPriceMinor = (line.discountPercent ?? 0) > 0
      ? invoiceInclusive ? quotationLineGrossMinor(unit) : quotationLineNetMinor(unit)
      : !!line.taxIncluded === invoiceInclusive ? line.unitPriceMinor
      : invoiceInclusive ? quotationLineGrossMinor(unit) : quotationLineNetMinor(unit)
    const cartLine: CartLine = { itemId: 1, nameAr: line.nameAr, qty: line.qty, unitPriceMinor, unitCostMinor: 0, discountPercent: 0, soldByWeight: false, vatPercentOverride: vat }
    const expected = quotationTotals([line])
    const actual = computeTotals([cartLine], 0, taxEnabled ? vat : 0, invoiceInclusive, roundingVersion)
    if (actual.taxBaseMinor !== expected.netMinor || actual.taxMinor !== expected.taxMinor || actual.totalMinor !== expected.grossMinor) {
      throw new Error('لا يمكن نقل أحد بنود العرض بدقة بسبب تقريب السعر والضريبة؛ أدخله يدوياً وراجع الإجمالي')
    }
    return { unitPriceMinor, vatPercentOverride: vat }
  })
}

/**
 * تحقق أن فاتورة مُعبّأة من العرض (بنودها + خصم الفاتورة = خصم العرض) تساوي العرض بالقرش:
 * الصافي والضريبة والإجمالي — وإلا فالتقريب أضاع قرشاً ويُرفض النقل الآلي.
 */
export function assertQuotationInvoiceTotals(
  lines: readonly QuotationLine[],
  documentDiscountPercent: number,
  invoiceLines: readonly CartLine[],
  invoiceTaxPercent: number,
  invoiceInclusive: boolean,
  roundingVersion: 2,
): CartTotals {
  const actual = computeTotals(invoiceLines.map((line) => ({ ...line })), documentDiscountPercent, invoiceTaxPercent, invoiceInclusive, roundingVersion)
  const expected = quotationTotals(lines, documentDiscountPercent)
  if (actual.taxBaseMinor !== expected.netMinor || actual.taxMinor !== expected.taxMinor || actual.totalMinor !== expected.grossMinor) {
    throw new Error('لا يمكن نقل العرض بدقة بعد خصم المستند بسبب توزيع التقريب؛ أدخل البنود يدوياً وراجع الإجمالي')
  }
  return actual
}
