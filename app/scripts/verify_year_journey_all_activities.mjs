#!/usr/bin/env node
/**
 * verify_year_journey_all_activities.mjs — الطبقة ⑤ (سلاسل العمليات المترابطة).
 *
 * خطة التدقيق المحاسبي الشامل 2026 — المرحلة 3 (تدقيق نشاط بنشاط)، بند «ما يزال متبقياً»:
 * «لا توجد رحلة موحدة لكل نشاط تجمع الافتتاح والمخزون/التسوية والتقارير والإقفال».
 *
 * لكل قالب من قوالب الأنشطة الـ29 تُشغَّل رحلة سنة كاملة بسنة منتهية (السنة الماضية) وسنة جارية:
 *   افتتاح: مخزون ← رصيد مورد منتقل ← رأس مال معلن
 *   تجارة: شراء آجل ← بيع نقدي ← بيع آجل ← سند قبض ← سند صرف ← مرتجع شراء
 *   إقفال: تصفير القوائم ← قفل الفترة ← إعادة فتح ← قيد تصحيح ← إقفال ثانٍ ← قفل ثانٍ ← بيع في السنة الجارية
 * بعد كل خطوة: الثوابت العشرة (`assertInvariants`). ث3 منها يمرّ الآن عبر آلية الإقفال — كان عكسُ قيد الإقفال
 * عند إعادة الفتح يُعلَّم «أثر رجعي» خطأً لأن الفحص كان يقارن بوقت **أول** قيد إقفال فقط (أُصلح في
 * `closureTimelines` بعدة التدقيق؛ الضوابط أسفل البوابة تثبت أنه ما زال يلتقط المخالفة الحقيقية).
 * الأرقام: تصفير 4xxx/5xxx داخل السنة بعد كل إقفال؛ تقرير السنة = −Σ(مدين−دائن) للقوائم قبل الإقفال؛
 * الإقفال الثاني بالصافي المصحح بلا تضاعف؛ قفل الفترة يرفض برسالة صريحة بلا أثر جزئي.
 * البيع يُرحَّل بيومه (لا وسيط تاريخ له) فيقع في السنة الجارية — الرحلة تعبر سنتين عمداً.
 */
import { freshCase, assertInvariants, addSimpleItem, addParty, reporter, snapshot, useAppStore, checkInvariants, closingMechanismIds } from './auditKit.mjs'
import { ACTIVITY_TEMPLATES } from '../src/core/activities.ts'
import { buildFiscalYearReport } from '../src/core/fiscal.ts'
import { todayLocalIso } from '../src/core/time.ts'

const R = reporter('الرحلة السنوية الموحدة على قوالب الأنشطة (الطبقة ⑤)')

const thisYear = Number(todayLocalIso().slice(0, 4))
const closedYear = thisYear - 1
const years = (cy) => [
  { id: 1, nameAr: String(cy), startDate: `${cy}-01-01`, endDate: `${cy}-12-31`, status: 'open' },
  { id: 2, nameAr: String(cy + 1), startDate: `${cy + 1}-01-01`, endDate: `${cy + 1}-12-31`, status: 'open' },
]

const inYear = (e, fy) => e.date >= fy.startDate && e.date <= fy.endDate
/** Σ(مدين − دائن) على حسابات القوائم (4xxx/5xxx) لقيود داخل السنة */
const plSum = (journal, fy) => journal.filter((e) => inYear(e, fy)).reduce((acc, e) => { for (const l of e.lines) if (l.accountCode[0] === '4' || l.accountCode[0] === '5') acc += l.debit - l.credit; return acc }, 0)
const balance = (journal, code) => journal.reduce((acc, e) => { for (const l of e.lines) if (l.accountCode === code) acc += l.debit - l.credit; return acc }, 0)
const closingsOf = (journal, fy) => journal.filter((e) => e.sourceType === 'year_closing' && inYear(e, fy))
const fiscalReport = (journal, fy) => buildFiscalYearReport(journal, fy, closingsOf(journal, fy).map((e) => e.id))

