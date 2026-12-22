/**
 * البند 7 (متابعة 4) — البيانات التاريخية: الرصيد الافتتاحي للطرف في «التصدير الكامل» يطابق الدفتر
 * (الفجوة 5 في «مراجعة المشاريع وضريبة السعودية»: «الأرصدة الافتتاحية والبيانات التاريخية»).
 * الفجوة المؤكدة بالتجربة قبل العلاج: ورقتا «العملاء» و«الموردون» في `buildFullExportSheets` (التصدير الكامل
 * في صفحة النسخ الاحتياطي وشاشة القفل — التصدير التشغيلي الذي يُسلَّم للمحاسب) كانتا تقرآن الرصيد الافتتاحي من
 * حقل `openingBalanceMinor` **لا يملكه `Customer`/`Supplier` أصلاً**، فيُصدَّر العمود **فارغاً دائماً** بينما
 * الدفتر يحمل الرصيد (خريطة `openingBalances` + قيد الافتتاح 1104/2101 + كشف الطرف): عميل برصيد منتقل 5,000.00
 * يظهر في التصدير بلا رصيد — المحاسب يطابق التصدير بالكشف فيجد فرقاً ليس في الدفتر (تصدير ≠ كشف ≠ دفتر).
 * العلاج: العمود يُقرأ من الدفتر (الخريطة نفسها التي تُرحَّل منها القيود وتقرؤها الكشوف)؛ وسجل قديم يحمل رقماً في
 * الحقل القديم لا يطابق الدفتر ⇒ يُعلَّم في عمود «ملاحظة» ولا يُخمَّن ولا يُنسخ إلى العمود.
 * يثبت أن:
 *  ① عميل/مورد برصيد افتتاحي مُثبَّت (خريطة + قيد) ⇒ ورقة التصدير تحمله بالوحدة الكاملة، ومَن بلا رصيد ⇒ 0 وملاحظة فارغة؛
 *  ② سجل قديم يحمل `openingBalanceMinor` مخالفاً للدفتر ⇒ العمود يبقى حقيقة الدفتر (0) وتظهر ملاحظة تسمّي القيمتين؛
 *     ومطابق له ⇒ لا ملاحظة؛
 *  ③ لكل عميل ومورد: قيمة التصدير === خريطة الدفتر === كشف الطرف (حين لا حركة) — تصدير ≡ كشف ≡ دفتر؛
 *  ④ CSV يحمل الرقم في خانته؛
 *  ⑤ الإصلاح مثبت في الكود: لا قراءة للقيمة من الحقل القديم، والقراءة عبر `openingKey`، وصفحتا الواجهة تستخدمان الباني نفسه.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useDataStore, EMPTY_EXTENDED } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { buildFullExportSheets, sheetToCsv } from '../src/core/fullExport.ts'
import { openingKey } from '../src/core/openingBalances.ts'

const original = useDataStore.getState(), app = useAppStore.getState(), S = () => useDataStore.getState()

beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], customers: [], suppliers: [], journal: [], openingBalances: {}, openingItems: {}, sales: [], purchases: [], vouchers: [] })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

const sheet = (name: string) => buildFullExportSheets(S() as unknown as Record<string, unknown>).find((sh) => sh.nameAr === name)!
const OPENING_COL = 4, NOTE_COL = 6

describe('التصدير الكامل — الرصيد الافتتاحي للأطراف من الدفتر', () => {
  it('① عميل ومورد برصيد مُثبَّت ⇒ العمود يحمله؛ ومن بلا رصيد ⇒ 0 بلا ملاحظة', () => {
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل مدين', phone: '', notes: '', creditLimitMinor: 0 }); const debtor = S().customers.at(-1)!.id
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل بلا رصيد', phone: '', notes: '', creditLimitMinor: 0 }); const plain = S().customers.at(-1)!.id
    S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد دائن', phone: '', notes: '' }); const creditor = S().suppliers.at(-1)!.id
    S().setOpeningBalance({ kind: 'customer', refId: debtor, amountMinor: 500_000, label: 'منتقل من النظام السابق' })
    S().setOpeningBalance({ kind: 'supplier', refId: creditor, amountMinor: 250_000, label: 'منتقل من النظام السابق' })

    const customers = sheet('العملاء'), suppliers = sheet('الموردون')
    expect(customers.headers.slice(OPENING_COL, NOTE_COL + 1)).toEqual(['الرصيد الافتتاحي', 'نشط', 'ملاحظة'])
    const row = (sh: typeof customers, id: number) => sh.rows.find((r) => r[0] === id)!
    expect(row(customers, debtor)[OPENING_COL]).toBe(5000)
    expect(row(customers, plain)[OPENING_COL]).toBe(0)
    expect(row(suppliers, creditor)[OPENING_COL]).toBe(2500)
    for (const r of [...customers.rows, ...suppliers.rows]) expect(r[NOTE_COL]).toBe('')
  })

  it('② سجل قديم يحمل حقلًا مخالفاً للدفتر ⇒ العمود حقيقة الدفتر وملاحظة تسمّي القيمتين؛ ومطابق ⇒ لا ملاحظة', () => {
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'قديم مخالف', phone: '', notes: '', creditLimitMinor: 0 }); const divergent = S().customers.at(-1)!.id
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'قديم مطابق', phone: '', notes: '', creditLimitMinor: 0 }); const matching = S().customers.at(-1)!.id
    S().setOpeningBalance({ kind: 'customer', refId: matching, amountMinor: 999_00, label: 'منتقل' })
    // شكل قديم/استيراد: حقل رقمي على السجل لا تعرفه الأنواع الحالية
    useDataStore.setState({ customers: S().customers.map((c) => c.id === divergent ? { ...c, openingBalanceMinor: 999_00 } : c.id === matching ? { ...c, openingBalanceMinor: 999_00 } : c) as never })

    const customers = sheet('العملاء')
    const d = customers.rows.find((r) => r[0] === divergent)!, m = customers.rows.find((r) => r[0] === matching)!
    expect(d[OPENING_COL]).toBe(0)
    expect(d[NOTE_COL]).toBe('حقل افتتاحي قديم 999.00 لا يطابق الدفتر 0.00 — راجع شاشة الأرصدة الافتتاحية')
    expect(m[OPENING_COL]).toBe(999)
    expect(m[NOTE_COL]).toBe('')
  })

  it('③ لكل عميل ومورد: التصدير === خريطة الدفتر === كشف الطرف (بلا حركة) — تصدير ≡ كشف ≡ دفتر', () => {
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'أ', phone: '', notes: '', creditLimitMinor: 0 }); const a = S().customers.at(-1)!.id
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'ب', phone: '', notes: '', creditLimitMinor: 0 }); const b = S().customers.at(-1)!.id
    S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'م', phone: '', notes: '' }); const m = S().suppliers.at(-1)!.id
    S().setOpeningBalance({ kind: 'customer', refId: a, amountMinor: 1_234_567, label: 'منتقل' })
    S().setOpeningBalance({ kind: 'customer', refId: b, amountMinor: 50, label: 'منتقل' })
    S().setOpeningBalance({ kind: 'supplier', refId: m, amountMinor: 7_500, label: 'منتقل' })
    const customers = sheet('العملاء'), suppliers = sheet('الموردون')
    for (const c of S().customers) {
      const exported = customers.rows.find((r) => r[0] === c.id)![OPENING_COL] as number
      expect(exported * 100, `customer ${c.id}`).toBe(S().openingBalances[openingKey('customer', c.id)] ?? 0)
      expect(exported * 100, `customer ${c.id} statement`).toBe(S().getCustomerBalance(c.id)!)
    }
    for (const sup of S().suppliers) {
      const exported = suppliers.rows.find((r) => r[0] === sup.id)![OPENING_COL] as number
      expect(exported * 100).toBe(S().openingBalances[openingKey('supplier', sup.id)] ?? 0)
      expect(exported * 100).toBe(S().getSupplierBalance(sup.id)!)
    }
  })

  it('④ CSV يحمل الرقم في خانة الرصيد الافتتاحي', () => {
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل CSV', phone: '', notes: '', creditLimitMinor: 0 })
    const id = S().customers.at(-1)!.id
    S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 500_000, label: 'منتقل' })
    const line = sheetToCsv(sheet('العملاء')).split('\n').find((l) => l.startsWith(`${id},`))!
    expect(line.split(',')[OPENING_COL] ?? '').toBe('5000')
  })

  it('⑤ الإصلاح مثبت في الكود: القراءة من الدفتر عبر openingKey، ولا قراءة للقيمة من الحقل القديم، وصفحتا الواجهة تستخدمان الباني', () => {
    const src = readFileSync(join(process.cwd(), 'src/core/fullExport.ts'), 'utf8')
    expect(src).toMatch(/import \{ openingKey \} from '\.\/openingBalances\.ts'/)
    expect(src).toMatch(/const v = map\[openingKey\(kind, Number\(id\)\)\]/)
    expect(src).not.toMatch(/money\([a-z]\.openingBalanceMinor\)/)
    expect(src).toMatch(/if \(Array\.isArray\(s\.customers\)\) sheets\.push\(partySheet\('العملاء', s, s\.customers, 'customer'\)\)/)
    expect(src).toMatch(/if \(Array\.isArray\(s\.suppliers\)\) sheets\.push\(partySheet\('الموردون', s, s\.suppliers, 'supplier'\)\)/)
    for (const page of ['src/ui/pages/BackupPage.tsx', 'src/ui/LockScreen.tsx']) {
      expect(readFileSync(join(process.cwd(), page), 'utf8')).toMatch(/buildFullExportSheets\(/)
    }
  })
})
