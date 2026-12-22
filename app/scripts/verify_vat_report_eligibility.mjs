/**
 * verify_vat_report_eligibility.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * فحص الإقرار الضريبي وأهلية خصم المدخلات — البند 5 من خطة التدقيق المحاسبي الشامل (الفجوتان 2 و3 في
 * «مراجعة المشاريع وضريبة السعودية»):
 * 1) جدول التصنيف صريح وحاصر: كل عضو في اتحاد `SourceType` (يُقرأ من ledger.ts) له بند وعنوان، والمصادر
 *    التي تُرحّل ضريبة مدخلات (شراء/سيارات/تكلفة مشروع/مرتجع شراء) في بند المدخلات، والسندات تسوية، والبيع مختلط.
 * 2) ضريبة مدخلات فاتورة شراء السيارات (2102 مديناً) تُحتسب **مدخلات** لا «مخرجات سالبة»؛ وغير القابلة للاسترداد
 *    لا تلمس 2102 أصلاً (تُرسمل).
 * 3) ضريبة المدخلات على المصروفات الداخلية لفاتورة البيع مدخلاتٌ ولا تُنقص المخرجات؛ والقيد العاكس يُقلب مع أصله
 *    ولا يظهر صف «reversal» مستقل؛ ومرتجع المبيعات يُنقص المخرجات فقط.
 * 4) السندات على 2102 تسوية لا مخرجات/مدخلات؛ ومصروف العهدة بضريبة مدخلات (custodyInputVatMinor) مدخلاتٌ لا تسوية.
 * 5) القيود اليدوية والبلا مصدر اتجاهية بصف مستقل (دائن مخرجات/مدين مدخلات) — لا تسقط في «المخرجات».
 * 6) التفصيل `rows` يجمع بالقرش إلى البنود؛ netDue = مخرجات − مدخلات؛ remaining = netDue − settled؛ رصيد 2102 = remaining.
 * 7) مراجعة الأدلة من السجلات فقط: موثّق (مرجع + رقم ضريبي للمورد) / يحتاج مراجعة (أسباب صريحة) / غير قابل للتحقق
 *    (يدوي/سجل مفقود)؛ ومجموعها + التخفيضات = بند المدخلات بالقرش؛ ولا يُختلق مرجع لسجل قديم.
 * 8) حارس الإعدادات: منشأة غير مؤهلة ⇒ سبب `business_not_eligible` على كل بند؛ وسلسلة عكس دائرية لا تُعلّق التقرير.
 * 9) الفترة: قيد خارج الفترة لا يدخل التقرير ولا الأدلة.
 * 10) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_vat_report_eligibility.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, allowNegativeStock: true, countryCode: 'SA', activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered', taxInclusive: false }, fiscalYears: [] }, version: 2 }))

const here = dirname(fileURLToPath(import.meta.url))
const { useDataStore, useRawDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { vatReport } = await import('../src/core/financialReports.ts')
const { VAT_SOURCE_BOXES, VAT_SOURCE_LABELS, vatBoxOf, classifyVatSides } = await import('../src/core/vatClassification.ts')
const { vatInputEvidence, VAT_EVIDENCE_REASON_LABELS, VAT_EVIDENCE_STATUS_LABELS, SA_RESTRICTED_INPUT_TAX_REVIEW } = await import('../src/core/vatDeductionEvidence.ts')
const { economicRootEntryResolver } = await import('../src/core/journalSource.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()
const P = { from: '2000-01-01', to: '2999-12-31' }

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const bal = (code) => { let v = 0; for (const e of S().journal) for (const l of e.lines) if (l.accountCode === code) v += l.debit - l.credit; return v }
const rep = () => vatReport(S().journal, P)
const ctx = (patch = {}) => ({ suppliers: S().suppliers, purchases: S().purchases, carPurchaseInvoices: S().carPurchaseInvoices, projectCosts: S().projectCosts, custodyTxs: S().custodyTxs, businessCanRecoverInputTax: true, ...patch })
const addItem = (sku, priceMinor = 10000) => { S().addItem({ nameAr: `صنف ${sku}`, sku, barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: priceMinor, stockQty: 100, priceMinor: priceMinor + 500, minQty: 0 }); const it = S().items.find((i) => i.sku === sku); if (!it) throw new Error('لم يُنشأ الصنف'); return it }
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | ')) }

console.log('🧾 التأسيس: منشأة سعودية مسجلة (15٪) · خزينة 1101')
S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'معرض النور للسيارات', phone: '', notes: '', taxNumber: '300000123456789' })
S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد بلا رقم ضريبي', phone: '', notes: '' })

/* ─── 1) جدول التصنيف صريح وحاصر ─── */
console.log('\n1️⃣ جدول التصنيف: كل SourceType له بند وعنوان، والبنود على الجانب الاقتصادي الصحيح')
const ledgerText = readFileSync(join(here, '..', 'src', 'core', 'ledger.ts'), 'utf8')
const unionMatch = ledgerText.match(/export type SourceType =([\s\S]*?)\n\s*\n/)
const unionMembers = [...new Set((unionMatch?.[1] ?? '').match(/'([a-z_]+)'/g)?.map((m) => m.slice(1, -1)) ?? [])]
ok(`اتحاد SourceType قُرئ من ledger.ts (${unionMembers.length} عضواً)`, unionMembers.length >= 70, unionMembers.length)
const missingBox = unionMembers.filter((t) => !(t in VAT_SOURCE_BOXES)), missingLabel = unionMembers.filter((t) => !(t in VAT_SOURCE_LABELS))
ok('كل عضو في الاتحاد له بند وعنوان', missingBox.length === 0 && missingLabel.length === 0, [...missingBox, ...missingLabel].join(', '))
const extraKeys = Object.keys(VAT_SOURCE_BOXES).filter((k) => !unionMembers.includes(k))
ok('لا بند لنوع ليس في الاتحاد (لا تصنيف ميت)', extraKeys.length === 0, extraKeys.join(', '))
ok('البيع مختلط (مخرجات + مدخلات مصروفات داخلية)، ومرتجع المبيعات مخرجات', VAT_SOURCE_BOXES.sale === 'mixed' && VAT_SOURCE_BOXES.sale_return === 'output')
ok('مصادر ضريبة المدخلات في بند المدخلات: شراء، مرتجع شراء، تكلفة مشروع، شراء سيارات، تسوية/إلغاء مصروف شراء', ['purchase', 'purchase_return', 'project_cost', 'car_purchase', 'purchase_expense_reversal', 'purchase_expense_cancel'].every((t) => VAT_SOURCE_BOXES[t] === 'input'))
ok('السندات وإقفال السنة تسوية؛ اليدوي/الافتتاحي/البلا نوع اتجاهي', VAT_SOURCE_BOXES.payment_voucher === 'settlement' && VAT_SOURCE_BOXES.receipt_voucher === 'settlement' && VAT_SOURCE_BOXES.year_closing === 'settlement' && VAT_SOURCE_BOXES.manual === 'directional' && VAT_SOURCE_BOXES.opening === 'directional' && vatBoxOf(undefined) === 'directional')
ok('اتجاهي: دائن مخرجات ومدين مدخلات (لا صافٍ في المخرجات)', JSON.stringify(classifyVatSides('directional', { debit: 100, credit: 300 })) === JSON.stringify({ output: 300, input: 100, settled: 0 }))
ok('مختلط: زوجي = دائن مخرجات/مدين مدخلات، فردي (عاكس) مقلوب', classifyVatSides('mixed', { debit: 100, credit: 300 }, 0).output === 300 && classifyVatSides('mixed', { debit: 100, credit: 300 }, 1).output === -100 && classifyVatSides('mixed', { debit: 100, credit: 300 }, 1).input === -300)

