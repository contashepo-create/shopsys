/**
 * verify_assets_ledger_reconciliation.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * تقرير الأصول الثابتة ↔ الدفتر (1201 أصول ومعدات / 1202 مجمع الإهلاك) — AUDIT-006 (الجزء الباقي — 2026-12-05).
 * فجوتان مؤكدتان بالتجربة قبل العلاج:
 *  (أ) **المستبعد يدخل الإجماليات**: بعد استبعاد الأصل الوحيد (بيع) دفتر 1201 = 0 (قيد الاستبعاد أخرج تكلفته)
 *      بينما `assetsReport` أعاد «تكلفة الأصول 5,000.00 / القيمة الدفترية 5,000.00» وصفحة الأصول تعرضها ⇒
 *      التقرير يخالف الدفتر بمقدار تكلفة كل مستبعد (لا ثابت يلتقطه: القيد سليم، العرض وحده الخاطئ).
 *  (ب) **رصيد بلا أصل فردي غير مرئي**: رصيد افتتاحي إجمالي بنوع «حساب عام» على 1201 (أصول منتقلة من نظام
 *      سابق) ⇒ الدفتر 15,000.00 وتقرير الأصول 5,000.00 بلا أي تعليم — لا يظهر ولا يُهلك ولا يعرف المحاسب أنه معلّق.
 * العلاج: (أ) الإجماليات للأصول القائمة فقط والصفوف كلها بعلم `disposed`؛ (ب) `assetsLedgerReconciliation`
 * تحسب الفرق بين الدفتر والسجل (موجب: رصيد بلا أصل؛ سالب: أصول مسجلة أكبر من الدفتر) وتعرضه الصفحة علماً
 * — يُعلَّم ولا يُخمَّن ولا يُوزَّع على الأصول.
 * يثبت أن:
 * 1) بعد الاستبعاد: الإجماليات 0 = الدفتر 1201، والصفوف تحتوي المستبعد بعلمه، والمطابقة غير متباعدة؛
 * 2) أصل + إهلاك شهري مُرحَّل: مجمع التقرير = دفتر 1202 بالقرش (لا إنذار كاذب)؛
 * 3) رصيد افتتاحي إجمالي على 1201: المطابقة تسمّي الدفتر والمسجّل والفرق (1,000,000.00) ولا تُضخّم الإجماليات؛
 * 4) قيد يدوي دائن على 1202 ⇒ متباعد في جهة المجمع فقط؛
 * 5) أصلان أحدهما مستبعد: الإجماليات = الأصل القائم فقط = الدفتر؛
 * 6) الثوابت العشر بعد كل السيناريوهات؛
 * 7) الإصلاح مثبت في الكود: الصفحة تحسب المطابقة من `journal` وتعرض علماً عند التباعد؛ `assetsReport` تستثني
 *    المستبعد من الإجماليات؛ والحارس (الطبقة ④) يمنع الافتتاحي الإجمالي على حسابات المراقبة المقفلة.
 * تشغيل: node --experimental-strip-types scripts/verify_assets_ledger_reconciliation.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))

const here = dirname(fileURLToPath(import.meta.url))
const { useDataStore, useRawDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { assetsReport, assetsLedgerReconciliation, depreciationSchedule } = await import('../src/core/assets.ts')
const { LOCKED_CONTROL_ACCOUNTS } = await import('../src/core/accounting.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.join(' | ')) }
const balance = (code) => S().journal.reduce((s, e) => s + e.lines.filter((l) => l.accountCode === code).reduce((x, l) => x + l.debit - l.credit, 0), 0)
const addForklift = () => { S().addAsset({ nameAr: 'رافعة شوكية', costMinor: 500_000, salvageMinor: 0, lifeMonths: 60, paidMinor: 500_000, notes: '', funding: 'cash' }); return S().assets.at(-1).id }

function reset() {
  const app = useAppStore.getState()
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...useRawDataStore.getState(), currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], assets: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [] })
}

console.log('🧾 التأسيس: متجر بلا أصول · اقتناء نقدي · استبعاد · إهلاك · افتتاحي «حساب عام» · قيد يدوي')

/* ─── 1) الاستبعاد ─── */
reset()
console.log('\n1️⃣ استبعاد الأصل الوحيد: الإجماليات = الدفتر')
{
  const id = addForklift()
  ok('قبل الاستبعاد: التقرير 500,000.00 = دفتر 1201', assetsReport(S().assets).totalCostMinor === 500_000 && balance('1201') === 500_000)
  S().disposeAsset({ assetId: id, mode: 'sale', proceedsMinor: 100_000, reason: 'بيع' })
  ok('قيد الاستبعاد أخرج التكلفة: دفتر 1201 = 0', balance('1201') === 0)
  const r = assetsReport(S().assets)
  ok('التقرير: تكلفة/قيمة دفترية = 0 (كانت 500,000.00 قبل العلاج)', r.totalCostMinor === 0 && r.totalBookMinor === 0, JSON.stringify({ c: r.totalCostMinor, b: r.totalBookMinor }))
  ok('الصفوف ما زالت تحمل المستبعد بعلم disposed (للتاريخ والشارة)', r.rows.length === 1 && r.rows[0].disposed === true && r.disposedCount === 1 && r.activeCount === 0)
  ok('المطابقة غير متباعدة (دفتر 0 = مسجّل 0)', assetsLedgerReconciliation(S().assets, S().journal).divergent === false)
}

