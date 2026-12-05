/**
 * ث3 عبر آلية الإقفال (2026-12-05) — «السنة مقفلة لحظة إنشاء القيد» بدل «أُنشئ بعد أول قيد إقفال».
 * الفجوة المؤكدة بالتجربة (خطة التدقيق — المرحلة 3، بند «رحلة موحدة تجمع الافتتاح … والإقفال»):
 * بعد «إقفال ← إعادة فتح ← إقفال ثانٍ» كانت الثوابت العشرة (`checkInvariants` في عدة التدقيق) تعلّم
 * عكسَ قيد الإقفال القانوني (الذي تنشئه إعادة الفتح) **و** قيدَ التصحيح الذي رُحِّل بعد إعادة الفتح (الفترة
 * مفتوحة) بأنه «رُحِّل بأثر رجعي داخل سنة مقفلة» — لأن الفحص كان يقارن `createdAt` بأول قيد إقفال في
 * السنة. فلم تكن أي بوابة تستطيع تمرير الثوابت عبر دورة إقفال كاملة. المحرك سليم في هذه الدورة (الإقفال
 * الثاني بصافٍ مصحح بلا تضاعف، والقفل يعمل) — العيب في الفحص نفسه.
 * العلاج: `closureTimelines` — السنة مقفلة لحظة إنشاء القيد ⟺ (عدد إقفالاتها قبله − عدد مرات إعادة فتحها
 * قبله) > 0، مع استثناء قيود آلية الإقفال نفسها (إقفال ← عكسه ← عكس العكس)، ومقارنة زمنية رقمية (الدفتر
 * يخلط صيغتي `Z` و`+00:00` في `createdAt`) ثم الترتيب بالرقم عند التعادل.
 * يثبت أن:
 *  ① رحلة حقيقية (مصروف ← إقفال ← إعادة فتح ← تصحيح ← إقفال ثانٍ): لا خطأ ث3 على أي قيد، والسنة مقفلة،
 *     وآلية الإقفال ثلاثة قيود بالضبط (إقفالان + عكس واحد)؛
 *  ② تحكم سالب: سند مُحقون بترتيب الرقم بعد الإقفال الأول وقبل إعادة الفتح ⇒ يُعلَّم مرة واحدة برقم قيده؛
 *  ③ ضابط الأساس (حالة التصميم الأصلية): إقفال واحد بلا إعادة فتح ثم سند بتاريخ السنة ⇒ يُعلَّم؛
 *     وسند بتاريخ السنة الجارية بعد الإقفال ⇒ لا يُعلَّم؛
 *  ④ المقارنة رقمية: `createdAt` بصيغة `Z` مساوٍ لحظياً لصيغة `+00:00` (المقارنة النصية كانت ستعتبره
 *     «بعده» لأن `Z` > `+`) ⇒ يُرتَّب بالرقم؛
 *  ⑤ الإصلاح مثبت في الكود: `auditKit.mjs` تستخدم `closureTimelines` ولا تعد إلى `find(` أول قيد إقفال.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { todayLocalIso } from '../src/core/time.ts'

const original = useDataStore.getState(), app = useAppStore.getState(), S = () => useDataStore.getState()
const thisYear = Number(todayLocalIso().slice(0, 4)), lastYear = thisYear - 1
const years = [
  { id: 1, nameAr: String(lastYear), startDate: `${lastYear}-01-01`, endDate: `${lastYear}-12-31`, status: 'open' as const },
  { id: 2, nameAr: String(thisYear), startDate: `${thisYear}-01-01`, endDate: `${thisYear}-12-31`, status: 'open' as const },
]

beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: years.map((y) => ({ ...y })) })
  useDataStore.setState({ ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [] })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

type Entry = { id: number; entryNumber: number; date: string; sourceType: string; reversesEntryId: number | null; reversedByEntryId: number | null; createdAt: string; description: string; sourceId: number | null; createdBy: string; lines: { accountCode: string; debit: number; credit: number }[] }

/** نسخة عمل من الحالة: الدفتر وحده يُنسخ (هو ما يُعدَّل) — حالة المستودع تحمل دوالّ فلا تُنسخ بـstructuredClone */
const cloneState = () => ({ ...S(), journal: (S().journal as unknown as Entry[]).map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l })) })) })
/** حقن سند يدوي بعد قيد معيّن بترتيب الرقم (createdAt مطابق له ⇒ الترتيب بالرقم حُكماً) مع إعادة الترقيم وإصلاح مراجع العكس */
const injectManual = (s: ReturnType<typeof cloneState>, afterId: number, date: string) => {
  const idx = s.journal.findIndex((e) => e.id === afterId)
  const entry: Entry = { id: 0, entryNumber: 0, date, description: 'سند مُحقون للتحكم', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '5108', debit: 1000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 1000 }], createdBy: 'تحكم', createdAt: s.journal[idx]!.createdAt, reversedByEntryId: null, reversesEntryId: null }
  const list = [...s.journal.slice(0, idx + 1), entry, ...s.journal.slice(idx + 1)]
  const remap = new Map<number, number>()
  list.forEach((e, i) => { remap.set(e.id, i + 1); e.id = i + 1; e.entryNumber = i + 1 })
  for (const e of list) {
    if (e.reversesEntryId != null) e.reversesEntryId = remap.get(e.reversesEntryId) ?? null
    if (e.reversedByEntryId != null) e.reversedByEntryId = remap.get(e.reversedByEntryId) ?? null
  }
  s.journal = list
  return s
}
const retro = (s: unknown) => checkInvariantsOn(s).filter((x) => x.startsWith('ث3') && x.includes('مقفلة'))
const checkInvariantsOn = (s: unknown) => (kit.checkInvariants({ st: () => s as never }, { allowNegativeTreasury: true }).errors as string[])