/* ─── 2) شراء السيارات ─── */
console.log('\n2️⃣ ضريبة مدخلات فاتورة شراء السيارات: مدخلات لا «مخرجات سالبة»؛ وغير القابلة للاسترداد مُرسملة')
const CAR1_TAX = 1_500, CAR3_TAX = 450, SALE_TAX = 15_000, EXP_TAX = 1_500, CUST_TAX = 1_500, MANUAL_VAT = 1_000, UNSOURCED_VAT = 700
S().addCarPurchaseInvoice({ supplierId: S().suppliers[0].id, supplierInvoiceNo: 'CINV-1', lines: [{ make: 'تويوتا', model: 'كامري', year: 2022, plateOrVin: 'ر ط ن 1234', odometerKm: 45_000, purpose: 'sale', costMinor: 100_00 }], taxPercent: 15, taxRecoverable: true, paidMinor: 115_00, treasury: '1101' })
let r = rep()
ok('car_purchase يقيّد 2102 مديناً بمبلغ الضريبة', S().journal.filter((e) => e.sourceType === 'car_purchase').reduce((a, e) => a + e.lines.filter((l) => l.accountCode === '2102').reduce((x, l) => x + l.debit - l.credit, 0), 0) === CAR1_TAX)
ok('الإقرار: مخرجات 0 · مدخلات = ضريبة السيارة (كانت تُحتسب «مخرجات سالبة»)', r.outputVatMinor === 0 && r.inputVatMinor === CAR1_TAX && r.netDueMinor === -CAR1_TAX)
const carRow = r.rows.find((x) => x.sourceType === 'car_purchase')
ok('صف التفصيل: بند مدخلات · مدين بالضريبة · دائن 0 · عنوان «شراء/تجهيز سيارة»', carRow?.box === 'input' && carRow.debitMinor === CAR1_TAX && carRow.creditMinor === 0 && carRow.label === VAT_SOURCE_LABELS.car_purchase)
S().addCarPurchaseInvoice({ supplierId: S().suppliers[0].id, supplierInvoiceNo: 'CINV-2', lines: [{ make: 'هيونداي', model: 'إلنترا', year: 2023, plateOrVin: 'ب ح د 5678', odometerKm: 12_000, purpose: 'sale', costMinor: 200_00 }], taxPercent: 15, taxRecoverable: false, paidMinor: 230_00, treasury: '1101' })
r = rep()
ok('ضريبة غير قابلة للاسترداد لا تلمس 2102 (مرسملة): المدخلات كما كانت', r.inputVatMinor === CAR1_TAX && bal('2102') === CAR1_TAX)
S().addCarPurchaseInvoice({ supplierId: null, lines: [{ make: 'نيسان', model: 'باترول', year: 2024, plateOrVin: 'س ع ر 9090', odometerKm: 0, purpose: 'sale', costMinor: 30_00 }], taxPercent: 15, taxRecoverable: true, paidMinor: 34_50, treasury: '1101' })
const CARS_INPUT = CAR1_TAX + CAR3_TAX
r = rep()
ok('فاتورة سيارات نقدية بلا مورد بضريبة قابلة: مدخلات = ضريبتا السيارتين', r.inputVatMinor === CARS_INPUT)
invariants('شراء سيارتين')