async function journey(activityId) {
  const c = await freshCase({ activityId, fiscalYears: years(closedYear) })
  const st = c.st
  const app = () => useAppStore.getState()
  const fyOf = () => app().fiscalYears.find((y) => y.nameAr === String(closedYear))
  const fy = fyOf()
  const item = addSimpleItem(c, { nameAr: 'صنف الرحلة', priceMinor: 10000 })
  const sup = addParty(c, 'supplier', 'مورد الرحلة')
  const cust = addParty(c, 'customer', 'عميل الرحلة')
  const d = (m, day) => `${closedYear}-${m}-${day}`
  const line = (qty) => ({ itemId: item.id, nameAr: 'صنف الرحلة', qty, unitPriceMinor: 10000, unitCostMinor: st().items.find((i) => i.id === item.id).costMinor, discountPercent: 0, soldByWeight: false })
  const sale = (qty, payment) => st().postSale({ lines: [line(qty)], payment, treasury: '1101', customerId: payment === 'credit' ? cust.id : null, invoiceDiscountPercent: 0, taxPercent: 14, taxInclusive: true, allowNegativeStock: false })
  const voucher = (kind, counter, amount, description, date) => st().postVoucher({ kind, treasury: '1101', counterAccountCode: counter, amountMinor: amount, description, date, ...(kind === 'receipt' ? { partyKind: 'customer', partyId: cust.id } : {}) })

  const step = (label, fn) => {
    try { const r = fn(); assertInvariants(`${activityId}: ${label}`, c); return r }
    catch (e) { throw new Error(`خطوة «${label}»: ${String(e.message).split('\n').slice(0, 3).join(' | ').slice(0, 320)}`) }
  }
  const lockProbe = (label) => {
    const before = snapshot(c)
    let message = ''
    try { voucher('payment', '5108', 1000, `${label} — سند داخل فترة مقفلة`, `${closedYear}-12-31`) } catch (e) { message = String(e.message) }
    return { rejected: message.length > 0, message, noEffect: snapshot(c) === before }
  }

  // ——— الافتتاح ———
  step('افتتاح المخزون', () => st().setOpeningItemStock({ itemId: item.id, qty: 40, unitCostMinor: 5000, effectiveDate: d('01', '01') }))
  step('رصيد مورد منتقل', () => st().setOpeningBalance({ kind: 'supplier', refId: sup.id, amountMinor: 150000, label: 'رصيد منتقل', effectiveDate: d('01', '01') }))
  step('رأس مال معلن', () => st().declareOpeningCapital(2000000, d('01', '01')))
  // ——— التجارة ———
  let pur
  step('شراء آجل', () => { pur = st().postPurchase({ supplierId: sup.id, date: d('03', '01'), treasury: '1101', notes: '', paidMinor: 0, expenses: [], lines: [{ itemId: item.id, qty: 100, unitPriceMinor: 6000 }] }) })
  step('بيع نقدي', () => sale(10, 'cash'))
  step('بيع آجل', () => sale(20, 'credit'))
  step('سند قبض', () => voucher('receipt', '1104', 50000, 'تحصيل من عميل', d('03', '05')))
  step('سند صرف', () => voucher('payment', '5108', 7000, 'مصروف الرحلة', d('03', '06')))
  step('مرتجع شراء', () => st().postPurchaseReturn({ purchaseId: pur.id, qtyByItem: new Map([[item.id, 10]]), refund: 'debt', reason: 'مرتجع الرحلة', approvedBy: 'المالك' }))

  // ——— الإقفال الأول ———
  const netBefore = -plSum(st().journal, fy)
  const retainedBefore = balance(st().journal, '3102')
  const r1 = step('الإقفال الأول', () => st().closeFiscalYear(fyOf(), app().fiscalYears))
  const closing1 = closingsOf(st().journal, fy)
  const rep1 = fiscalReport(st().journal, fyOf())
  const lock1 = lockProbe('بعد الإقفال الأول')
  const plAfterClose = plSum(st().journal, fy)
  const retainedShift = balance(st().journal, '3102') - retainedBefore

  // ——— إعادة الفتح ← تصحيح ← إقفال ثانٍ ———
  const reopened = step('إعادة الفتح', () => st().reopenFiscalYear(fyOf(), app().fiscalYears))
  const plAfterReopen = -plSum(st().journal, fy)
  const correction = 3000
  step('قيد تصحيح بعد إعادة الفتح', () => st().postManualEntry({ date: d('12', '15'), description: 'مصروف اكتُشف متأخراً', lines: [{ accountCode: '5108', debit: correction, credit: 0, note: '' }, { accountCode: '1101', debit: 0, credit: correction, note: '' }] }))
  const r2 = step('الإقفال الثاني', () => st().closeFiscalYear(fyOf(), app().fiscalYears))
  const closing2 = closingsOf(st().journal, fy)
  const reversals = st().journal.filter((e) => e.reversesEntryId != null && closing1.some((x) => x.id === e.reversesEntryId))
  const rep2 = fiscalReport(st().journal, fyOf())
  const lock2 = lockProbe('بعد الإقفال الثاني')
  // ——— السنة الجارية ما زالت حيّة ———
  step('بيع في السنة الجارية', () => sale(2, 'cash'))

  const problems = []
  const expect = (cond, msg) => { if (!cond) problems.push(msg) }
  expect(fyOf().status === 'closed', `حالة السنة بعد الإقفالين: ${fyOf().status}`)
  expect(plAfterClose === 0, `القوائم بعد الإقفال الأول ≠ 0: ${plAfterClose}`)
  expect(closing1.length === 1 && closing2.length === 2, `قيود الإقفال: ${closing1.length} ثم ${closing2.length}`)
  expect(r1.netProfitMinor === netBefore, `صافي الإقفال الأول ${r1.netProfitMinor} ≠ −Σ القوائم قبل الإقفال ${netBefore}`)
  expect(retainedShift === -netBefore, `تحرّك 3102 بعد الإقفال ${retainedShift} ≠ −الصافي ${-netBefore}`)
  expect(closing1[0].lines.every((l) => l.accountCode === '3102' || l.accountCode[0] === '4' || l.accountCode[0] === '5'), 'قيد الإقفال يلامس حساباً خارج القوائم و3102')
  expect(closing1[0].lines.filter((l) => l.accountCode === '3102').length === 1, 'قيد الإقفال يحمل أكثر من سطر على 3102')
  expect(rep1.netProfitMinor === netBefore && rep2.netProfitMinor === netBefore - correction, `تقرير السنة: ${rep1.netProfitMinor} / ${rep2.netProfitMinor} مقابل ${netBefore} / ${netBefore - correction}`)
  expect(lock1.rejected && /مقفلة/.test(lock1.message) && lock1.noEffect, `القفل بعد الإقفال الأول: ${lock1.rejected}/${lock1.noEffect} ${lock1.message.slice(0, 80)}`)
  expect(st().journal.find((e) => e.id === reopened.reversedEntryId)?.reversesEntryId === closing1[0].id, `إعادة الفتح تنشئ عكساً لقيد الإقفال: عكس ${reopened.reversedEntryId} لا يعكس ${closing1[0].id}`)
  expect(plAfterReopen === netBefore, `القوائم بعد إعادة الفتح ${plAfterReopen} ≠ ${netBefore}`)
  expect(reversals.length === 1, `عواكس قيد الإقفال الأول: ${reversals.length}`)
  expect(r2.netProfitMinor === netBefore - correction, `الإقفال الثاني ${r2.netProfitMinor} ≠ الصافي المصحح ${netBefore - correction} (تضاعف؟)`)
  expect(plSum(st().journal, fy) === 0, `القوائم بعد الإقفال الثاني ≠ 0: ${plSum(st().journal, fy)}`)
  expect(lock2.rejected && /مقفلة/.test(lock2.message) && lock2.noEffect, `القفل بعد الإقفال الثاني: ${lock2.rejected}/${lock2.noEffect}`)
  expect(closingMechanismIds(st().journal).size === closing2.length + reversals.length, `قيود آلية الإقفال ${closingMechanismIds(st().journal).size} ≠ ${closing2.length + reversals.length}`)
  return { c, problems, journal: st().journal, fyOf, netBefore, correction }
}

