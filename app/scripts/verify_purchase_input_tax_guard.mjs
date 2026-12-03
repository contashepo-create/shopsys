/**
 * verify_purchase_input_tax_guard.mjs — الطبقة ④ من منهجية الفحص: **تحصين المدخلات**
 * حارس أهلية خصم ضريبة المدخلات عند الترحيل موحّد — البند 6 من خطة التدقيق المحاسبي الشامل (الفجوة 7 في
 * «مراجعة المشاريع وضريبة السعودية»): `postPurchase` وتعديلها و`addCarPurchaseInvoice` كانتا تقيّدان ضريبة
 * المدخلات على 2102 لمنشأة غير مؤهلة (معفاة) بلا فحص، بعكس مصروف العهدة وتكلفة المشروع. يفحص:
 * 1) الدالة الخالصة `inputTaxEligibility.ts`: الأهلية من الصفة الضريبية فقط، والحارس لا أثر له عند صفر/مؤهلة.
 * 2) منشأة مؤهلة: فاتورة شراء بضريبة 15٪ تقيّد 2102 كما كان (لا تراجع).
 * 3) منشأة معفاة + ضريبة بنود: تُرفض برسالة تسمّي الفاتورة — **بلا أثر جزئي** (لا قيد ولا فاتورة ولا مخزون)،
 *    وبند المدخلات في الإقرار لا يتغير.
 * 4) منشأة معفاة بلا ضريبة (ضمن التكلفة): تُقبل ولا 2102.
 * 5) منشأة معفاة + ضريبة مصروف محمّل (والعلم القديم غائب): تُرفض؛ ومع `purchaseExpenseTaxRecoverable=false` تُقبل.
 * 6) تعديل فاتورة قديمة بعد صيرورة المنشأة معفاة: إعادة بناء 2102 تُرفض؛ والمحرر (ضريبة 0) يمر.
 * 7) مرتجع فاتورة قديمة (2102 في قيدها) للمعفاة: يُقبل ويعكس 2102 — لا يُحجب (لا تعديل تاريخي).
 * 8) فاتورة سيارات للمعفاة: «قابلة للاسترداد» تُرفض برسالة تسمّي CPI بلا أثر؛ و`taxRecoverable=false` تُقبل
 *    والضريبة كلها مرسملة في تكلفة السيارة ولا 2102؛ والمسجلة تقيّد 2102 كما كان.
 * 9) حارسا العهدة وتكلفة المشروع: رسالتهما الموحّدة ما زالت تُرمى للمعفاة.
 * 10) منشأة بلا صفة محددة ونسبة 0 (قديمة): ضريبة مدخلات تُقبل كما كانت (الحارس لا يخمّن الصفة).
 * 11) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_purchase_input_tax_guard.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, allowNegativeStock: true, countryCode: 'SA', activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { vatReport } = await import('../src/core/financialReports.ts')
const { assertInputTaxRecoverable, inputTaxRecoverable, INPUT_TAX_NOT_ELIGIBLE_MESSAGE } = await import('../src/core/inputTaxEligibility.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()
const app = useAppStore.getState()
const baseSetup = { ...app.setup, completed: true, countryCode: 'SA', allowNegativeTreasury: true, allowNegativeStock: true, activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered' }
const asStatus = (taxRegistrationStatus, vatPercent = 15) => { const setup = { ...baseSetup, taxRegistrationStatus, vatPercent }; useAppStore.setState({ setup, companySetup: setup }) }

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const invariants = (label) => { const r = checkInvariants({ st: () => useDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | ')) }
const thrown = (fn) => { try { fn(); return null } catch (e) { return String(e.message) } }
const snapshot = () => JSON.stringify({ journal: S().journal, purchases: S().purchases, items: S().items, cars: S().cars, carPurchaseInvoices: S().carPurchaseInvoices, suppliers: S().suppliers, purchaseReturns: S().purchaseReturns })
const sides = (id) => S().journal.find((e) => e.id === id).lines.map((l) => [l.accountCode, l.debit, l.credit]).filter((l) => l[1] || l[2])
const P = { from: '2000-01-01', to: '2999-12-31' }

/* ─── تجهيز ─── */
seed()
function seed() {
  S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد', phone: '', notes: '' })
  S().addItem({ nameAr: 'صنف', sku: 'P1', barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 10000, stockQty: 0, priceMinor: 12000, taxPercent: 15, isService: false, soldByWeight: false, trackBatch: false, purchaseUnit: '', shelf: '', reorderPoint: 0, notes: '' })
}
const supplierId = () => S().suppliers[0].id
const itemId = () => S().items[0].id
const purchase = (patch = {}) => S().postPurchase({ supplierId: supplierId(), supplierInvoiceNumber: 'INV-100', date: '2026-02-01', lines: [{ itemId: itemId(), qty: 10, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 15_000 }], expenses: [], paidMinor: 115_000, treasury: '1101', notes: '', ...patch })

