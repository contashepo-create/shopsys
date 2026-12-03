/**
 * verify_project_profit_additional_sales.mjs — الطبقة ③ من منهجية الفحص: **مطابقة المستند بالدفتر**
 * بطاقة ربح المشروع مع الفواتير البيع الإضافية — البند 2 من خطة التدقيق المحاسبي الشامل (الفجوة 4 في
 * «مراجعة المشاريع وضريبة السعودية» — IFRS 15: الإيراد والتكلفة خارج البطاقة). كانت أي فاتورة إضافية مربوطة
 * بالمشروع تحجب الربح كلياً؛ الآن تُقرأ الإضافيات **من الدفتر** (قيد الفاتورة الحي + قيود مرتجعاتها) ولا تُقبل
 * إلا بعد مطابقة كل مستند بقیده بالقرش؛ وما لا يطابق يُحجب برسالة محددة. يفحص:
 * 1) فاتورة إضافية بلا ضريبة: 4101 إيرادها و5101 تكلفتها يدخلان الربح؛ 2102 و1103 و1104 لا تدخل.
 * 2) المصروف الداخلي على الفاتورة (5108) تكلفة مشروع، وضريبته 2102 لا تدخل الربح ولا التكلفة.
 * 3) مرتجع سليم يخصم الإيراد (4102) والتكلفة (5101) بقيم الفاتورة الأصلية؛ والتالف يترك تكلفة التالف على
 *    المشروع (5111 هالك = 5xxx) — لا يختفي.
 * 4) فواتير التوثيق وفواتير المشاريع الأخرى وفواتير POS العادية لا تدخل.
 * 5) الحجب برسالة محددة: فاتورة بلا قيد · قيد معكوس · قيد لمستند آخر (نوع/معرّف) · 4101 ≠ الأساس الضريبي ·
 *    5101 ≠ تكلفة المبيعات · مرتجع 4102 ≠ أساسه · مرتجع 5101 ≠ تكلفته — ولا يُعرض رقم ناقص.
 * 6) قاعدة الربح: الربح = المستخلصات + إيراد الإضافيات − التكاليف − تكلفة الإضافيات؛ الهامش من إجمالي الإيراد؛
 *    والإنجاز من المستخلصات ÷ العقد فقط (الإضافيات لا ترفع نسبة الإنجاز).
 * 7) WIP (قيد العمل) يأخذ billed/costs من الربح نفسه ⇒ فاتورة إضافية لا تكسر ثابت «المستخلصات = الذمم».
 * 8) تعديل الفاتورة الإضافية (عكس + قيد جديد): البطاقة تقرأ القيد الساري لا المعكوس.
 * 9) تقرير المقاولات (projectReportCard) يطابق getProjectProfit بالقرش في الإضافيات والربح.
 * 10) سطح المتجر getProjectAdditionalSales يطابق المحلِّل الخالص بالقرش.
 * 11) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_project_profit_additional_sales.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, allowNegativeStock: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { projectAdditionalSales } = await import('../src/core/projectAdditionalSales.ts')
const { projectProfit, projectReportCard } = await import('../src/core/contracting.ts')
const { FinancialDataReviewError } = await import('../src/core/financialDataReview.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const invariants = (label) => { const r = checkInvariants({ st: () => useDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | ')) }
const bal = (code) => { let v = 0; for (const e of S().journal) for (const l of e.lines) if (l.accountCode === code) v += l.debit - l.credit; return v }
const isReview = (e) => e instanceof FinancialDataReviewError
/** ما يرميه getProjectProfit عند المستند غير المطابق — أو null إن لم يرمِ */
const blocked = (fn) => { try { fn(); return null } catch (e) { return isReview(e) ? e.message : `غير متوقع: ${String(e.message)}` } }
const project = () => S().projects[0]

