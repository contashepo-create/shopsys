/** D-2 — الإشعار الدائن التلقائي للمرتجع «بلا رد» (قرار المالك 2026-12-16) */
import { describe, expect, it } from 'vitest'
import { saleReturnCreditNote, saleReturnCreditNoteNumber } from '../src/core/returns.ts'

const orig = { invoiceNumber: 'INV-0042', date: '2026-12-01' }
const totals = { totalMinor: 115_000, taxMinor: 15_000 }

describe('saleReturnCreditNoteNumber', () => {
  it('يشتق رقم الإشعار من مرجع المرتجع: SRT → CN بنفس اللاحقة', () => {
    expect(saleReturnCreditNoteNumber('SRT-261216-00001C')).toBe('CN-261216-00001C')
  })
  it('مرجع لا يبدأ بـ SRT يبقى كاملاً بعد البادئة', () => {
    expect(saleReturnCreditNoteNumber('R-0001')).toBe('CN-R-0001')
  })
})

describe('saleReturnCreditNote', () => {
  it('لا إشعار للمرتجع المردود كاملًا (نقدي/ذمم) — مستند المرتجع يكفي', () => {
    expect(saleReturnCreditNote({ refCode: 'SRT-261216-00001C', date: '2026-12-16', totals, waivedRefundMinor: 0 }, orig)).toBeNull()
    expect(saleReturnCreditNote({ refCode: 'SRT-261216-00001C', date: '2026-12-16', totals }, orig)).toBeNull()
  })
  it('إشعار كامل عند التنازل عن كل القيمة: المسترد = 0 والإجمالي والضريبة كما هما', () => {
    const note = saleReturnCreditNote({ refCode: 'SRT-261216-00001C', date: '2026-12-16', totals, waivedRefundMinor: 115_000 }, orig)
    expect(note).toEqual({
      number: 'CN-261216-00001C', issuedAt: '2026-12-16', originalInvoiceNumber: 'INV-0042', originalInvoiceDate: '2026-12-01',
      totalMinor: 115_000, taxMinor: 15_000, refundedMinor: 0, waivedRefundMinor: 115_000,
    })
  })
  it('تنازل جزئي: المسترد = الإجمالي − المتنازَل عنه', () => {
    const note = saleReturnCreditNote({ refCode: 'SRT-261216-00002C', date: '2026-12-16', totals, waivedRefundMinor: 23_000 }, orig)
    expect(note?.refundedMinor).toBe(92_000)
    expect(note?.waivedRefundMinor).toBe(23_000)
    expect(note?.number).toBe('CN-261216-00002C')
  })
  it('قيمة تنازل غير صالحة (سالبة / أكبر من الإجمالي / كسرية) تُرفض', () => {
    expect(() => saleReturnCreditNote({ refCode: 'SRT-1', date: '2026-12-16', totals, waivedRefundMinor: -1 }, orig)).toThrow(RangeError)
    expect(() => saleReturnCreditNote({ refCode: 'SRT-1', date: '2026-12-16', totals, waivedRefundMinor: 115_001 }, orig)).toThrow(RangeError)
    expect(() => saleReturnCreditNote({ refCode: 'SRT-1', date: '2026-12-16', totals, waivedRefundMinor: 0.5 }, orig)).toThrow(RangeError)
  })
})