// ————————————————————————————————————————————————
// 1) الرحلة على القوالب الـ29
// ————————————————————————————————————————————————
R.section(`🧭 رحلة الافتتاح ← التجارة ← الإقفال ← إعادة الفتح ← الإقفال الثاني على ${ACTIVITY_TEMPLATES.length} قالباً (سنة ${closedYear} المقفلة + ${thisYear} الجارية)`)
let reference = null
for (const tpl of ACTIVITY_TEMPLATES) {
  try {
    const r = await journey(tpl.id)
    if (r.problems.length) console.log('     ', tpl.id, '→', r.problems.join(' | ').slice(0, 400))
    R.check(r.problems.length === 0, `${tpl.id}: 14 خطوة بثوابت سليمة و16 مطابقة أرقام إقفال`, r.problems.join(' | '))
    if (!reference) reference = r
  } catch (e) { R.check(false, `${tpl.id}: الرحلة اكتملت`, String(e.message).slice(0, 320)) }
}
R.check(ACTIVITY_TEMPLATES.length === 29, `عدد القوالب 29 (وجد ${ACTIVITY_TEMPLATES.length})`)
R.check(new Set(ACTIVITY_TEMPLATES.map((t) => t.id)).size === ACTIVITY_TEMPLATES.length, 'معرّفات القوالب فريدة')