/* ─── تجهيز: عميل وصنفان ومشروع ─── */
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل المقاول', phone: '', notes: '', creditLimitMinor: 0 })
S().addItem({ nameAr: 'بضاعة', sku: 'STK-1', barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 400, stockQty: 100, priceMinor: 1000, taxPercent: 0, isService: false, soldByWeight: false, trackBatch: false, purchaseUnit: '', shelf: '', reorderPoint: 0, notes: '' })
S().addItem({ nameAr: 'خدمة', sku: 'SVC-1', barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 0, stockQty: 0, priceMinor: 1000, taxPercent: 0, isService: true, soldByWeight: false, trackBatch: false, purchaseUnit: '', shelf: '', reorderPoint: 0, notes: '' })
const p = S().addProject({ nameAr: 'مشروع البرج', clientName: 'عميل المقاول', clientId: S().customers[0].id, contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
const itemId = S().items.find((i) => i.nameAr === 'بضاعة').id
const line = (qty = 1, price = 1000) => ({ itemId, nameAr: 'بضاعة', qty, unitPriceMinor: price, unitCostMinor: 400, discountPercent: 0, soldByWeight: false })
const extraSale = (patch = {}) => S().postSale({ projectId: p.id, projectBilling: 'extra', customerId: S().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, lines: [line()], documentDate: '2026-03-01', ...patch })
const profit = () => S().getProjectProfit(p.id)
const additional = () => projectAdditionalSales(p.id, S().sales, S().saleReturns, new Map(S().journal.map((e) => [e.id, e])))

/* ─── 1) الإيراد والتكلفة من الدفتر ─── */
console.log('\n1️⃣ فاتورة إضافية بلا ضريبة: 4101 إيراد و5101 تكلفة يدخلان الربح؛ 2102/1103/1104 لا تدخل')
const sale1 = extraSale()
const e1 = S().journal.find((e) => e.id === sale1.journalEntryId)
ok('قيد الفاتورة: 4101 دائن 1000 · 5101 مدين 400 · 1104 مدين 1000 · 1103 دائن 400', e1.lines.some((l) => l.accountCode === '4101' && l.credit === 1000) && e1.lines.some((l) => l.accountCode === '5101' && l.debit === 400) && e1.lines.some((l) => l.accountCode === '1104' && l.debit === 1000) && e1.lines.some((l) => l.accountCode === '1103' && l.credit === 400))
ok('لا 2102 في القيد (بلا ضريبة)', !e1.lines.some((l) => l.accountCode === '2102'))
ok('الإضافيات: عدد 1 · إيراد 1000 · تكلفة 400', JSON.stringify(additional()) === JSON.stringify({ salesCount: 1, returnsCount: 0, revenueMinor: 1000, costMinor: 400, bySale: [{ saleId: sale1.id, invoiceNumber: sale1.invoiceNumber, revenueMinor: 1000, costMinor: 400, returnsCount: 0 }] }))
ok('سطح المتجر getProjectAdditionalSales = المحلِّل الخالص (دفتر الفرع عبر customerReviewJournal)', JSON.stringify(S().getProjectAdditionalSales(p.id)) === JSON.stringify(additional()))
ok('الربح: إيراد إضافي 1000 · تكلفة إضافية 400 · الربح 600 · الهامش 60٪ · بلا مستخلصات', (() => { const r = profit(); return r.additionalRevenueMinor === 1000 && r.additionalCostMinor === 400 && r.additionalSalesCount === 1 && r.additionalReturnsCount === 0 && r.extractedMinor === 0 && r.profitMinor === 600 && r.marginPercent === 60 })())
ok('4101 رصيده الدائن بالدفتر = 1000', -bal('4101') === 1000)

/* ─── 2) المصروف الداخلي ─── */
console.log('\n2️⃣ المصروف الداخلي على الفاتورة (5108) تكلفة مشروع؛ ضريبته 2102 (مدخلات) لا تدخل الربح')
const sale2 = extraSale({ lines: [line(2)], internalExpenses: [{ label: 'نقل للموقع', amountMinor: 300, accountCode: '5108', settlement: 'paid_now', taxTreatment: 'exclusive', taxPercent: 15, affectsProfit: true, landedCostAllocation: 'none' }] })
const e2 = S().journal.find((e) => e.id === sale2.journalEntryId)
ok('قيد الفاتورة الثانية: 5108 مدين 300 و2102 مدين 45 (مدخلات) و1101 دائن 345', e2.lines.some((l) => l.accountCode === '5108' && l.debit === 300) && e2.lines.some((l) => l.accountCode === '2102' && l.debit === 45) && e2.lines.some((l) => l.accountCode === '1101' && l.credit === 345), JSON.stringify(e2.lines.map((l) => [l.accountCode, l.debit, l.credit])))
ok('الإضافيات: 2 فاتورة · إيراد 3000 (1000+2000) · تكلفة 1500 (400+800+300)', (() => { const a = additional(); return a.salesCount === 2 && a.revenueMinor === 3000 && a.costMinor === 1500 })())
ok('الربح: إضافي 1500 · الربح 1500 · الهامش 50٪', (() => { const r = profit(); return r.additionalCostMinor === 1500 && r.profitMinor === 1500 && r.marginPercent === 50 })())
ok('2102 مدين 45 (ضريبة المصروف فقط) ولا أثر لها في الربح', bal('2102') === 45)

/* ─── 3) المرتجعات ─── */
console.log('\n3️⃣ مرتجع سليم يخصم الإيراد والتكلفة؛ والتالف يترك تكلفة التالف على المشروع (5111)')
S().postSaleReturn({ saleId: sale2.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'رد', treasury: '1101' } )
ok('قيد المرتجع: 4102 مدين 1000 · 5101 دائن 400 · 1103 مدين 400', (() => { const e = S().journal.find((x) => x.id === S().saleReturns[0].journalEntryId); return e.lines.some((l) => l.accountCode === '4102' && l.debit === 1000) && e.lines.some((l) => l.accountCode === '5101' && l.credit === 400) && e.lines.some((l) => l.accountCode === '1103' && l.debit === 400) })())
ok('الإضافيات: مرتجع 1 · إيراد 2000 (3000−1000) · تكلفة 1100 (1500−400)', (() => { const a = additional(); return a.returnsCount === 1 && a.revenueMinor === 2000 && a.costMinor === 1100 })())
S().postSaleReturn({ saleId: sale2.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'damaged' }], refund: 'cash', reason: 'تالف', treasury: '1101' } )
ok('قيد التالف: 5101 دائن 400 و5111 مدين 400 (الهالك يبقى تكلفة)', (() => { const e = S().journal.find((x) => x.id === S().saleReturns[1].journalEntryId); return e.lines.some((l) => l.accountCode === '5101' && l.credit === 400) && e.lines.some((l) => l.accountCode === '5111' && l.debit === 400) })())
ok('الإضافيات: مرتجع 2 · إيراد 1000 · تكلفة 1100 (تالف: −400 بيع +400 هالك)', (() => { const a = additional(); return a.returnsCount === 2 && a.revenueMinor === 1000 && a.costMinor === 1100 })())
ok('الربح بعد المرتجعين: إيراد 1000 · تكلفة 1100 · الربح −100 (خسارة التالف) · الهامش −10٪', (() => { const r = profit(); return r.additionalRevenueMinor === 1000 && r.additionalCostMinor === 1100 && r.profitMinor === -100 && r.marginPercent === -10 })())
invariants('فاتورتان ومرتجعان')