/* ─── 1) الدالة الخالصة ─── */
console.log('\n1️⃣ الدالة الخالصة: الأهلية من الصفة الضريبية؛ الحارس لا أثر له عند صفر أو منشأة مؤهلة')
ok('معفاة ⇒ غير قابلة؛ مسجلة/صفرية/بلا صفة مع نسبة 0 ⇒ قابلة', inputTaxRecoverable({ taxRegistrationStatus: 'exempt', vatPercent: 15 }) === false && inputTaxRecoverable({ taxRegistrationStatus: 'registered', vatPercent: 15 }) === true && inputTaxRecoverable({ taxRegistrationStatus: 'zero_rated', vatPercent: 0 }) === true && inputTaxRecoverable({ vatPercent: 0 }) === true)
ok('نسبة غير صالحة (150) تُرفض ولا تُخمَّن', /بين 0 و100/.test(thrown(() => inputTaxRecoverable({ taxRegistrationStatus: 'registered', vatPercent: 150 })) ?? ''))
ok('الحارس: صفر لا أثر · مؤهلة لا أثر · معفاة+ضريبة ⇒ الرسالة الكاملة تسمّي المستند', thrown(() => assertInputTaxRecoverable({ taxRegistrationStatus: 'exempt', vatPercent: 15 }, 0, 'x')) === null && thrown(() => assertInputTaxRecoverable({ taxRegistrationStatus: 'registered', vatPercent: 15 }, 15_000, 'x')) === null && thrown(() => assertInputTaxRecoverable({ taxRegistrationStatus: 'exempt', vatPercent: 15 }, 15_000, 'فاتورة الشراء INV-100')) === `${INPUT_TAX_NOT_ELIGIBLE_MESSAGE} — فاتورة الشراء INV-100: احتسب الضريبة ضمن التكلفة (نسبة 0) أو صحّح الصفة الضريبية للمنشأة في الإعدادات قبل الترحيل`)

/* ─── 2) مؤهلة ─── */
console.log('\n2️⃣ منشأة مسجلة: 2102 مدين بالضريبة كما كان')
const invReg = purchase()
ok('1103 100000 · 2102 15000 · 1101 115000', JSON.stringify(sides(invReg.journalEntryId)) === JSON.stringify([['1103', 100_000, 0], ['2102', 15_000, 0], ['1101', 0, 115_000]]))
ok('الإقرار: مدخلات 15000', vatReport(S().journal, P).inputVatMinor === 15_000)
invariants('فاتورة مسجلة')

/* ─── 3) معفاة + ضريبة بنود ─── */
console.log('\n3️⃣ منشأة معفاة + ضريبة بنود: رفض بلا أثر جزئي وبند المدخلات لا يتغير')
asStatus('exempt')
const before3 = snapshot(), stock3 = S().items[0].stockQty
const msg3 = thrown(() => purchase({ supplierInvoiceNumber: 'INV-200' }))
ok('الرسالة تسمّي الفاتورة: «… — فاتورة الشراء INV-200: احتسب الضريبة…»', (msg3 ?? '').startsWith(`${INPUT_TAX_NOT_ELIGIBLE_MESSAGE} — فاتورة الشراء INV-200`), msg3)
ok('بلا أثر جزئي: الدفتر والمشتريات والمخزون كما كانت', snapshot() === before3 && S().items[0].stockQty === stock3)
ok('الإقرار: المدخلات ما زالت 15000 (فاتورة المسجلة فقط)', vatReport(S().journal, P).inputVatMinor === 15_000)

