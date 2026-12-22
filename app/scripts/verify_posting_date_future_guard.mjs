/**
 * verify_posting_date_future_guard.mjs — الطبقة ④ من منهجية الفحص: **تحصين المدخلات**
 * حارس «تاريخ الترحيل لا يكون في المستقبل» على مصادر الترحيل غير المحروسة — البند 7 (متابعة 2) من
 * خطة التدقيق المحاسبي الشامل (الفجوة 5 في «مراجعة المشاريع وضريبة السعودية»: «لم تُراجع كل مصادر الترحيل»).
 * الفجوة المؤكدة بالتجربة قبل العلاج: خمسة مسارات تقبل تاريخاً مستقبلياً وترحّل القيد به — القيد اليدوي،
 * استبعاد أصل، سداد استحقاق مصروف شراء، تكلفة مشروع (نقداً)، والتصنيع — بينما السنة المقفلة مرفوضة فيها
 * (ledgerGuard) وكل مسار آخر يرفض المستقبل («تاريخ الفاتورة لا يكون في المستقبل»). القيد المستقبلي لا تراه
 * التقارير (date <= to) فيظهر النظام «متوازناً» بينما المال تحرّك فعلاً.
 * العلاج: حارس مشترك `assertPostingDateNotFuture` (repo.ts) يرفض `date > اليوم` برسالة تسمّي التاريخين،
 * مستدعى من المسارات الخمسة؛ و`max` = اليوم في ثلاثة حقول تاريخ في الواجهة (قيد يدوي/تكلفة مشروع/تصنيع).
 * يثبت أن:
 * 1) كل مسار من الخمسة بتاريخ مستقبلي (غداً / بعد 400 يوم) → رفض برسالة تسمّي التاريخين وبلا أثر — بلا سنوات مالية.
 * 2) داخل سنة مفتوحة + سنة مقفلة: المستقبل ما زال مرفوضاً، واليوم والأمس مقبولان بتاريخهما.
 * 3) السنة المقفلة ما زالت مرفوضة في المسارات الخمسة (لم يُضعف الحارس الجديد حارس الفترة).
 * 4) الصيغة غير الصالحة على مسار لا يفحصها سابقاً (سداد الاستحقاق) → رفض «غير صالح» بلا أثر.
 * 5) حقيقة الفجوة قبل العلاج موثّقة من الكود: الحارس المشترك معرّف ومستدعى خمس مرات بأسماء المسارات،
 *    وحقول التاريخ الثلاثة في الواجهة تحمل `max`.
 * 6) الثوابت العشر (auditKit) بعد كل السيناريوهات.
 * تشغيل: node --experimental-strip-types scripts/verify_posting_date_future_guard.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, allowNegativeStock: true, countryCode: 'SA', activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered', taxInclusive: false }, fiscalYears: [] }, version: 2 }))

const here = dirname(fileURLToPath(import.meta.url))
const { useDataStore, useRawDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { todayLocalIso } = await import('../src/core/time.ts')
const { draftFromCategory } = await import('../src/core/items.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()
const TODAY = todayLocalIso()
const addDays = (iso, days) => { const d = new Date(`${iso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
const TOMORROW = addDays(TODAY, 1), NEXT_YEAR = addDays(TODAY, 400), YESTERDAY = addDays(TODAY, -1)
const YEAR = TODAY.slice(0, 4), PREV = String(Number(YEAR) - 1)
const CLOSED_DAY = `${PREV}-06-30`
const YEARS = [{ id: 1, nameAr: PREV, startDate: `${PREV}-01-01`, endDate: `${PREV}-12-31`, status: 'closed' }, { id: 2, nameAr: YEAR, startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31`, status: 'open' }]
const setup = { ...useAppStore.getState().setup, allowNegativeTreasury: true, requireOpenShiftForSales: false, countryCode: 'SA', activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered' }

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const snapshot = () => JSON.stringify({ j: S().journal, a: S().assets, p: S().purchaseExpensePayables, v: S().vouchers, c: S().projectCosts, i: S().items, b: S().batches, po: S().productionOrders })
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.join(' | ')) }
/** يحاول العملية ويعيد { accepted, message, unchanged } */
const attempt = (fn) => { const before = snapshot(); try { const out = fn(); return { accepted: true, out, message: '', unchanged: snapshot() === before } } catch (e) { return { accepted: false, message: e.message, unchanged: snapshot() === before } } }
const rejected = (r, pattern) => !r.accepted && pattern.test(r.message) && r.unchanged
const futureMsg = (label, date) => new RegExp(`${label} لا يكون في المستقبل \\(${date} بعد اليوم ${TODAY}\\)`)

const seedItem = { id: 901, nameAr: 'صنف اختبار', sku: 'PER-901', barcodes: [], categoryId: 1, baseUnit: 'قطعة', extraUnits: [], costMinor: 0, stockQty: 0, priceMinor: 20000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, isActive: true }