/* ─── 3) البيع بمصروف داخلي خاضع + عاكس + مرتجع ─── */
console.log('\n3️⃣ فاتورة بيع بمصروف داخلي عليه ضريبة: المدخلات لا تُنقص المخرجات؛ العاكس مقلوب؛ المرتجع مخرجات فقط')
S().ensureServiceItemForFreeLine({ nameAr: 'خدمة' })
const svc = S().items.find((i) => i.nameAr === 'خدمة')
const sale = S().postSale({ lines: [{ itemId: svc.id, nameAr: 'خدمة', qty: 1, unitPriceMinor: 100_000, unitCostMinor: 0, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 115_000, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false,
  internalExpenses: [{ id: 'n', label: 'نقل', amountMinor: 10_000, accountCode: '5108', settlement: 'paid_now', taxTreatment: 'exclusive', taxPercent: 15, affectsProfit: true, landedCostAllocation: 'none' }], documentDate: '2026-03-01' })
const saleEntry = S().journal.find((e) => e.id === sale.journalEntryId)
ok('القيد يحمل 2102 دائن 15000 (مخرجات) ومدين 1500 (مدخلات مصروف) — سطران', saleEntry.lines.filter((l) => l.accountCode === '2102').length === 2 && saleEntry.lines.filter((l) => l.accountCode === '2102').reduce((a, l) => a + l.credit, 0) === 15_000 && saleEntry.lines.filter((l) => l.accountCode === '2102').reduce((a, l) => a + l.debit, 0) === 1_500)
r = rep()
ok('الإقرار: المخرجات = ضريبة البيع فقط (لا تُنقص بمصروف) · المدخلات = سيارات + ضريبة المصروف', r.outputVatMinor === SALE_TAX && r.inputVatMinor === CARS_INPUT + EXP_TAX)
ok('صف البيع «مختلط»: الأثر في البندين منفصل', r.rows.find((x) => x.sourceType === 'sale')?.box === 'mixed' && r.rows.find((x) => x.sourceType === 'sale').outputMinor === SALE_TAX && r.rows.find((x) => x.sourceType === 'sale').inputMinor === EXP_TAX)
const reversed = { ...saleEntry, id: 9999, entryNumber: 9999, date: '2026-03-02', sourceType: 'reversal', reversesEntryId: saleEntry.id, lines: saleEntry.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) }
const withReversal = [...S().journal, reversed]
const r2 = vatReport(withReversal, P)
ok('القيد العاكس: المخرجات 0 والمدخلات = السيارات فقط (خصّ ضريبة المصروف) — الأثر متناظر مع أصله', r2.outputVatMinor === 0 && r2.inputVatMinor === CARS_INPUT)
ok('لا صف «reversal» مستقل؛ صف البيع يجمع القيدين (entries=2) وأثره صفر', !r2.rows.some((x) => x.sourceType === 'reversal') && r2.rows.find((x) => x.sourceType === 'sale')?.entries === 2 && r2.rows.find((x) => x.sourceType === 'sale')?.outputMinor === 0 && r2.rows.find((x) => x.sourceType === 'sale')?.inputMinor === 0)
S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'اختبار', treasury: '1101' })
r = rep()
ok('مرتجع المبيعات يُنقص المخرجات فقط: المخرجات 0 والمدخلات كما كانت', r.outputVatMinor === 0 && r.inputVatMinor === CARS_INPUT + EXP_TAX && r.rows.find((x) => x.sourceType === 'sale_return')?.outputMinor === -SALE_TAX)
invariants('بيع وعاكس ومرتجع')