const kit = await import('../scripts/auditKit.mjs')

/** رحلة حقيقية على المستودع: مصروف في السنة الماضية ← إقفال ← إعادة فتح ← تصحيح ← إقفال ثانٍ. تعيد القيود المهمة. */
function journey() {
  const fy = () => useAppStore.getState().fiscalYears.find((y) => y.nameAr === String(lastYear))!
  S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '5108', amountMinor: 7000, description: 'مصروف السنة', date: `${lastYear}-03-06` })
  const r1 = S().closeFiscalYear(fy(), useAppStore.getState().fiscalYears)
  const close1 = S().journal.find((e) => e.sourceType === 'year_closing')!
  const reopened = S().reopenFiscalYear(fy(), useAppStore.getState().fiscalYears)
  const reopenRev = S().journal.find((e) => e.id === reopened.reversedEntryId)!
  S().postManualEntry({ date: `${lastYear}-12-15`, description: 'مصروف اكتُشف متأخراً', lines: [{ accountCode: '5108', debit: 3000, credit: 0, note: '' }, { accountCode: '1101', debit: 0, credit: 3000, note: '' }] })
  const correction = S().journal.find((e) => e.sourceType === 'manual')!
  const r2 = S().closeFiscalYear(fy(), useAppStore.getState().fiscalYears)
  const close2 = S().journal.filter((e) => e.sourceType === 'year_closing').at(-1)!
  return { fy, r1, r2, close1, close2, reopenRev, correction }
}