/**
 * يهيّئ المستودع بتجهيزات المسارات الخمسة: مورد/خزينتان/مخزنان/صنف خام بصرفية 100 (قيد افتتاح 1103 يُبقي ث5)/منتج/صنف الاستحقاق.
 * الأصناف تُزال ثم تُعاد عبر `addItem` (لا زراعة يدوية لكميات بلا قيد) فتكون معرّفاتها: خام 1 · منتج 2 · استحقاق 901 (مزروع بكمية صفر).
 */
function reset(withYears) {
  useAppStore.setState({ ...useAppStore.getState(), setup, companySetup: setup, fiscalYears: withYears ? YEARS : [] })
  useDataStore.setState({
    ...useRawDataStore.getState(), currentUserId: null, activeBranchId: null, branches: [], employees: [], customers: [], projects: [], projectCosts: [], assets: [], purchases: [], purchaseReturns: [], purchaseExpensePayables: [], purchaseExpenseReversals: [], vehicleCostEntries: [], productionOrders: [], transfers: [], sales: [], saleReturns: [], vouchers: [], batches: [], recipes: [], journal: [], items: [],
    suppliers: [{ id: 801, nameAr: 'مورد اختبار', phone: '', notes: '', openingBalanceMinor: 0 }],
    warehouses: [{ id: 1, nameAr: 'الرئيسي', code: 'MAIN', isMain: true }, { id: 2, nameAr: 'منتج تام', code: 'FIN', isMain: false }],
    treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', openingBalanceMinor: 5_000_000, isDefault: true }, { code: '1102', nameAr: 'البنك', kind: 'bank', openingBalanceMinor: 5_000_000 }],
  })
  S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'خامة', sku: 'RAW', costMinor: 100, stockQty: 100, priceMinor: 150 })
  S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'منتج', sku: 'FIN', costMinor: 0, stockQty: 0, priceMinor: 150 })
  useDataStore.setState({ ...useRawDataStore.getState(), items: [...S().items, { ...seedItem, id: 901 }] })
}

/** عمليات المسارات الخمسة كدوال تُمرَّر لها القيود الحالية (معرّفات مستندات التأسيس) */
const manualEntry = (_id, date) => () => S().postManualEntry({ date, description: 'قيد', lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '3101', debit: 0, credit: 100 }] })
const newAsset = () => S().addAsset({ nameAr: 'جهاز', costMinor: 50000, salvageMinor: 0, lifeMonths: 60, paidMinor: 0, supplierId: null, treasury: '1101', notes: '', funding: 'capital' }).id
const dispose = (assetId, date) => () => S().disposeAsset({ assetId, mode: 'scrap', proceedsMinor: 0, reason: 'خردة', date })
const newPayable = () => { const purchase = S().postPurchase({ supplierId: 801, date: YESTERDAY, lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], expenses: [{ nameAr: 'خدمة', amountMinor: 5000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }], paidMinor: 0, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '' }); return S().purchaseExpensePayables.find((row) => row.purchaseId === purchase.id).id }
const settle = (payableId, date) => () => S().settlePurchaseExpensePayable({ payableId, amountMinor: 5000, treasury: '1101', date })
const newProject = () => S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: `${YEAR}-01-01`, notes: '' }).id
const projectCost = (projectId, date) => () => S().addProjectCost({ projectId, amountMinor: 5000, payment: 'cash', paidMinor: 5000, treasury: '1102', description: 'تكلفة', date })
const produce = (_id, date) => () => S().postProduction({ productItemId: 2, producedQty: 2, ingredients: [{ itemId: 1, qty: 2 }], ingredientWarehouseId: 1, outputWarehouseId: 2, date })

/** مصفوفة المسارات: [اسم، تسمية الرسالة، مُنشئ التأسيس، منشئ العملية، تاريخ القيد المتوقع بعد القبول] */
const PATHS = [
  ['القيد اليدوي postManualEntry', 'تاريخ القيد اليدوي', () => null, manualEntry],
  ['استبعاد أصل disposeAsset', 'تاريخ الاستبعاد', newAsset, dispose],
  ['سداد استحقاق settlePurchaseExpensePayable', 'تاريخ سداد الاستحقاق', newPayable, settle],
  ['تكلفة مشروع addProjectCost', 'تاريخ تكلفة المشروع', newProject, projectCost],
  ['التصنيع postProduction', 'تاريخ التصنيع', () => null, produce],
]

console.log(`🧾 التأسيس: منشأة سعودية مسجلة · اليوم ${TODAY} · غداً ${TOMORROW} · بعد 400 يوم ${NEXT_YEAR}`)

/* ─── 1) مستقبل → رفض بلا أثر (بلا سنوات مالية) ─── */
reset(false)
console.log('\n1️⃣ تاريخ مستقبلي → رفض برسالة تسمّي التاريخين وبلا أثر (بلا سنوات مالية)')
for (const [name, label, seedId, op] of PATHS) {
  const id = seedId()
  for (const d of [TOMORROW, NEXT_YEAR]) {
    const r = attempt(op(id, d))
    ok(`${name}: ${d} مرفوض «${label} لا يكون في المستقبل (${d} بعد اليوم ${TODAY})» وبلا أثر`, rejected(r, futureMsg(label, d)), r.message)
  }
  const r = attempt(op(id, TODAY))
  ok(`${name}: ${TODAY} (اليوم) مقبول`, r.accepted, r.message)
}
invariants('بعد 1')