/* ─── 4) السندات والعهدة ─── */
console.log('\n4️⃣ السندات على 2102 تسوية؛ ومصروف العهدة بضريبة مدخلات مدخلاتٌ لا تسوية')
S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2102', amountMinor: 5_000, description: 'سداد إقرار' })
r = rep()
ok('سند صرف على 2102: settled 5000 · المخرجات/المدخلات كما كانت', r.settledMinor === 5_000 && r.inputVatMinor === CARS_INPUT + EXP_TAX && r.rows.find((x) => x.sourceType === 'payment_voucher')?.box === 'settlement')
useRawDataStore.setState({ employees: [{ id: 1, nameAr: 'موظف', active: true }], projects: [{ id: 1, code: 'P', nameAr: 'مشروع', status: 'active' }] })
const f = S().openCustodyFile({ employeeId: 1, projectId: 1, reason: 'موقع', notes: '' })
S().fundCustodyFile({ fileId: f.id, amountMinor: 8000, treasury: '1101', description: '' })
S().postCustodyExpense({ fileId: f.id, amountMinor: 11500, description: 'مواد', allowExcess: true, inputVatMinor: CUST_TAX, taxInvoiceRef: 'فاتورة 42', confirmRecoverableVat: true })
r = rep()
const AFTER_CUSTODY = CARS_INPUT + EXP_TAX + CUST_TAX
ok('مصروف عهدة بضريبة: المدخلات += ضريبته والتسويات كما هي', r.inputVatMinor === AFTER_CUSTODY && r.settledMinor === 5_000)
ok('صفه بند «مدخلات» بعنوان العهدة، لا صف سند صرف إضافي', r.rows.some((x) => x.box === 'input' && x.label.includes('عهدة') && x.inputMinor === CUST_TAX) && r.rows.find((x) => x.sourceType === 'payment_voucher' && x.box === 'settlement')?.settledMinor === 5_000)
invariants('سند وعهدة')