describe('ث3 عبر آلية الإقفال — السنة مقفلة «لحظة إنشاء القيد» لا «بعد أول قيد إقفال»', () => {
  it('① رحلة حقيقية (إقفال ← إعادة فتح ← تصحيح ← إقفال ثانٍ): لا خطأ ث3، والمحرك يطابق أرقامه', () => {
    const { fy, r1, r2, close1, close2, reopenRev, correction } = journey()
    const errors = checkInvariantsOn(cloneState())
    expect(errors, errors.join(' | ')).toEqual([])
    expect(fy().status).toBe('closed')
    expect(reopenRev.reversesEntryId).toBe(close1.id)
    expect(r2.netProfitMinor).toBe(r1.netProfitMinor - 3000)
    const mech = kit.closingMechanismIds(S().journal) as Set<number>
    expect([...mech].sort(), 'آلية الإقفال = إقفالان + عكس واحد').toEqual([close1.id, reopenRev.id, close2.id].sort())
    expect(mech.has(correction.id), 'قيد التصحيح ليس من آلية الإقفال').toBe(false)
  })

  it('② تحكم سالب: سند مُحقون بعد الإقفال الأول وقبل إعادة الفتح ⇒ يُعلَّم مرة واحدة برقم قيده', () => {
    const { close1 } = journey()
    const s = injectManual(cloneState(), close1.id, `${lastYear}-12-20`)
    const flagged = retro(s)
    expect(flagged).toHaveLength(1)
    expect(flagged[0]).toContain(`قيد #${close1.id + 1}`)
    expect(flagged[0]).toContain('(manual)')
  })

  it('③ ضابط الأساس: إقفال واحد بلا إعادة فتح + سند ⇒ يُعلَّم؛ وسند بتاريخ السنة الجارية بعد الإقفالين ⇒ لا يُعلَّم', () => {
    const { close1 } = journey()
    const onlyFirstClose = { ...cloneState(), journal: cloneState().journal.filter((e) => e.id <= close1.id) }
    expect(retro(injectManual(onlyFirstClose, close1.id, `${lastYear}-12-20`))).toHaveLength(1)
    const last = cloneState().journal.at(-1)!
    expect(retro(injectManual(cloneState(), last.id, `${thisYear}-01-15`))).toEqual([])
  })

  it('④ المقارنة رقمية: `Z` و`+00:00` لحظة واحدة ⇒ الترتيب بالرقم (نصياً كانت `Z` «بعده» دائماً)', () => {
    const y = years[0]!
    const close = { id: 5, entryNumber: 5, date: `${lastYear}-12-31`, sourceType: 'year_closing', reversesEntryId: null, createdAt: `${thisYear}-01-01T10:00:00.000+00:00`, lines: [] }
    const sameInstantZ = { id: 3, entryNumber: 3, date: `${lastYear}-06-01`, sourceType: 'manual', reversesEntryId: null, createdAt: `${thisYear}-01-01T10:00:00.000Z`, lines: [] }
    const [timeline] = kit.closureTimelines([close, sameInstantZ], [y]) as { wasClosedWhen: (e: unknown) => boolean }[]
    expect(`${thisYear}-01-01T10:00:00.000Z` > `${thisYear}-01-01T10:00:00.000+00:00`, 'المقارنة النصية كانت ستعتبره بعد الإقفال').toBe(true)
    expect(timeline!.wasClosedWhen(sameInstantZ), 'اللحظة نفسها والرقم أصغر ⇒ أُنشئ قبل الإقفال').toBe(false)
    const [after] = kit.closureTimelines([close, { ...sameInstantZ, id: 9, entryNumber: 9 }], [y]) as { wasClosedWhen: (e: unknown) => boolean }[]
    expect(after!.wasClosedWhen({ ...sameInstantZ, id: 9, entryNumber: 9 }), 'اللحظة نفسها والرقم أكبر ⇒ أُنشئ بعد الإقفال').toBe(true)
    expect(kit.closingMechanismIds([{ ...close }, { ...sameInstantZ, id: 6, reversesEntryId: 5 }, { ...sameInstantZ, id: 7, reversesEntryId: 6 }, { ...sameInstantZ, id: 8, reversesEntryId: 3 }]).size, 'السلسلة: إقفال ← عكسه ← عكس العكس فقط').toBe(3)
  })

  it('⑤ الإصلاح مثبت في الكود: auditKit تستخدم closureTimelines ولا تعد إلى «أول قيد إقفال»', () => {
    const src = readFileSync(join(process.cwd(), 'scripts/auditKit.mjs'), 'utf8')
    const body = src.slice(src.indexOf('export function checkInvariants'), src.indexOf('export function assertInvariants'))
    expect(body).toMatch(/const closures = closureTimelines\(journal, years\)/)
    expect(body).toMatch(/wasClosedWhen\(e\)/)
    expect(body).not.toMatch(/journal\.find\(\(x\) => x\.sourceType === 'year_closing'/)
    expect(src).toMatch(/closes\.filter\(\(c\) => createdBefore\(c, e\)\)\.length > reopens\.filter/)
  })
})