// ————————————————————————————————————————————————
// 2) ضوابط ث3 عبر آلية الإقفال (على حالة حقيقية من الرحلة): لا إنذار كاذب، ولا مخالفة تفوت
// ————————————————————————————————————————————————
R.section('🔬 ضوابط ث3: السنة مقفلة «لحظة إنشاء القيد» — لا قبل ذلك ولا بعده')
if (reference) {
  const { c, fyOf } = reference
  const st = () => c.st()
  const fy = fyOf()
  const mech = closingMechanismIds(st().journal)
  const live = checkInvariants(c)
  R.check(!live.errors.some((x) => x.startsWith('ث3') && x.includes('مقفلة')), 'الرحلة الحية بعد الإقفال الثاني: ث3 لا يعلّم أي قيد (عكس الإقفال القانوني مرّ)', live.errors.join(' | '))
  // حقن سند يدوي بعد قيد معيّن بترتيب الرقم (createdAt مطابق له ⇒ الترتيب بالرقم حُكماً)، مع إعادة ترقيم
  // القيود وإصلاح مراجع العكس — ضوابط حتمية لا تعتمد على دقة الساعة بين الإقفال وإعادة الفتح.
  // نسخة عمل من حالة حقيقية: حالة المستودع تحمل دوالّ فلا تُنسخ بـstructuredClone — يُنسخ الدفتر وحده (هو ما يُعدَّل)
  const cloneCase = (src) => { const s = typeof src?.st === 'function' ? src.st() : src; return { ...s, journal: s.journal.map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l })) })) } }
  const inject = (src, afterId, date) => {
    const s = cloneCase(src)
    const idx = s.journal.findIndex((e) => e.id === afterId)
    const entry = { id: 0, entryNumber: 0, date, description: 'سند مُحقون للتحكم', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '5108', debit: 1000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 1000 }], createdBy: 'تحكم', createdAt: s.journal[idx].createdAt, reversedByEntryId: null, reversesEntryId: null }
    const list = [...s.journal.slice(0, idx + 1), entry, ...s.journal.slice(idx + 1)]
    const remap = new Map()
    list.forEach((e, i) => { remap.set(e.id, i + 1); e.id = i + 1; e.entryNumber = i + 1 })
    for (const e of list) {
      if (e.reversesEntryId != null) e.reversesEntryId = remap.get(e.reversesEntryId) ?? null
      if (e.reversedByEntryId != null) e.reversedByEntryId = remap.get(e.reversedByEntryId) ?? null
    }
    s.journal = list
    return { st: () => s }
  }
  const firstClose = st().journal.find((e) => mech.has(e.id) && e.sourceType === 'year_closing')
  const reopenRev = st().journal.find((e) => mech.has(e.id) && e.reversesEntryId === firstClose.id)
  const last = st().journal[st().journal.length - 1]
  const flagged = (caseObj) => checkInvariants(caseObj).errors.filter((x) => x.startsWith('ث3') && x.includes('مقفلة'))
  // (أ) سند رُحِّل بعد الإقفال الأخير بتاريخ داخل السنة ⇒ مخالفة
  const afterLastClose = inject(c, last.id, `${closedYear}-12-30`)
  R.check(flagged(afterLastClose).length === 1, 'تحكم سالب: سند بتاريخ السنة أُنشئ بعد الإقفال الأخير ⇒ يُعلَّم أثراً رجعياً', flagged(afterLastClose).join(' | ') || 'لم يُعلَّم')
  // (ب) سند رُحِّل بعد الإقفال الأخير بتاريخ السنة الجارية ⇒ ليس أثراً رجعياً
  const currentYearEntry = inject(c, last.id, `${thisYear}-01-15`)
  R.check(flagged(currentYearEntry).length === 0, 'تحكم: سند بتاريخ السنة الجارية بعد الإقفال ⇒ لا يُعلَّم', flagged(currentYearEntry).join(' | '))
  // (ج) سند رُحِّل بعد إعادة الفتح وقبل الإقفال الثاني (الفترة كانت مفتوحة) ⇒ ليس أثراً رجعياً — «المقارنة بآخر
  //     إقفال» وحدها كانت ستُعلّمه خطأً، و«المقارنة بأول إقفال» تعلّق كل شيء بعده: العدّ التصاعدي هو الصحيح
  const afterReopenBeforeSecondClose = inject(c, reopenRev.id, `${closedYear}-12-20`)
  R.check(flagged(afterReopenBeforeSecondClose).length === 0, 'تحكم: سند أُنشئ بعد إعادة الفتح وقبل الإقفال الثاني ⇒ لا يُعلَّم', flagged(afterReopenBeforeSecondClose).join(' | '))
  // (د) سند أُنشئ بعد الإقفال الأول وقبل إعادة الفتح ⇒ مخالفة (السنة كانت مقفلة لحظة إنشائه — القفل يرفضه أصلاً)
  const afterFirstCloseBeforeReopen = inject(c, firstClose.id, `${closedYear}-12-20`)
  R.check(flagged(afterFirstCloseBeforeReopen).length === 1, 'تحكم سالب: سند أُنشئ بعد الإقفال الأول وقبل إعادة الفتح ⇒ يُعلَّم', flagged(afterFirstCloseBeforeReopen).join(' | ') || 'لم يُعلَّم')
  // (هـ) ضابط الأساس: إقفال واحد بلا إعادة فتح، ثم سند بتاريخ السنة ⇒ يُعلَّم (حالة التصميم الأصلية للفحص)
  const firstCloseOnly = (() => { const s = cloneCase(c); s.journal = s.journal.filter((e) => e.id <= firstClose.id); return { st: () => s } })()
  const afterFirstCloseOnly = inject(firstCloseOnly, firstClose.id, `${closedYear}-12-20`)
  R.check(flagged(afterFirstCloseOnly).length === 1, 'تحكم سالب (الأساس): إقفال واحد بلا إعادة فتح ثم سند بتاريخ السنة ⇒ يُعلَّم', flagged(afterFirstCloseOnly).join(' | ') || 'لم يُعلَّم')
  // (و) قيود الآلية نفسها لا تُعلَّم أبداً
  const mechanismOnly = (() => { const s = cloneCase(c); s.journal = s.journal.filter((e) => mech.has(e.id)); return { st: () => s } })()
  R.check(flagged(mechanismOnly).length === 0, 'تحكم: قيود الإقفال وعكسه وحدها ⇒ لا تُعلَّم', flagged(mechanismOnly).join(' | '))
  R.check(mech.size === 3, `آلية الإقفال = إقفالان + عكس واحد (وجد ${mech.size})`)
}

R.done(`· ${ACTIVITY_TEMPLATES.length} قالباً`)