/* ─── 5) اليدوي/البلا مصدر ─── */
console.log('\n5️⃣ القيود اليدوية والبلا مصدر اتجاهية بصف مستقل')
S().postManualEntry({ date: '2026-05-01', description: 'قيد يدوي', lines: [{ accountCode: '2102', debit: MANUAL_VAT, credit: 0 }, { accountCode: '5108', debit: 0, credit: MANUAL_VAT }] })
r = rep()
ok('قيد يدوي مدين 2102: صف «manual» اتجاهي · inputMinor = مبلغه · outputMinor 0', r.rows.find((x) => x.sourceType === 'manual')?.box === 'directional' && r.rows.find((x) => x.sourceType === 'manual')?.inputMinor === MANUAL_VAT && r.rows.find((x) => x.sourceType === 'manual')?.outputMinor === 0)
const AFTER_MANUAL = AFTER_CUSTODY + MANUAL_VAT
ok('المدخلات += القيد اليدوي والمخرجات 0', r.inputVatMinor === AFTER_MANUAL && r.outputVatMinor === 0)
const unsourced = { ...S().journal[0], id: 9998, entryNumber: 9998, date: '2026-05-02', sourceType: undefined, lines: [{ accountCode: '2102', debit: UNSOURCED_VAT, credit: 0 }, { accountCode: '5108', debit: 0, credit: UNSOURCED_VAT }] }
const r3 = vatReport([...S().journal, unsourced], P)
ok('قيد بلا sourceType: صف مستقل sourceType=null اتجاهي · inputMinor = مبلغه', r3.rows.find((x) => x.sourceType === null)?.box === 'directional' && r3.rows.find((x) => x.sourceType === null)?.inputMinor === UNSOURCED_VAT && r3.inputVatMinor === AFTER_MANUAL + UNSOURCED_VAT)

/* ─── 6) التفصيل يجمع للبنود ورصيد 2102 ─── */
console.log('\n6️⃣ التفصيل يجمع بالقرش إلى البنود؛ ورصيد 2102 في الدفتر = المتبقي في الإقرار')
r = rep()
ok('Σ rows.output = outputVatMinor', r.rows.reduce((a, x) => a + x.outputMinor, 0) === r.outputVatMinor)
ok('Σ rows.input = inputVatMinor', r.rows.reduce((a, x) => a + x.inputMinor, 0) === r.inputVatMinor)
ok('Σ rows.settled = settledMinor', r.rows.reduce((a, x) => a + x.settledMinor, 0) === r.settledMinor)
ok('netDue = مخرجات − مدخلات · remaining = netDue − settled', r.netDueMinor === r.outputVatMinor - r.inputVatMinor && r.remainingMinor === r.netDueMinor - r.settledMinor)
ok('رصيد 2102 المدين بالدفتر = −remaining (رصيد لصالح المنشأة)', bal('2102') === -r.remainingMinor, `${bal('2102')} vs ${-r.remainingMinor}`)
ok('الصفوف مرتبة: مخرجات ← مختلط ← مدخلات ← تسوية ← اتجاهي', r.rows.every((x, i, arr) => i === 0 || ['output', 'mixed', 'input', 'settlement', 'directional'].indexOf(x.box) >= ['output', 'mixed', 'input', 'settlement', 'directional'].indexOf(arr[i - 1].box)))
ok('كل صف يحمل بنداً معروفاً وعدد قيود ≥ 1', r.rows.every((x) => VAT_SOURCE_BOXES && x.box && x.entries >= 1 && ['output', 'mixed', 'input', 'settlement', 'directional'].includes(x.box)))