/* ─── 2) داخل سنة مفتوحة + مقفلة: المستقبل مرفوض؛ اليوم والأمس مقبولان بتاريخهما ─── */
reset(true)
console.log(`\n2️⃣ داخل السنة المفتوحة ${YEAR} (+ ${PREV} مقفلة): المستقبل مرفوض؛ اليوم والأمس مقبولان بتاريخهما`)
for (const [name, label, seedId, op] of PATHS) {
  const r = attempt(op(seedId(), TOMORROW))
  ok(`${name}: غداً مرفوض وبلا أثر`, rejected(r, futureMsg(label, TOMORROW)), r.message)
  for (const d of [TODAY, YESTERDAY]) {
    const before = S().journal.length
    const a = attempt(op(seedId(), d))
    ok(`${name}: ${d} مقبول والقيد بتاريخه`, a.accepted && S().journal.length > before && S().journal.at(-1).date === d, a.message)
  }
}
invariants('بعد 2')

/* ─── 3) السنة المقفلة ما زالت مرفوضة ─── */
reset(true)
console.log(`\n3️⃣ السنة المقفلة ${PREV} ما زالت مرفوضة في المسارات الخمسة (${CLOSED_DAY})`)
for (const [name, , seedId, op] of PATHS) {
  const r = attempt(op(seedId(), CLOSED_DAY))
  ok(`${name}: ${CLOSED_DAY} مرفوض «مقفلة» وبلا أثر`, rejected(r, /مقفلة/), r.message)
}
ok('لا قيد بأثر رجعي داخل السنة المقفلة', S().journal.every((row) => row.date >= `${YEAR}-01-01`))

/* ─── 4) صيغة غير صالحة على مسار لا يفحصها سابقاً ─── */
reset(true)
console.log('\n4️⃣ صيغة غير صالحة (سداد الاستحقاق) → رفض «غير صالح» وبلا أثر')
{
  const pid = newPayable()
  const r = attempt(settle(pid, '2026-13-45'))
  ok('settlePurchaseExpensePayable: 2026-13-45 مرفوض «تاريخ سداد الاستحقاق غير صالح» وبلا أثر', rejected(r, /تاريخ سداد الاستحقاق غير صالح/), r.message)
}

/* ─── 5) حقيقة الفجوة قبل العلاج موثّقة من الكود ─── */
console.log('\n5️⃣ الحارس المشترك معرّف ومستدعى من المسارات الخمسة؛ وحقول الواجهة تحمل max')
{
  const repo = readFileSync(join(here, '..', 'src', 'data', 'repo.ts'), 'utf8')
  ok('assertPostingDateNotFuture معرّف في repo.ts', /function assertPostingDateNotFuture\(label: string, date: string\): void \{/.test(repo))
  ok('يتحقق الصيغة أولاً ثم المستقبل (date > todayLocalIso())', /function assertPostingDateNotFuture[\s\S]{0,900}?isValidExpiryDate\(date\)[\s\S]{0,600}?todayLocalIso\(\)[\s\S]{0,200}?date > today/.test(repo))
  // 2026-12-14: أربعة مسارات انتقلت إلى الحارس الأشمل assertDocumentPostingDate (يفوّض الصلاحية/المستقبل لهذا الحارس ويضيف السنة المقفلة)
  for (const label of ['القيد اليدوي', 'سداد الاستحقاق', 'تكلفة المشروع', 'التصنيع', 'الاستبعاد']) {
    ok(`مستدعى في مساره: ${label}`, new RegExp(`(?:assertPostingDateNotFuture\\('(?:تاريخ )?${label}', |assertDocumentPostingDate\\(state, [^,]+, '(?:تاريخ )?${label}'\\))`).test(repo))
  }
  ok('المسارات الخمسة كلها محروسة بأحد الحارسين (العدد لا يقل عن 5)', ((repo.match(/assertPostingDateNotFuture\('/g) ?? []).length + (repo.match(/assertDocumentPostingDate\(state, /g) ?? []).length) >= 5)
  const ui = (p) => readFileSync(join(here, '..', 'src', 'ui', p), 'utf8')
  ok('JournalPage: حقل تاريخ القيد اليدوي max={todayLocalIso()}', /<input type="date" max=\{todayLocalIso\(\)\} value=\{mDate\}/.test(ui('pages/JournalPage.tsx')))
  ok('RecipesPage: حقل تاريخ التصنيع max={todayLocalIso()}', /<input type="date" className=\{inputCls\} max=\{todayLocalIso\(\)\} value=\{productionDate\}/.test(ui('pages/RecipesPage.tsx')))
  ok('ProjectExpenseWindowView: حقل تاريخ التكلفة max={todayLocalIso()}', /<input type="date" max=\{todayLocalIso\(\)\} value=\{date\}[\s\S]*?data-expense-date/.test(ui('windows/ProjectExpenseWindowView.tsx')))
}

invariants('النهائية')
console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