/* ─── 2) الإهلاك ─── */
reset()
console.log('\n2️⃣ أصل + إهلاك شهري مُرحَّل: مجمع التقرير = دفتر 1202 بالقرش')
{
  addForklift()
  S().postMonthlyDepreciation()
  const monthly = depreciationSchedule(500_000, 0, 60)[0]
  ok(`قسط الشهر ${monthly} رُحِّل: دفتر 1202 دائن = القسط`, -balance('1202') === monthly && S().assets[0].monthsDepreciated === 1)
  const r = assetsReport(S().assets)
  ok('مجمع التقرير = القسط (لا إنذار كاذب)', r.totalAccumulatedMinor === monthly && r.totalBookMinor === 500_000 - monthly)
  const rec = assetsLedgerReconciliation(S().assets, S().journal)
  ok('المطابقة: التكلفة والمجمع متطابقان — غير متباعدة', rec.unassignedCostMinor === 0 && rec.unassignedAccumulatedMinor === 0 && rec.divergent === false, JSON.stringify(rec))
}
invariants('بعد 2')

/* ─── 3) الافتتاحي الإجمالي على 1201 ─── */
reset()
console.log('\n3️⃣ رصيد افتتاحي إجمالي على 1201 (أصول منتقلة): يُعلَّم ولا يُخمَّن')
{
  addForklift()
  S().setOpeningBalance({ kind: 'account', refId: '1201', amountMinor: 1_000_000, label: 'أصول منتقلة من النظام السابق' })
  ok('الدفتر 1201 = 15,000.00 (أصل + افتتاحي)', balance('1201') === 1_500_000)
  const r = assetsReport(S().assets)
  ok('التقرير لا يُضخَّم بالإجمالي: 5,000.00 للأصل الفردي فقط', r.totalCostMinor === 500_000 && r.activeCount === 1)
  const rec = assetsLedgerReconciliation(S().assets, S().journal)
  ok('المطابقة تسمّي: الدفتر 15,000.00 · المسجّل 5,000.00 · الفرق 10,000.00 بلا أصل', rec.ledgerCostMinor === 1_500_000 && rec.registeredCostMinor === 500_000 && rec.unassignedCostMinor === 1_000_000 && rec.divergent === true, JSON.stringify(rec))
  ok('جهة المجمع غير متباعدة', rec.unassignedAccumulatedMinor === 0)
}

