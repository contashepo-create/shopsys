/**
 * AUDIT-006 (الجزء الباقي — 2026-12-05) — حارس «الرصيد الافتتاحي الإجمالي على حسابات المراقبة المقفلة».
 * الفجوة المؤكدة بالتجربة قبل العلاج: نوع «حساب عام» في `setOpeningBalance` كان يرفض فقط الحسابات المغطاة
 * بأنواع افتتاحية مخصصة (العملاء/الموردون/السلف/المخزون/رأس المال/الخزائن)، ويقبل حسابات **AUDIT-011**
 * المقفلة (`LOCKED_CONTROL_ACCOUNTS`: 1106 الشيكات، 1108 العهد، 2116 العمولات، 1114/2118 المستحق بين
 * الفروع) — وهي حسابات دفترها المساعد مستندي بالكامل يُمنع القيد اليدوي عليها أصلاً. رصيد افتتاحي إجمالي
 * عليها = قيد في الدفتر العام وحده، يختفي من السجل/التقرير الخاص بالحساب (الشيكات الواردة، العهد، العمولات)
 * ولا يُطابَق ولا يُرحَّل/يُقفل بمستند ⇒ الدفتر ≠ السجل، بنفس كسر الثابت السابع الذي أغلقه AUDIT-011
 * للقيد اليدوي — من باب آخر.
 * العلاج: نفس القائمة ونفس التلميحات — رفض برسالة عربية تسمّي الحساب وترشد للمستند الصحيح، بلا أثر جزئي
 * (لا قيد، لا خريطة). لا تغيير على الحسابات الأخرى (3102 مثلًا تُقبل كما كانت) ولا على الأنواع المخصصة.
 * يثبت أن:
 *  ① كل حساب في LOCKED_CONTROL_ACCOUNTS يُرفض لنوع «حساب عام» برسالة تسمّي الحساب + «حساب مراقبة» + التلميح؛
 *  ② الرفض بلا أثر: الدفتر والخريطة كما كانتا بالقرش؛
 *  ③ الأنواع المخصصة (1104 عملاء) تبقى تُرفض لحساب عام، والحساب العادي 3102 يُقبل بقيد متوازن 3102/3101؛
 *  ④ الثوابت العشر سليمة بعد السيناريوهات؛
 *  ⑤ الإصلاح مثبت في الكود: الحارس داخل `setOpeningBalance` يستخدم `LOCKED_CONTROL_ACCOUNTS` نفسها
 *     (قائمة واحدة — لا نسخة ثانية تتباعد)، وتبويب «الحسابات العامة» في الواجهة لا يعرض المقفلين.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { LOCKED_CONTROL_ACCOUNTS, PARTY_CONTROL_ACCOUNTS } from '../src/core/accounting.ts'
import { openingKey, OPENING_COVERED_SYSTEM_KEYS } from '../src/core/openingBalances.ts'
import { STANDARD_COA } from '../src/core/ledger.ts'

const original = useDataStore.getState(), app = useAppStore.getState(), S = () => useDataStore.getState()

beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [] })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

describe('الرصيد الافتتاحي الإجمالي على حسابات المراقبة المقفلة — يُرفض بلا أثر', () => {
  it('① و② كل حساب مقفل يُرفض برسالة تسمّي الحساب والتلميح، بلا أثر على الدفتر أو الخريطة', () => {
    for (const [code, hint] of Object.entries(LOCKED_CONTROL_ACCOUNTS)) {
      const journalBefore = S().journal.length
      const mapBefore = JSON.stringify(S().openingBalances)
      let message = ''
      try { S().setOpeningBalance({ kind: 'account', refId: code, amountMinor: 250_000, label: 'رصيد منتقل' }) } catch (e) { message = (e as Error).message }
      // حساب له نوع افتتاحي مخصص أيضاً (1107 سلف الموظفين) تأخذ أولوية رسالة النوع المخصص
      const covered = OPENING_COVERED_SYSTEM_KEYS.has(STANDARD_COA.find((a) => a.code === code)!.systemKey ?? '')
      if (covered) expect(message, code).toContain('نوع افتتاحي مخصص')
      else {
        expect(message, code).toContain('حساب مراقبة')
        expect(message, code).toContain('لا رصيد افتتاحي إجمالي عليه')
        expect(message, code).toContain(hint)
      }
      expect(covered || Object.keys(LOCKED_CONTROL_ACCOUNTS).filter((c) => !OPENING_COVERED_SYSTEM_KEYS.has(STANDARD_COA.find((a) => a.code === c)!.systemKey ?? '')).length >= 5, code).toBe(true)
      expect(S().journal.length, code).toBe(journalBefore)
      expect(JSON.stringify(S().openingBalances), code).toBe(mapBefore)
      expect(S().openingBalances[openingKey('account', code)], code).toBeUndefined()
    }
  })

  it('③ الحساب العادي 3102 (أرباح مرحّلة) يُقبل كما كان بقيد متوازن 3102/3101، والحسابات ذات النوع المخصص تُرفض لحساب عام', () => {
    S().setOpeningBalance({ kind: 'account', refId: '3102', amountMinor: 750_000, label: 'أرباح مرحّلة من النظام السابق' })
    const opening = S().journal.filter((e) => e.sourceType === 'opening')
    expect(opening).toHaveLength(1)
    const lines = opening[0]!.lines
    expect(lines.find((l) => l.accountCode === '3102')).toMatchObject({ debit: 0, credit: 750_000 })
    expect(lines.find((l) => l.accountCode === '3101')).toMatchObject({ debit: 750_000, credit: 0 })
    expect(S().openingBalances[openingKey('account', '3102')]).toBe(750_000)
    for (const code of Object.keys(PARTY_CONTROL_ACCOUNTS)) {
      expect(() => S().setOpeningBalance({ kind: 'account', refId: code, amountMinor: 100, label: 'x' })).toThrow(/نوع افتتاحي مخصص/)
    }
  })

  it('④ الثوابت العشر سليمة بعد السيناريوهات (قبول 3102 ورفض المقفلة)', async () => {
    S().setOpeningBalance({ kind: 'account', refId: '3102', amountMinor: 750_000, label: 'أرباح مرحّلة' })
    for (const code of Object.keys(LOCKED_CONTROL_ACCOUNTS)) expect(() => S().setOpeningBalance({ kind: 'account', refId: code, amountMinor: 100, label: 'x' })).toThrow()
    const { checkInvariants } = await import('../scripts/auditKit.mjs')
    const r = checkInvariants({ st: () => S() as never }, { allowNegativeTreasury: true })
    expect(r.errors).toEqual([])
  })

  it('⑤ الإصلاح مثبت في الكود: الحارس داخل setOpeningBalance يستخدم LOCKED_CONTROL_ACCOUNTS نفسها', () => {
    const repo = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    const start = repo.indexOf('setOpeningBalance: (args) => {')
    const body = repo.slice(start, repo.indexOf('setOpeningItemStock: (args) => {', start))
    expect(body).toMatch(/LOCKED_CONTROL_ACCOUNTS\[String\(args\.refId\)\]/)
    expect(body).toMatch(/لا رصيد افتتاحي إجمالي عليه/)
    expect(repo).toMatch(/import \{[^}]*LOCKED_CONTROL_ACCOUNTS[^}]*\} from '\.\.\/core\/accounting\.ts'/)
    expect(Object.keys(LOCKED_CONTROL_ACCOUNTS).sort()).toEqual(['1106', '1107', '1108', '1114', '2116', '2118'])
    const page = readFileSync(join(process.cwd(), 'src/ui/pages/OpeningBalancesPage.tsx'), 'utf8')
    expect(page).toMatch(/tab === 'account'[\s\S]*!LOCKED_CONTROL_ACCOUNTS\[a\.code\]/)
  })
})