/* ─── 7) مراجعة الأدلة من السجلات ─── */
console.log('\n7️⃣ مراجعة أدلة خصم المدخلات: من السجلات فقط — موثّق / يحتاج مراجعة / غير قابل للتحقق')
const item = addItem('VAT-1')
S().postPurchase({ supplierId: S().suppliers[0].id, supplierInvoiceNumber: 'INV-100', date: '2026-02-01', lines: [{ itemId: item.id, qty: 10, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 15_000 }], expenses: [], paidMinor: 115_000, treasury: '1101', notes: '' })
const item2 = addItem('VAT-2')
S().postPurchase({ supplierId: S().suppliers[1].id, date: '2026-02-02', lines: [{ itemId: item2.id, qty: 1, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 1_500 }], expenses: [], paidMinor: 11_500, treasury: '1101', notes: '' })
r = rep()
let ev = vatInputEvidence(S().journal, P, ctx())
ok('المجموع: documented + needsReview + unverifiable + reductions = inputVatMinor بالقرش', ev.documentedMinor + ev.needsReviewMinor + ev.unverifiableMinor + ev.reductionsMinor === r.inputVatMinor && ev.totalInputMinor === r.inputVatMinor, `${JSON.stringify({ d: ev.documentedMinor, n: ev.needsReviewMinor, u: ev.unverifiableMinor, r: ev.reductionsMinor, t: r.inputVatMinor })}`)
const bySrc = (t) => ev.items.filter((i) => i.sourceType === t)
ok('فاتورة شراء برقم ضريبي للمورد + مرجع مستند ⇒ موثّق (15000) بمرجع INV-100', bySrc('purchase').some((i) => i.status === 'documented' && i.inputMinor === 15_000 && i.documentReference === 'INV-100' && i.reasons.length === 0))
ok('فاتورة شراء بلا رقم ضريبي وبلا مرجع ⇒ يحتاج مراجعة بسببين صريحين ومرجع null (لا يُختلق)', bySrc('purchase').some((i) => i.status === 'needs_review' && i.reasons.join() === ['document_reference_missing', 'supplier_tax_number_missing'].join() && i.documentReference === null))
ok('فاتورة سيارات نقدية بلا مورد (ضريبة قابلة) ⇒ needs_review بـ supplier_not_recorded + document_reference_missing', bySrc('car_purchase').some((i) => i.status === 'needs_review' && i.reasons.includes('supplier_not_recorded') && i.reasons.includes('document_reference_missing')))
ok('فاتورة السيارات الموثقة: مرجع CINV-1 ورقم المورد ⇒ موثّق', bySrc('car_purchase').some((i) => i.status === 'documented' && i.documentReference === 'CINV-1'))
ok('مصروف العهدة: المرجع «فاتورة 42» محفوظ + supplier_tax_number_not_captured', bySrc('payment_voucher').some((i) => i.inputMinor === CUST_TAX && i.documentReference === 'فاتورة 42' && i.reasons.join() === 'supplier_tax_number_not_captured'))
ok('ضريبة المصروف الداخلي للبيع ⇒ needs_review (لا مستند ولا مورد)', bySrc('sale').some((i) => i.status === 'needs_review' && i.reasons.includes('document_reference_missing')))
ok('القيد اليدوي ⇒ غير قابل للتحقق (no_source_document) وبقي في المدخلات', bySrc('manual').some((i) => i.status === 'unverifiable' && i.reasons.join() === 'no_source_document' && i.inputMinor === MANUAL_VAT))
ok('قائمة بنود المادة 50 للمراجعة البشرية معروضة (SA) بسبعة بنود على الأقل وبلا تطبيق آلي', SA_RESTRICTED_INPUT_TAX_REVIEW.length >= 7 && SA_RESTRICTED_INPUT_TAX_REVIEW.every((c) => c.code && c.label && c.note))
ok('كل رمز سبب له عنوان، وكل حالة لها عنوان', Object.keys(VAT_EVIDENCE_REASON_LABELS).length >= 7 && Object.keys(VAT_EVIDENCE_STATUS_LABELS).length === 3)
// سجل قديم أُزيل مرجعه / سجل مفقود
const legacy = vatInputEvidence(S().journal, P, ctx({ purchases: S().purchases.map((p) => ({ ...p, supplierInvoiceNumber: undefined })) }))
ok('سجل قديم بلا مرجع ⇒ document_reference_missing ومرجع null (لا قيمة مختلقة)', !legacy.items.some((i) => i.sourceType === 'purchase' && i.status === 'documented') && legacy.items.filter((i) => i.sourceType === 'purchase').every((i) => i.documentReference === null && i.reasons.includes('document_reference_missing')))
const orphan = vatInputEvidence(S().journal, P, ctx({ carPurchaseInvoices: [] }))
ok('السجل المصدر مفقود ⇒ record_not_found (غير قابل للتحقق) دون استعارة مرجع', orphan.items.filter((i) => i.sourceType === 'car_purchase').every((i) => i.status === 'unverifiable' && i.reasons.join() === 'record_not_found'))
// تخفيضات
const purchase = S().purchases[0]
const pEntry = S().journal.find((e) => e.id === purchase.journalEntryId)
const pRev = { ...pEntry, id: 9997, entryNumber: 9997, date: '2026-02-05', sourceType: 'reversal', reversesEntryId: pEntry.id, lines: pEntry.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) }
const evRev = vatInputEvidence([...S().journal, pRev], P, ctx())
ok('عاكس فاتورة الشراء: تخفيض −15000 بلا دليل، والأصل يبقى موثقاً', evRev.reductionsMinor === -15_000 && evRev.items.filter((i) => i.sourceType === 'purchase' && i.status === 'documented').length === 1 && evRev.totalInputMinor === vatReport([...S().journal, pRev], P).inputVatMinor)