/* ─── 4) معفاة بلا ضريبة ─── */
console.log('\n4️⃣ منشأة معفاة بلا ضريبة (ضمن التكلفة): تُقبل ولا 2102')
const invNoVat = purchase({ supplierInvoiceNumber: 'INV-201', lines: [{ itemId: itemId(), qty: 10, unitPriceMinor: 11_500, vatPercent: 0, inputVatMinor: 0 }], paidMinor: 115_000 })
ok('1103 115000 · 1101 115000 ولا 2102', JSON.stringify(sides(invNoVat.journalEntryId)) === JSON.stringify([['1103', 115_000, 0], ['1101', 0, 115_000]]))

/* ─── 5) مصروف محمّل بضريبة ─── */
console.log('\n5️⃣ معفاة + مصروف محمّل بضريبة: العلم الغائب كان يعني «قابل للخصم» ⇒ يُرفض؛ والعلم false ⇒ يُقبل')
const before5 = snapshot()
const landed = (extra = {}) => ({ nameAr: 'شحن', amountMinor: 10_000, method: 'value', paidBy: 'supplier', costTreatment: 'inventory', taxTreatment: 'exclusive', taxPercent: 15, ...extra })
ok('مصروف بضريبة 1500 (بلا علم): تُرفض وتسمّي الفاتورة', /فاتورة الشراء INV-202/.test(thrown(() => purchase({ supplierInvoiceNumber: 'INV-202', lines: [{ itemId: itemId(), qty: 1, unitPriceMinor: 10_000, vatPercent: 0, inputVatMinor: 0 }], expenses: [landed()], paidMinor: 21_500 })) ?? '') && snapshot() === before5)
const invExp = purchase({ supplierInvoiceNumber: 'INV-203', lines: [{ itemId: itemId(), qty: 1, unitPriceMinor: 10_000, vatPercent: 0, inputVatMinor: 0 }], expenses: [landed({ taxTreatment: 'exempt', taxPercent: 0 })], purchaseExpenseTaxRecoverable: false, paidMinor: 20_000 })
ok('مصروف معفى مع purchaseExpenseTaxRecoverable=false: يُقبل ولا 2102', !sides(invExp.journalEntryId).some((l) => l[0] === '2102') && sides(invExp.journalEntryId).some((l) => l[0] === '1103' && l[1] === 20_000))

/* ─── 6) تعديل فاتورة قديمة ─── */
console.log('\n6️⃣ تعديل فاتورة قديمة (رُحّلت والمنشأة مسجلة) بعد صيرورتها معفاة: إعادة بناء 2102 تُرفض؛ المحرر (ضريبة 0) يمر')
const before6 = snapshot()
const editBase = { purchaseId: invReg.id, supplierId: supplierId(), lines: [{ itemId: itemId(), qty: 10, unitPriceMinor: 10_000, vatPercent: 0 }], expenses: [], paidMinor: 115_000, treasury: '1101', reason: 'تصحيح', einvoiceActive: false }
ok('بلا inputVatMinor (تبقى ضريبة الأصل): «تعديل فاتورة الشراء INV-100» وبلا أثر', /تعديل فاتورة الشراء INV-100/.test(thrown(() => S().editPurchase({ ...editBase })) ?? '') && snapshot() === before6)
ok('المحرر يرسل inputVatMinor: 0 ⇒ يمر', thrown(() => S().editPurchase({ ...editBase, inputVatMinor: 0, paidMinor: 100_000 })) === null)
ok('بعد التعديل بضريبة 0: لا 2102 في القيد الساري للفاتورة', !sides(S().purchases.find((p) => p.id === invReg.id).journalEntryId).some((l) => l[0] === '2102'))

/* ─── 7) مرتجع فاتورة قديمة ─── */
console.log('\n7️⃣ مرتجع فاتورة قديمة (2102 في قيدها الأصلي) للمعفاة: يُقبل ويعكس 2102 — لا يُحجب')
asStatus('registered')
const invLegacy = purchase({ supplierInvoiceNumber: 'INV-300', paidMinor: 100_000 })
asStatus('exempt')
const retMsg = (() => { try { S().postPurchaseReturn({ purchaseId: invLegacy.id, qtyByItem: new Map([[itemId(), 1]]), refund: 'debt', reason: 'رد' }); return null } catch (e) { return String(e.message) } })()
const ret = S().purchaseReturns.at(-1)
ok('يُقبل ويعكس 2102 دائناً 1500 (مرآة القيد الأصلي)', retMsg === null && ret && S().journal.find((e) => e.id === ret.journalEntryId).lines.find((l) => l.accountCode === '2102')?.credit === 1_500, retMsg ?? '')
invariants('بعد المرتجع')