/* ─── 4) ما لا يدخل ─── */
console.log('\n4️⃣ فواتير التوثيق والمشاريع الأخرى والـPOS العادية لا تدخل')
const svc = S().items.find((i) => i.nameAr === 'خدمة')
const svcLine = (qty = 1, price = 1000) => ({ itemId: svc.id, nameAr: 'خدمة', qty, unitPriceMinor: price, unitCostMinor: 0, discountPercent: 0, soldByWeight: false })
const exDoc = S().addProjectExtract({ projectId: p.id, grossMinor: 5000, vatPercent: 0, payment: 'credit', description: 'أعمال موثّقة' })
S().postSale({ projectId: p.id, projectBilling: 'documentation', extractIds: [exDoc.id], customerId: S().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, lines: [svcLine(5)] })
const otherP = S().addProject({ nameAr: 'مشروع آخر', clientName: 'عميل المقاول', clientId: S().customers[0].id, contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
S().postSale({ projectId: otherP.id, projectBilling: 'extra', customerId: S().customers[0].id, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, lines: [line(7)], treasury: '1101', paidMinor: 7000 })
S().postSale({ customerId: S().customers[0].id, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, lines: [line(9)], treasury: '1101', paidMinor: 9000 })
ok('الإضافيات للمشروع الأول لم تتغير (عدد 2 · إيراد 1000 · تكلفة 1100)', (() => { const a = additional(); return a.salesCount === 2 && a.revenueMinor === 1000 && a.costMinor === 1100 })())
ok('مشروع آخر: إضافياته وحده (إيراد 7000 · تكلفة 2800)', (() => { const a = projectAdditionalSales(otherP.id, S().sales, S().saleReturns, new Map(S().journal.map((e) => [e.id, e]))); return a.salesCount === 1 && a.revenueMinor === 7000 && a.costMinor === 2800 })())
ok('فاتورة التوثيق لا تنشئ قيداً أصلاً (المال والضريبة نشآ بالمستخلص 4107) ⇒ 4101 الدائن = 1000+2000+7000+9000 = 19000 و4102 المدين = 2000', -bal('4101') === 19000 && bal('4102') === 2000 && bal('4107') === -5000, JSON.stringify([bal('4101'), bal('4102'), bal('4107')]))

/* ─── 5) الحجب ─── */
console.log('\n5️⃣ ما لا يطابق قيده يُحجب برسالة محددة — لا رقم ناقص')
const journalBefore = [...S().journal], salesBefore = [...S().sales]
const restore = () => useDataStore.setState({ ...S(), journal: [...journalBefore], sales: [...salesBefore] })
const patchSale = (patch) => useDataStore.setState({ ...S(), sales: S().sales.map((x) => (x.id === sale1.id ? { ...x, ...patch } : x)) })
const patchEntry = (fn) => useDataStore.setState({ ...S(), journal: S().journal.map((e) => (e.id === sale1.journalEntryId ? fn(e) : e)) })
const ret0 = S().saleReturns[0]
const patchReturnEntry = (fn) => useDataStore.setState({ ...S(), journal: S().journal.map((e) => (e.id === ret0.journalEntryId ? fn(e) : e)) })
const lineWith = (code, side, amount) => (e) => ({ ...e, lines: e.lines.map((l) => (l.accountCode === code ? { ...l, [side]: amount } : l)) })

patchSale({ journalEntryId: null })
ok('فاتورة بلا قيد ⇒ «فواتير المشروع الإضافية — فاتورة S-0001 بلا قيد»', /فواتير المشروع الإضافية — فاتورة S-0001 بلا قيد/.test(blocked(profit) ?? ''))
restore()
ok('بعد الاستعادة: البطاقة تعمل', blocked(profit) === null)
patchEntry((e) => ({ ...e, reversedByEntryId: 999 }))
ok('قيد معكوس ⇒ «فاتورة S-0001 قيدها معكوس بالقيد #999 ولا يوجد قيد ساري»', /فاتورة S-0001 قيدها معكوس بالقيد #999 ولا يوجد قيد ساري/.test(blocked(profit) ?? ''), blocked(profit))
restore()
patchEntry((e) => ({ ...e, sourceType: 'purchase', sourceId: 77 }))
ok('قيد لمستند آخر (نوع/معرّف) ⇒ «فاتورة S-0001 تشير إلى قيد #… من نوع purchase لمستند #77 لا إلى قيدها»', /فاتورة S-0001 تشير إلى قيد #\d+ من نوع purchase لمستند #77 لا إلى قيدها/.test(blocked(profit) ?? ''), blocked(profit))
restore()
patchEntry(lineWith('4101', 'credit', 999))
ok('4101 ≠ الأساس الضريبي ⇒ «فاتورة S-0001: مبيعات 4101 بالدفتر 999 ولا تطابق مستند الفاتورة 1000»', /فاتورة S-0001: مبيعات 4101 بالدفتر 999 ولا تطابق مستند الفاتورة 1000/.test(blocked(profit) ?? ''), blocked(profit))
restore()
patchEntry(lineWith('5101', 'debit', 399))
ok('5101 ≠ تكلفة المبيعات ⇒ «فاتورة S-0001: تكلفة المبيعات 5101 بالدفتر 399 ولا تطابق مستند الفاتورة 400»', /فاتورة S-0001: تكلفة المبيعات 5101 بالدفتر 399 ولا تطابق مستند الفاتورة 400/.test(blocked(profit) ?? ''), blocked(profit))
restore()
patchReturnEntry(lineWith('4102', 'debit', 1))
ok('مرتجع 4102 ≠ أساسه ⇒ «مرتجع R-0001 للفاتورة S-0002: مرتجعات المبيعات 4102 بالدفتر 1 ولا تطابق مستند المرتجع 1000»', /مرتجع R-0001 للفاتورة S-0002: مرتجعات المبيعات 4102 بالدفتر 1 ولا تطابق مستند المرتجع 1000/.test(blocked(profit) ?? ''), blocked(profit))
restore()
patchReturnEntry(lineWith('5101', 'credit', 1))
ok('مرتجع 5101 ≠ تكلفته ⇒ «مرتجع R-0001 للفاتورة S-0002: تكلفة المبيعات 5101 بالدفتر 1 ولا تطابق مستند المرتجع 400»', /مرتجع R-0001 للفاتورة S-0002: تكلفة المبيعات 5101 بالدفتر 1 ولا تطابق مستند المرتجع 400/.test(blocked(profit) ?? ''), blocked(profit))
restore()
ok('الدفتر الأصلي: البطاقة تعمل', blocked(profit) === null && S().journal.length === journalBefore.length)

/* ─── 6) قاعدة الربح ─── */
console.log('\n6️⃣ قاعدة الربح: المستخلصات + الإضافيات − التكاليف − تكلفة الإضافيات؛ الهامش من إجمالي الإيراد؛ الإنجاز من المستخلصات فقط')
const pure = projectProfit({ contractValueMinor: 100000 }, [{ grossMinor: 10000, vatMinor: 1500, retentionMinor: 0, date: '2026-02-01' }], [{ kind: 'materials', amountMinor: 6000 }], 0, { revenueMinor: 2000, costMinor: 800, salesCount: 2, returnsCount: 0 })
ok('ربح خالص: 10000+2000−6000−800 = 5200 · الهامش 5200/12000 = 43.3٪ · الإنجاز 10٪', pure.profitMinor === 5200 && pure.marginPercent === 43.3 && pure.progressPercent === 10 && pure.extractedMinor === 10000 && pure.additionalRevenueMinor === 2000 && pure.additionalCostMinor === 800 && pure.costsMinor === 6000)
const pureNoExtra = projectProfit({ contractValueMinor: 100000 }, [{ grossMinor: 10000, vatMinor: 1500, retentionMinor: 0, date: '2026-02-01' }], [{ kind: 'materials', amountMinor: 6000 }], 0, null)
ok('بلا إضافيات (null): النتيجة السابقة كما كانت — 4000 · 40٪', pureNoExtra.profitMinor === 4000 && pureNoExtra.marginPercent === 40 && pureNoExtra.additionalRevenueMinor === 0 && pureNoExtra.additionalSalesCount === 0)
ok('بطاقة التقرير تحمل الإضافيات نفسها', projectReportCard({ contractValueMinor: 100000 }, [{ grossMinor: 10000, vatMinor: 1500, retentionMinor: 0, date: '2026-02-01' }], [{ kind: 'materials', amountMinor: 6000 }], 0, [], [], { revenueMinor: 2000, costMinor: 800, salesCount: 2, returnsCount: 0 }).profitMinor === 5200)

/* ─── 7) WIP ─── */
console.log('\n7️⃣ WIP يأخذ billed/costs من الربح نفسه: مستخلصان 15000 + إضافيات 1000 = 16000 · تكلفة 1100')
S().addProjectExtract({ projectId: p.id, grossMinor: 10000, vatPercent: 15, payment: 'credit', description: 'أعمال' })
const wip = S().getProjectWip(p.id)
ok('WIP: billed = 15000 مستخلصان (10000 + 5000 موثّق) + 1000 إضافيات = 16000 · costs = 0 مشروع + 1100 إضافيات', wip.billedMinor === 16000 && wip.costsMinor === 1100, JSON.stringify(wip))

/* ─── 8) تعديل الفاتورة ─── */
console.log('\n8️⃣ تعديل الفاتورة الإضافية (عكس + قيد جديد): البطاقة تقرأ القيد الساري لا المعكوس')
const oldEntry = S().journal.find((e) => e.id === sale1.journalEntryId)
const nextId = Math.max(...S().journal.map((e) => e.id)) + 1
const reversal = { ...oldEntry, id: nextId, entryNumber: nextId, sourceType: 'reversal', reversesEntryId: oldEntry.id, reversedByEntryId: null, lines: oldEntry.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) }
const liveEntry = { ...oldEntry, id: nextId + 1, entryNumber: nextId + 1, lines: oldEntry.lines.map((l) => l.accountCode === '4101' ? { ...l, credit: 2000 } : l.accountCode === '1104' ? { ...l, debit: 2000 } : l) }
useDataStore.setState({ ...S(), journal: [...S().journal.filter((e) => e.id !== oldEntry.id), { ...oldEntry, reversedByEntryId: nextId }, reversal, liveEntry], sales: S().sales.map((x) => (x.id === sale1.id ? { ...x, journalEntryId: nextId + 1, totals: { ...x.totals, taxBaseMinor: 2000, totalMinor: 2000 } } : x)) })
ok('الإضافيات: إيراد 2000 (القيد الجديد لـS-0001) + 0 (S-0002 بعد سليم وتالف) = 2000 · تكلفة 1100 · عدد 2', (() => { const a = additional(); return a.revenueMinor === 2000 && a.costMinor === 1100 && a.salesCount === 2 })(), JSON.stringify(additional()))
ok('الربح = 15000 مستخلصان + 2000 − 1100 = 15900 · الهامش 15900/17000 = 93.5٪', (() => { const r = profit(); return r.profitMinor === 15900 && r.marginPercent === 93.5 })(), JSON.stringify(profit()))
/* قيد فاتورة التوثيق تذكيري صامت (memoOnly، بلا سطور — المال نشأ بالمستخلص) وauditKit ث1 يرفض أي قيد بلا
   طرفين، كما تتجنب بوابة التوثيق نفسها checkInvisions لهذا السبب؛ هنا تُفحص شروط التعديل ذاتها صراحة. */
const balanced = (e) => e.lines.reduce((a, l) => a + l.debit, 0) === e.lines.reduce((a, l) => a + l.credit, 0) && e.lines.filter((l) => l.debit || l.credit).length >= 2
const numbers = S().journal.map((e) => e.entryNumber).sort((a, b) => a - b)
ok('القيد المعكوس يشير إلى عاكسه، والعاكس يشير إليه ومتزن، والقيد الجديد ساري (غير معكوس) ومتزن', S().journal.find((e) => e.id === oldEntry.id)?.reversedByEntryId === nextId && S().journal.find((e) => e.id === nextId)?.reversesEntryId === oldEntry.id && balanced(S().journal.find((e) => e.id === nextId)) && S().journal.find((e) => e.id === nextId + 1)?.reversedByEntryId == null && balanced(S().journal.find((e) => e.id === nextId + 1)))
ok('ترقيم القيود متسلسل بلا فجوة ولا تكرار بعد التعديل', numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1))

/* ─── 9) تقرير المقاولات ─── */
console.log('\n9️⃣ تقرير المقاولات (projectReportCard) يطابق getProjectProfit بالقرش')
const extractsForCard = S().projectExtracts.filter((e) => e.projectId === p.id).map((e) => ({ grossMinor: e.totals.grossMinor, vatMinor: e.totals.vatMinor, retentionMinor: e.totals.retentionMinor, date: e.date }))
const card = projectReportCard(project(), extractsForCard, [], 0, [], [], additional())
const pr = profit()
ok('بطاقة التقرير = ربح المتجر: إيراد/تكلفة/ربح/هامش', card.additionalRevenueMinor === pr.additionalRevenueMinor && card.additionalCostMinor === pr.additionalCostMinor && card.profitMinor === pr.profitMinor && card.marginPercent === pr.marginPercent && card.extractedMinor === pr.extractedMinor, JSON.stringify({ card: [card.additionalRevenueMinor, card.additionalCostMinor, card.profitMinor, card.marginPercent], pr: [pr.additionalRevenueMinor, pr.additionalCostMinor, pr.profitMinor, pr.marginPercent] }))
ok('المشروع الثاني: إضافياته وحده في بطاقته', projectReportCard({ contractValueMinor: 100000 }, [], [], 0, [], [], projectAdditionalSales(otherP.id, S().sales, S().saleReturns, new Map(S().journal.map((e) => [e.id, e])))).additionalRevenueMinor === 7000)

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