/* ─── 4) قيد يدوي على 1202 ─── */
reset()
console.log('\n4️⃣ قيد يدوي دائن على 1202 (إعادة تصنيف): متباعد في المجمع فقط')
{
  addForklift()
  S().postManualEntry({ date: new Date().toISOString().slice(0, 10), lines: [{ accountCode: '5107', debit: 50_000, credit: 0, note: 'تسوية' }, { accountCode: '1202', debit: 0, credit: 50_000, note: 'إعادة تصنيف' }], note: 'قيد تسوية' })
  const rec = assetsLedgerReconciliation(S().assets, S().journal)
  ok('التكلفة مطابقة والمجمع متباعد بـ50,000.00', rec.unassignedCostMinor === 0 && rec.unassignedAccumulatedMinor === 50_000 && rec.divergent === true, JSON.stringify(rec))
}

/* ─── 5) أصلان أحدهما مستبعد ─── */
reset()
console.log('\n5️⃣ أصلان، أحدهما مستبعد: الإجماليات = القائم فقط = الدفتر')
{
  const a = addForklift()
  S().addAsset({ nameAr: 'حاسوب', costMinor: 300_000, salvageMinor: 0, lifeMonths: 36, paidMinor: 300_000, notes: '', funding: 'cash' })
  S().disposeAsset({ assetId: a, mode: 'scrap', proceedsMinor: 0, reason: 'خردة' })
  const r = assetsReport(S().assets)
  ok('دفتر 1201 = 3,000.00 (الحاسوب)', balance('1201') === 300_000)
  ok('التقرير: التكلفة 3,000.00 · القائم 1 · المستبعد 1 · الصفوف 2', r.totalCostMinor === 300_000 && r.activeCount === 1 && r.disposedCount === 1 && r.rows.length === 2)
  ok('المطابقة غير متباعدة', assetsLedgerReconciliation(S().assets, S().journal).divergent === false)
}
invariants('النهائية')

/* ─── 6) الكود ─── */
console.log('\n6️⃣ الكود: الصفحة تعرض العلم، وassetsReport تستثني المستبعد، والحارس يمنع الافتتاحي على حسابات المراقبة')
{
  const page = readFileSync(join(here, '..', 'src', 'ui', 'pages', 'AssetsPage.tsx'), 'utf8')
  ok('AssetsPage تحسب assetsLedgerReconciliation(assets, journal)', /assetsLedgerReconciliation\(assets, journal\)/.test(page))
  ok('AssetsPage تعرض علماً عند recon.divergent (data-testid)', /recon\.divergent && \(/.test(page) && /data-testid="assets-ledger-reconciliation"/.test(page))
  ok('العلم يذكر الفرق ويقول «لا يُخمَّن ولا يُوزَّع تلقائياً»', /unassignedCostMinor/.test(page) && /لا يُخمَّن ولا يُوزَّع تلقائياً/.test(page))
  const core = readFileSync(join(here, '..', 'src', 'core', 'assets.ts'), 'utf8')
  ok('assetsReport: الإجماليات على active فقط', /const active = rows\.filter\(\(r\) => !r\.disposed\)/.test(core) && /totalCostMinor: active\.reduce/.test(core))
  ok('assetsLedgerReconciliation تقرأ 1201 مدين−دائن و1202 دائن−مدين', /accountCode === '1201'\) cost \+= l\.debit - l\.credit/.test(core) && /accountCode === '1202'\) acc \+= l\.credit - l\.debit/.test(core))
  const repo = readFileSync(join(here, '..', 'src', 'data', 'repo.ts'), 'utf8')
  ok('حارس الطبقة ④ موجود: LOCKED_CONTROL_ACCOUNTS داخل setOpeningBalance', repo.indexOf('LOCKED_CONTROL_ACCOUNTS[String(args.refId)]') > repo.indexOf('setOpeningBalance: (args) => {') && repo.indexOf('LOCKED_CONTROL_ACCOUNTS[String(args.refId)]') < repo.indexOf('setOpeningItemStock: (args) => {'))
  ok('قائمة الحسابات المقفلة كما هي', Object.keys(LOCKED_CONTROL_ACCOUNTS).length === 6)
}

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