/* ─── 8) فاتورة سيارات ─── */
console.log('\n8️⃣ فاتورة شراء السيارات: المعفاة تُرفض بـ«قابلة للاسترداد» بلا أثر، وتُقبل مرسملة، والمسجلة تقيّد 2102')
const car = (patch = {}) => S().addCarPurchaseInvoice({ supplierId: supplierId(), supplierInvoiceNo: 'CINV-1', lines: [{ make: 'تويوتا', model: 'كامري', year: 2022, plateOrVin: 'ر ط ن 1234', odometerKm: 45_000, purpose: 'sale', costMinor: 10_000 }], taxPercent: 15, taxRecoverable: true, paidMinor: 11_500, treasury: '1101', ...patch })
const before8 = snapshot()
ok('معفاة + قابلة للاسترداد: «فاتورة شراء السيارات CPI-0001» وبلا أثر', /فاتورة شراء السيارات CPI-0001/.test(thrown(() => car()) ?? '') && snapshot() === before8)
car({ taxRecoverable: false, lines: [{ make: 'تويوتا', model: 'كامري', year: 2022, plateOrVin: 'ر ط ن 1234', odometerKm: 45_000, purpose: 'sale', costMinor: 10_000 }] })
const carInv = S().carPurchaseInvoices.at(-1)
ok('معفاة + taxRecoverable=false: لا 2102 · 1103 11500 · تكلفة السيارة 11500', !sides(carInv.entryId).some((l) => l[0] === '2102') && sides(carInv.entryId).some((l) => l[0] === '1103' && l[1] === 11_500) && S().cars.at(-1).purchaseCostMinor === 11_500)
asStatus('registered')
car({ supplierInvoiceNo: 'CINV-2', lines: [{ make: 'هيونداي', model: 'إلنترا', year: 2023, plateOrVin: 'ب ح د 5678', odometerKm: 12_000, purpose: 'sale', costMinor: 10_000 }] })
ok('مسجلة + قابلة للاسترداد: 2102 مدين 1500 كما كان', sides(S().carPurchaseInvoices.at(-1).entryId).some((l) => l[0] === '2102' && l[1] === 1_500))
invariants('بعد فواتير السيارات')

/* ─── 9) حارسا العهدة وتكلفة المشروع ─── */
console.log('\n9️⃣ حارسا العهدة وتكلفة المشروع: رسالتهما الموحّدة ما زالت تُرمى للمعفاة')
asStatus('exempt')
S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
ok('تكلفة مشروع بضريبة مدخلات للمعفاة ⇒ الرسالة الموحّدة', (thrown(() => S().addProjectCost({ projectId: S().projects[0].id, amountMinor: 10_000, payment: 'cash', paidMinor: 11_500, inputVatMinor: 1_500, description: 'توريد' })) ?? '').startsWith(INPUT_TAX_NOT_ELIGIBLE_MESSAGE))

/* ─── 10) بلا صفة محددة ─── */
console.log('\n🔟 منشأة قديمة بلا صفة ضريبية محددة ونسبة 0: الحارس لا يخمّن — ضريبة مدخلات تُقبل كما كانت')
const setupNoStatus = { ...baseSetup, taxRegistrationStatus: undefined, vatPercent: 0 }
useAppStore.setState({ setup: setupNoStatus, companySetup: setupNoStatus })
ok('inputVatMinor 5000 مع status غير محدد ونسبة 0 ⇒ تُقبل (zero_rated قابلة)', thrown(() => purchase({ supplierInvoiceNumber: 'INV-400', lines: [{ itemId: itemId(), qty: 1, unitPriceMinor: 10_000, vatPercent: 0, inputVatMinor: 5_000 }], paidMinor: 15_000 })) === null)
invariants('بعد كل السيناريوهات')

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
