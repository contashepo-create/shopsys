/**
 * حارس «اليوم داخل سنة مقفلة» المركزي (مراجعة 2026-12-14 — استكمال الطبقة المحاسبية A3).
 * قبل: 87 فعلًا تُؤرَّخ قيودها بساعة الجهاز (date: now.slice(0, 10)) بلا أي فحص للسنة المقفلة —
 * الحماية الوحيدة كانت «لا إقفال قبل انتهاء السنة»، فلا يبقى إلا رجع ساعة الجهاز (ثغرة رقابية: الترحيل في سنة
 * مُقفلة بعد التدقيق). بعد: حارس واحد في غلاف المتجر يرفض ترحيلها إن كان تاريخ الجهاز داخل سنة مقفلة —
 * ويشمل المالك (بلا جلسة)، فالإقفال قيد دفتري لا صلاحية مستخدم.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { TODAY_DATED_POSTING_ACTIONS } from '../src/core/todayDatedPostingActions.ts'
import { FINANCIAL_ACTION_PERMISSIONS } from '../src/core/actionPermissions.ts'
import { todayLocalIso } from '../src/core/time.ts'

const initial = useRawDataStore.getState()
const app = useAppStore.getState()
const S = () => useRawDataStore.getState()
const today = todayLocalIso()
const closedYear = { id: 1, nameAr: 'سنة اليوم', startDate: `${today.slice(0, 4)}-01-01`, endDate: `${today.slice(0, 4)}-12-31`, status: 'closed' } as never

beforeEach(() => {
  useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'EG', allowNegativeTreasury: true } })
  useRawDataStore.setState({ ...initial, branches: [], activeBranchId: null, currentUserId: null, appUsers: [], items: [] } as never)
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app) })

const addItem = () => S().addItem({ nameAr: 'صنف', sku: 'T-1', barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 0, priceMinor: 0, minQty: 0 } as never)

describe('حارس اليوم داخل سنة مقفلة (مركزي)', () => {
  it('ثابت: كل فعل في القائمة موجود في المتجر ويُؤرَّخ بساعة الجهاز فعلًا — والقائمة لا تضم فعلًا مُؤرَّخًا بلا قائمة', () => {
    const repo = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    const lines = repo.split('\n')
    const state = S() as unknown as Record<string, unknown>
    // كل اسم في القائمة: دالة في المتجر + داخل جسمها «date: now.slice(0, 10)»
    for (const action of TODAY_DATED_POSTING_ACTIONS) {
      expect(typeof state[action], action).toBe('function')
      const start = lines.findIndex((l) => new RegExp(`^      ${action}: \\(`).test(l))
      expect(start, action).toBeGreaterThan(0)
      const end = lines.findIndex((l, i) => i > start && /^      [A-Za-z_$][\w$]*: \(/.test(l))
      const body = lines.slice(start, end > 0 ? end : start + 400).join('\n')
      expect(/now(?:Iso)?\.slice\(0,\s*10\)/.test(body), action).toBe(true)
    }
    // والعكس: كل موضع «date: now.slice(0, 10)» داخل فعل في المتجر ينتمي لفعل في القائمة
    const todayDated = new Set<string>()
    const ownGuard = /assertReturnPostingContext|settlementClosedYear\(|dateInClosedYear\(/ // فعل يحرس سنة تاريخه بنفسه لا يحتاج الحارس المركزي
    lines.forEach((l, i) => {
      // الصيغتان: «date: now.slice(0, 10)» و«const date = now.slice(0, 10)» (وكذلك nowIso)
      if (!/date:\s*now(?:Iso)?\.slice\(0,\s*10\)|(?:const|let)\s+[A-Za-z_]+\s*=\s*now(?:Iso)?\.slice\(0,\s*10\)/.test(l)) return
      for (let j = i; j >= 0; j--) {
        const m = /^      ([A-Za-z_$][\w$]*): \(/.exec(lines[j])
        if (m) {
          const bodyStart = j
          let bodyEnd = lines.length
          for (let k = j + 1; k < lines.length; k++) if (/^      [A-Za-z_$][\w$]*: \(/.test(lines[k])) { bodyEnd = k; break }
          if (!ownGuard.test(lines.slice(bodyStart, bodyEnd).join('\n'))) todayDated.add(m[1])
          break
        }
      }
    })
    // «refunds» ليس فعلًا: تحويل داخل migrate يحمل الاسم نفسه
    expect([...todayDated].filter((a) => a !== 'refunds' && !TODAY_DATED_POSTING_ACTIONS.has(a))).toEqual([])
  })

  it('المالك (بلا جلسة): فعل مُؤرَّخ باليوم يُرفض إن كان تاريخ الجهاز داخل سنة مقفلة — بلا أثر — ثم يمرّ بعد رفع القفل', () => {
    useAppStore.setState({ ...app, fiscalYears: [closedYear] } as never)
    expect(() => addItem()).toThrow(/تاريخ الجهاز اليوم داخل السنة المالية المقفلة «سنة اليوم»/)
    expect(S().items).toHaveLength(0)
    useAppStore.setState({ ...app, fiscalYears: [] } as never)
    addItem()
    expect(S().items).toHaveLength(1)
  })

  it('الفعل غير المُؤرَّخ باليوم لا يتأثر بحارس اليوم: حارسه تاريخ المستند نفسه', () => {
    useAppStore.setState({ ...app, fiscalYears: [closedYear] } as never)
    // postManualEntry ليس في القائمة: تاريخه يختاره المستخدم وحارسه الخاص يرفض السنة المقفلة
    expect(TODAY_DATED_POSTING_ACTIONS.has('postManualEntry')).toBe(false)
    const lines = [{ accountCode: '1101', debit: 1, credit: 0 }, { accountCode: '4101', debit: 0, credit: 1 }]
    expect(() => S().postManualEntry({ date: '2020-01-01', description: 'قيد', lines } as never)).not.toThrow(/تاريخ الجهاز اليوم/)
    expect(() => S().postManualEntry({ date: today, description: 'قيد', lines } as never)).toThrow(/السنة المالية المقفلة/)
  })

  it('الصلاحية تُفحص قبل السنة المقفلة: من لا يملك صلاحية الفعل يرى رسالة الصلاحية أولًا، ومن يملكها يرى حارس السنة', () => {
    useAppStore.setState({ ...app, fiscalYears: [closedYear] } as never)
    const sale = () => S().postSale({ lines: [{ itemId: 1, nameAr: 'صنف', qty: 1, unitPriceMinor: 100, unitCostMinor: 50 }] } as never)
    expect(FINANCIAL_ACTION_PERMISSIONS.postSale).toBeDefined()
    expect(TODAY_DATED_POSTING_ACTIONS.has('postSale')).toBe(true)
    useRawDataStore.setState({ appUsers: [{ id: 1, nameAr: 'محاسب', roleId: 'accountant', pinHash: 'x', active: true }], currentUserId: 1 } as never)
    expect(sale).toThrow(/لا تملك صلاحية/)
    useRawDataStore.setState({ appUsers: [{ id: 2, nameAr: 'بائع', roleId: 'cashier', pinHash: 'x', active: true }], currentUserId: 2 } as never)
    expect(sale).toThrow(/تاريخ الجهاز اليوم داخل السنة المالية المقفلة/)
    expect(S().sales).toHaveLength(0)
  })

  it('القائمة والخريطة المالية متكاملتان: أفعال مُؤرَّخة باليوم خارج الخريطة المالية ما زالت محروسة بالسنة المقفلة', () => {
    const outside = [...TODAY_DATED_POSTING_ACTIONS].filter((a) => !FINANCIAL_ACTION_PERMISSIONS[a])
    expect(outside).toEqual(expect.arrayContaining(['postPayroll', 'setChequeStatus', 'cancelPurchaseExpensePayable', 'cancelPayrollSlip']))
  })
})
