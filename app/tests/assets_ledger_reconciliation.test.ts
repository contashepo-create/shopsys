/**
 * AUDIT-006 (الجزء الباقي — 2026-12-05) — تقرير الأصول يطابق الدفتر (1201/1202) والفرق بلا أصل فردي يُعلَّم.
 * فجوتان مؤكدتان بالتجربة قبل العلاج:
 *  (أ) **المستبعد يدخل الإجماليات**: بعد استبعاد الأصل الوحيد (بيع) دفتر 1201 = 0 (قيد الاستبعاد أخرج تكلفته)
 *      بينما `assetsReport` أعاد «تكلفة الأصول 5,000.00 / القيمة الدفترية 5,000.00» وصفحة الأصول تعرضها ⇒
 *      التقرير يخالف الدفتر بمقدار تكلفة كل مستبعد.
 *  (ب) **رصيد بلا أصل فردي غير مرئي**: رصيد افتتاحي إجمالي بنوع «حساب عام» على 1201 (أصول منتقلة) ⇒ الدفتر
 *      15,000.00 وتقرير الأصول 5,000.00 بلا أي تعليم — لا يظهر ولا يُهلك ولا يعرف المحاسب أنه معلَّق.
 * العلاج: (أ) الإجماليات للأصول القائمة فقط والصفوف كلها بعلم `disposed`؛ (ب) `assetsLedgerReconciliation`
 * تحسب الفرق بين الدفتر والسجل (موجب: رصيد بلا أصل، سالب: أصول مسجلة أكبر من الدفتر) وتعرضه الصفحة علماً
 * — يُعلَّم ولا يُخمَّن ولا يُوزَّع على الأصول.
 * يثبت أن:
 *  ① بعد الاستبعاد: الإجماليات 0 = الدفتر، والصفوف تحتوي المستبعد بعلمه؛
 *  ② أصل + إهلاك شهري مُرحَّل: مجمع التقرير = دفتر 1202 بالقرش (لا إنذار كاذب) والمطابقة غير متباعدة؛
 *  ③ رصيد افتتاحي إجمالي على 1201: المطابقة تسمّي الدفتر والمسجّل والفرق، والإجماليات لا تُضخَّم به؛
 *  ④ قيد يدوي على 1202 (إعادة تصنيف) ⇒ متباعد في جهة المجمع فقط؛
 *  ⑤ عقود `assetsReport` النقية: صفوف بكل الأصول، `activeCount/disposedCount`؛
 *  ⑥ الإصلاح مثبت في الكود: الصفحة تستخدم المطابقة وتعرض علماً عند التباعد.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { assetsReport, assetsLedgerReconciliation, depreciationSchedule } from '../src/core/assets.ts'

const original = useDataStore.getState(), app = useAppStore.getState(), S = () => useDataStore.getState()

beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], assets: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [] })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

const balance = (code: string) => S().journal.reduce((s, e) => s + e.lines.filter((l) => l.accountCode === code).reduce((x, l) => x + l.debit - l.credit, 0), 0)
const addForklift = () => { S().addAsset({ nameAr: 'رافعة شوكية', costMinor: 500_000, salvageMinor: 0, lifeMonths: 60, paidMinor: 500_000, notes: '', funding: 'cash' }); return S().assets.at(-1)!.id }

describe('تقرير الأصول ↔ الدفتر (1201/1202)', () => {
  it('① بعد الاستبعاد: الإجماليات 0 = الدفتر 1201، والصفوف تحتوي المستبعد بعلم disposed', () => {
    const id = addForklift()
    S().disposeAsset({ assetId: id, mode: 'sale', proceedsMinor: 100_000, reason: 'بيع' })
    expect(balance('1201')).toBe(0)
    const r = assetsReport(S().assets)
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]).toMatchObject({ assetId: id, disposed: true, costMinor: 500_000 })
    expect(r.totalCostMinor).toBe(0)
    expect(r.totalBookMinor).toBe(0)
    expect(r.activeCount).toBe(0)
    expect(r.disposedCount).toBe(1)
    expect(assetsLedgerReconciliation(S().assets, S().journal).divergent).toBe(false)
  })

  it('② أصل + إهلاك شهري مُرحَّل: مجمع التقرير = دفتر 1202 بالقرش والمطابقة غير متباعدة', () => {
    addForklift()
    S().postMonthlyDepreciation()
    const monthly = depreciationSchedule(500_000, 0, 60)[0]! // القسط الشهري بالقرش كما يُرحَّل
    expect(monthly).toBe(8333)
    expect(S().assets[0]!.monthsDepreciated).toBe(1)
    expect(-balance('1202')).toBe(monthly)
    const r = assetsReport(S().assets)
    expect(r.totalAccumulatedMinor).toBe(monthly)
    expect(r.totalBookMinor).toBe(500_000 - monthly)
    const rec = assetsLedgerReconciliation(S().assets, S().journal)
    expect(rec).toMatchObject({ ledgerCostMinor: 500_000, registeredCostMinor: 500_000, unassignedCostMinor: 0, ledgerAccumulatedMinor: monthly, registeredAccumulatedMinor: monthly, unassignedAccumulatedMinor: 0, divergent: false })
  })

  it('③ رصيد افتتاحي إجمالي على 1201: المطابقة تسمّي الدفتر والمسجّل والفرق، والإجماليات لا تُضخَّم به', () => {
    addForklift()
    S().setOpeningBalance({ kind: 'account', refId: '1201', amountMinor: 1_000_000, label: 'أصول منتقلة من النظام السابق' })
    expect(balance('1201')).toBe(1_500_000)
    const r = assetsReport(S().assets)
    expect(r.totalCostMinor).toBe(500_000)
    const rec = assetsLedgerReconciliation(S().assets, S().journal)
    expect(rec).toMatchObject({ ledgerCostMinor: 1_500_000, registeredCostMinor: 500_000, unassignedCostMinor: 1_000_000, unassignedAccumulatedMinor: 0, divergent: true })
  })

  it('④ قيد يدوي دائن على 1202 بلا أصل ⇒ متباعد في جهة المجمع فقط (فرق موجب)، والتكلفة مطابقة', () => {
    addForklift()
    S().postManualEntry({ date: new Date().toISOString().slice(0, 10), lines: [{ accountCode: '5107', debit: 50_000, credit: 0, note: 'تسوية' }, { accountCode: '1202', debit: 0, credit: 50_000, note: 'إعادة تصنيف' }], note: 'قيد تسوية' } as never)
    const rec = assetsLedgerReconciliation(S().assets, S().journal)
    expect(rec.unassignedCostMinor).toBe(0)
    expect(rec.unassignedAccumulatedMinor).toBe(50_000)
    expect(rec.divergent).toBe(true)
  })

  it('⑤ عقد assetsReport النقي: صفوف بكل الأصول بعلم disposed وترتيب الإدخال، والإجماليات للقائمة فقط', () => {
    const r = assetsReport([
      { id: 1, nameAr: 'ثلاجة', costMinor: 1_200_000, salvageMinor: 120_000, lifeMonths: 60, monthsDepreciated: 12 },
      { id: 2, nameAr: 'أثاث', costMinor: 100_000, salvageMinor: 0, lifeMonths: 7, monthsDepreciated: 7, disposal: { date: '2026-11-01' } },
      { id: 3, nameAr: 'حاسوب', costMinor: 300_000, salvageMinor: 0, lifeMonths: 36, monthsDepreciated: 0 },
    ])
    expect(r.rows.map((x) => [x.assetId, x.disposed])).toEqual([[1, false], [2, true], [3, false]])
    expect(r.totalCostMinor).toBe(1_500_000)
    expect(r.totalAccumulatedMinor).toBe(216_000)
    expect(r.totalBookMinor).toBe(1_500_000 - 216_000)
    expect(r.activeCount).toBe(2)
    expect(r.disposedCount).toBe(1)
  })

  it('⑥ الإصلاح مثبت في الكود: الصفحة تحسب المطابقة من journal وتعرض علماً عند التباعد', () => {
    const page = readFileSync(join(process.cwd(), 'src/ui/pages/AssetsPage.tsx'), 'utf8')
    expect(page).toMatch(/assetsLedgerReconciliation\(assets, journal\)/)
    expect(page).toMatch(/recon\.divergent && \(/)
    expect(page).toMatch(/data-testid="assets-ledger-reconciliation"/)
    expect(page).toMatch(/لا يُخمَّن ولا يُوزَّع تلقائياً/)
  })
})
