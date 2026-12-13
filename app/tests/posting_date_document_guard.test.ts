/**
 * مراجعة البرنامج ككل (2026-12-13) — حارس تاريخ المستند العام `assertDocumentPostingDate`.
 * المسح البرمجي لكل فعل يُنشئ قيدًا بتاريخ يختاره المستخدم (34 فعلًا) كشف خمسة كان تاريخها
 * يمرّ إلى اليومية بلا حارس السنة المقفلة (وثلاثة منها بلا تحقق من الصلاحية/المستقبل أصلًا):
 * المصروف المتأخر · مصروف المركبة · تحويل العملة · صرف العملة · فاتورة شراء السيارات.
 * الحارس: صالح · ليس في المستقبل · ليس في سنة مقفلة — برسالة باسم المستند.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { todayLocalIso } from '../src/core/time.ts'

const initial = useRawDataStore.getState()
const app = useAppStore.getState()
const S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'EG', allowNegativeTreasury: true } })
  useRawDataStore.setState({ ...initial, branches: [], activeBranchId: null, currentUserId: null, appUsers: [], customers: [], items: [], sales: [], vouchers: [], purchases: [], journal: [], fxConversions: [], auditLog: [] })
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app) })

const convert = (patch: Record<string, unknown> = {}) => S().convertFx({ fromCurrency: 'KWD', fromDecimals: 3, fromTreasury: '1101', fromAmountMinor: 1000, toCurrency: 'EGP', toDecimals: 2, toTreasury: '1101', fromRatePpm: 100000000, toRatePpm: 1000000, feeMinor: 0, ...patch } as never)

describe('حارس تاريخ المستند العام', () => {
  it('صرف العملة: تاريخ مستقبلي أو تالف أو في سنة مقفلة يُرفض بلا قيد — ثم تاريخ اليوم يمرّ', () => {
    expect(() => convert({ date: '2999-01-01' })).toThrow(/تاريخ صرف العملة لا يكون في المستقبل/)
    expect(() => convert({ date: '2026-13-45' })).toThrow(/تاريخ صرف العملة غير صالح/)
    useAppStore.setState({ ...app, fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed' }], setup: { ...app.setup, countryCode: 'EG', allowNegativeTreasury: true } } as never)
    expect(() => convert({ date: '2025-06-01' })).toThrow(/تاريخ صرف العملة داخل السنة المالية المقفلة «2025»/)
    expect(S().journal).toHaveLength(0)
    expect(S().fxConversions).toHaveLength(0)
    useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'EG', allowNegativeTreasury: true } })
    convert()
    expect(S().journal).toHaveLength(1)
    expect(S().fxConversions).toHaveLength(1)
  })

  it('حارس ثابت: الأفعال الخمسة التي كشفها المسح تستدعي الحارس — فلا تعود الفجوة', () => {
    const source = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    for (const [action, guard] of [
      ['addLatePurchaseExpense', 'assertDocumentPostingDate(state, args.date,'],
      ['addVehicleExpense', 'assertDocumentPostingDate(state, date,'],
      ['transferFx', 'assertDocumentPostingDate(state, date,'],
      ['convertFx', 'assertDocumentPostingDate(state, date,'],
      ['addCarPurchaseInvoice', 'assertDocumentPostingDate(state, date,'],
    ]) {
      const start = source.indexOf(`\n      ${action}: (`)
      expect(start, action).toBeGreaterThan(-1)
      const body = source.slice(start, start + 6000) // نافذة الفعل: الأفعال الخمسة أقصر من ذلك
      expect(body.includes(guard), `${action} يستدعي الحارس`).toBe(true)
    }
    expect(todayLocalIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