/* ─── 8) الحارس: منشأة غير مؤهلة · سلسلة دائرية ─── */
console.log('\n8️⃣ الحارس: إعدادات غير مؤهلة تُعلَّم على كل بند؛ وسلسلة عكس دائرية لا تُعلّق التقرير')
const evNot = vatInputEvidence(S().journal, P, ctx({ businessCanRecoverInputTax: false }))
ok('business_not_eligible على كل بند مدخلات ⇒ كلها needs_review', evNot.items.length > 0 && evNot.items.every((i) => i.reasons.includes('business_not_eligible') && i.status !== 'documented'))
ok('التخفيضات لا تحتاج سبباً (لا بند لها)', !('items' in evNot) || evNot.reductionsMinor === ev.reductionsMinor)
const loopA = { ...pEntry, id: 9001, entryNumber: 9001, sourceType: 'reversal', reversesEntryId: 9002 }, loopB = { ...pEntry, id: 9002, entryNumber: 9002, sourceType: 'reversal', reversesEntryId: 9001 }
const rLoop = vatReport([...S().journal, loopA, loopB], P)
const rootOf = economicRootEntryResolver([...S().journal, loopA, loopB])
ok('سلسلة عكس دائرية: التقرير يُنهي بلا تعليق، والأصل undefined', typeof rLoop.netDueMinor === 'number' && rootOf(loopA) === undefined)
ok('حل الأصل لقيد عادي يعيد نفسه، ولعاكس يعيد أصله', rootOf(pEntry) === pEntry && rootOf(pRev) === pEntry)

/* ─── 9) الفترة ─── */
console.log('\n9️⃣ الفترة: قيد خارجها لا يدخل التقرير ولا الأدلة')
const rY25 = vatReport(S().journal, { from: '2025-01-01', to: '2025-12-31' }), evY25 = vatInputEvidence(S().journal, { from: '2025-01-01', to: '2025-12-31' }, ctx())
ok('فترة 2025 فارغة في التقرير والأدلة (كل القيود 2026)', rY25.inputVatMinor === 0 && rY25.outputVatMinor === 0 && evY25.items.length === 0 && evY25.totalInputMinor === 0)
const rMar = vatReport(S().journal, { from: '2026-03-01', to: '2026-03-31' }), evMar = vatInputEvidence(S().journal, { from: '2026-03-01', to: '2026-03-31' }, ctx())
ok('فترة مارس: المدخلات 1500 (مصروف البيع الداخلي فقط) والأدلة تجمع إليها', rMar.inputVatMinor === 1_500 && evMar.totalInputMinor === 1_500 && evMar.items.length === 1)
invariants('بعد كل السيناريوهات')

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
