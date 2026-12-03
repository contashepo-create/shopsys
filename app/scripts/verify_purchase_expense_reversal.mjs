/**
 * verify_purchase_expense_reversal.mjs — الطبقة ③ من منهجية الفحص: **مطابقة المستند بالدفتر**
 * فحص تسويات مصروفات الشراء (عكس استحقاق / استرداد / تخفيض دين المورد) — البند 1 من خطة المالك:
 * 1) مصروف فترة مدفوع من الخزينة بضريبة مدخلات: الاسترداد إلى بنك محدد يعكس الصافي والضريبة
 *    بسند مستقل (PER-####) ومرجع إشعار ضريبي، ويخفض مدخلات الإقرار، ولا يمس الفاتورة ولا الخزينة الأصلية.
 * 2) مصروف مستحق مسدد جزئياً: يُرفض تجاوز المتاح، ويُعكس المتبقي غير المسدد (2117) ثم يُسترد المسدد (1101).
 * 3) مصروف على حساب المورد: تخفيض دينه يظهر في كشف حسابه بتسمية التسوية.
 * 4) مصروف محمّل على المخزون بعد بيع جزء: التوزيع بين المخزون المتبقي (1103) وما بيع (5101)
 *    بلا تغيير الكميات، ويحفظ 1103 = قيمة الأصناف.
 * 5) مصروف فاتورة مشروع: دائن 5110 وبند تكلفة عاكس يدخل ربحية المشروع.
 * 6) مصروف محمّل على مركبة: بند عاكس سالب في دفتر المركبة.
 * 7) مصروف لاحق (قيد مستقل): يُعكس بقيد اللاحق وبتوزيعه.
 * 8) الرفض الذري: بلا دليل/تأكيد، ضريبة بلا إشعار، عهدة، خزينة غير موجودة، سنة مقفلة، تكرار فوق المتاح.
 * 9) الحارس: لقطة استعادة/مزامنة تحمل تسوية محرّفة أو مكررة أو مع سداد متزامن تُرفض.
 * 10) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_purchase_expense_reversal.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered' } } }))

const { useDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { vatReport } = await import('../src/core/financialReports.ts')
const { assertJournalSnapshotSafe } = await import('../src/core/ledgerSnapshotGuard.ts')
const { mergeConcurrentSnapshots, newJournalEntries } = await import('../src/data/persistentStorage.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = (name, fn, part) => {
  const before = JSON.stringify(S().journal)
  try { fn(); fail++; console.log(`  ❌ ${name} (لم يرمِ)`) }
  catch (e) { const good = !part || (part instanceof RegExp ? part.test(String(e.message)) : String(e.message).includes(part)); const atomic = JSON.stringify(S().journal) === before; good && atomic ? pass++ : fail++; console.log(`  ${good && atomic ? '✅' : '❌'} ${name}${good && atomic ? '' : ' — ' + e.message + (atomic ? '' : ' (ترك أثراً!)')}`) }
}
const bal = (code) => { let v = 0; for (const e of S().journal) for (const l of e.lines) if (l.accountCode === code) v += l.debit - l.credit; return v }
const entry = (id) => S().journal.find((e) => e.id === id)
const item = (nameAr) => ({ nameAr, sku: '', barcodes: [], categoryId: 1, baseUnit: 'قطعة', extraUnits: [], costMinor: 0, stockQty: 0, priceMinor: 20000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true })
const party = (nameAr) => ({ nameAr, phone: '', notes: '', taxNumber: '', commercialReg: '', email: '', address: '', city: '', postalCode: '', buildingNo: '', nationalId: '' })
const payableOf = (purchaseId, expenseIndex) => S().purchaseExpensePayables.find((row) => row.purchaseId === purchaseId && row.expenseIndex === expenseIndex)
const stockValue = () => S().items.reduce((sum, it) => sum + it.stockQty * it.costMinor, 0)
const reversalArgs = { evidenceReference: 'إشعار دائن من الجهة 100', reason: 'ألغت الجهة الخدمة', confirmed: true }

console.log('🧾 التأسيس: مورد + عميل + صنف + مركبة + خزينتان ممولتان')
S().addSupplier(party('مورد البضاعة'))
S().addCustomer(party('عميل المشروع'))
S().addItem(item('صنف اختبار'))
S().addVehicle({ plateNumber: 'أ ب ج 1', vehicleType: 'دينا', defaultDriverId: null, notes: '' })
const supplier = S().suppliers.at(-1)
const stockItem = S().items.at(-1)
const vehicle = S().vehicles.at(-1)
/** المرجع الأول يتقادم بعد كل كتابة (الحالة غير قابلة للتغيير) — نقرأ الحي دائماً. */
const liveItem = () => S().items.find((it) => it.id === stockItem.id)

console.log('\n1️⃣ فاتورة واحدة بثلاثة مصروفات مختلفة المصدر — كل واحد يُعالج وحده')
const purchase = S().postPurchase({
  supplierId: supplier.id, date: '2026-09-24',
  lines: [{ itemId: stockItem.id, qty: 10, unitPriceMinor: 1000 }],
  expenses: [
    { nameAr: 'شحن', amountMinor: 3000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'period', taxTreatment: 'exclusive', taxPercent: 15 },
    { nameAr: 'نولون', amountMinor: 2000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة النقل', payableAccountCode: '2117' },
    { nameAr: 'تخزين', amountMinor: 1000, method: 'value', paidBy: 'supplier', costTreatment: 'inventory' },
  ],
  paidMinor: 10000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '',
})
const originEntry = entry(purchase.journalEntryId)
const baseSnapshot = JSON.parse(JSON.stringify(S()))
const expensesSnapshot = JSON.stringify(purchase.expenses)
ok('القيد الأصلي أثبت ضريبة مدخلات المصروف المدفوع 2102 مديناً 450', originEntry.lines.some((l) => l.accountCode === '2102' && l.debit === 450))
ok('الاستحقاق أنشأ سجلاً مستقلاً للجهة', payableOf(purchase.id, 1)?.beneficiaryName === 'شركة النقل' && payableOf(purchase.id, 1)?.amountMinor === 2000)
ok('دين المورد المتبقي = بضاعة 10000 + تخزين 1000 − مدفوع 10000 = 1000، وتكلفة الصنف 1100 (جمارك المخزون 1000/10)', bal('2101') === -1000 && liveItem().costMinor === 1100 && originEntry.lines.filter((l) => l.accountCode === '1101').reduce((sum, l) => sum + l.credit, 0) === 10000 + 3450, `${bal('2101')} / ${liveItem().costMinor}`)
const cash1101Before = bal('1101'), bank1102Before = bal('1102'), supplierBefore = S().getSupplierBalance(supplier.id)
const inputVatBefore = vatReport(S().journal, { from: '2026-01-01', to: '2026-12-31' }).inputVatMinor

console.log('\n2️⃣ استرداد المصروف المدفوع بضريبة مدخلاته إلى البنك — سند مستقل')
throws('يرفض الاسترداد بلا مرجع إشعار ضريبي رغم التأكيد والدليل', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', ...reversalArgs }), 'الإشعار الضريبي')
const refund = S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', taxNoticeReference: 'إشعار ضريبي 55', ...reversalArgs })
const refundEntry = entry(refund.journalEntryId)
ok('المستند رقمه PER-0001 ومستقل عن الفاتورة', refund.number === 'PER-0001' && refund.purchaseId === purchase.id && refund.originEntryId === purchase.journalEntryId)
ok('المستند يحفظ لقطة المصروف والدليل والإشعار الضريبي والجهة المستفيدة', refund.evidenceReference === reversalArgs.evidenceReference && refund.taxNoticeReference === 'إشعار ضريبي 55' && refund.expenseSnapshot.nameAr === 'شحن' && refund.beneficiaryName.length > 0)
ok('القيد: مدين البنك 3450 / دائن المصروف 3000 / دائن 2102 ضريبة 450', refundEntry.sourceType === 'purchase_expense_reversal' && refundEntry.lines.some((l) => l.accountCode === '1102' && l.debit === 3450) && refundEntry.lines.some((l) => l.accountCode === '5108' && l.credit === 3000) && refundEntry.lines.some((l) => l.accountCode === '2102' && l.credit === 450), JSON.stringify(refundEntry.lines))
ok('الخزينة الأصلية لم تُمس والبنك قبض الاسترداد', bal('1101') === cash1101Before && bal('1102') - bank1102Before === 3450)
ok('مدخلات الإقرار انخفضت بمقدار الضريبة المعكوسة', vatReport(S().journal, { from: '2026-01-01', to: '2026-12-31' }).inputVatMinor === inputVatBefore - 450)
ok('الفاتورة ومصروفاتها كما كانت', JSON.stringify(S().purchases.find((p) => p.id === purchase.id).expenses) === expensesSnapshot && S().purchases.length === 1)
throws('يرفض تكرار الاسترداد فوق ما استُرد', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', taxNoticeReference: 'إشعار ضريبي 55', ...reversalArgs }), /متاح|مسبقاً|مكرر/)

console.log('\n3️⃣ مصروف مستحق مسدد جزئياً: رفض تجاوز المتاح، عكس المتبقي، ثم استرداد المسدد')
S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id, 1).id, amountMinor: 1200, treasury: '1101', date: '2026-10-01' })
throws('يرفض استرداداً أكبر من المسدد (1500 > 1200)', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 1, mode: 'refund_treasury', treasury: '1101', amountMinor: 1500, ...reversalArgs }), 'المتاح')
const cancel = S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 1, mode: 'cancel_payable', ...reversalArgs })
ok('عكس المتبقي غير المسدد: مدين 2117 / دائن 5108 بمقدار 800', cancel.mode === 'cancel_payable' && cancel.amountMinor === 800 && entry(cancel.journalEntryId).lines.some((l) => l.accountCode === '2117' && l.debit === 800) && entry(cancel.journalEntryId).lines.some((l) => l.accountCode === '5108' && l.credit === 800))
ok('سجل الاستحقاق يحمل الملغى ولا يزال مسدداً جزئياً', payableOf(purchase.id, 1).cancelledMinor === 800 && payableOf(purchase.id, 1).paidMinor === 1200)
const refundPartial = S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 1, mode: 'refund_treasury', treasury: '1101', ...reversalArgs })
ok('استرداد الجزء المسدد فقط 1200 إلى الخزينة', refundPartial.amountMinor === 1200 && refundPartial.remainingMinor === 0 && entry(refundPartial.journalEntryId).lines.some((l) => l.accountCode === '1101' && l.debit === 1200))
ok('الاستحقاق: مسدد 1200 + ملغى 800 + مسترد 1200 = المبلغ كاملاً', payableOf(purchase.id, 1).refundedMinor === 1200 && payableOf(purchase.id, 1).amountMinor === 2000)
throws('يرفض سداد استحقاق أُقفل بالعكس', () => S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id, 1).id, amountMinor: 1, treasury: '1101', date: '2026-10-02' }))

console.log('\n4️⃣ مصروف على حساب المورد: تخفيض الدين يظهر في كشف حسابه')
const supplierDoc = S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 2, mode: 'supplier_credit', ...reversalArgs })
ok('مدين 2101 بطرف المورد 1000 / دائن 1103 نصيب المخزون المتبقي 1000', entry(supplierDoc.journalEntryId).lines.some((l) => l.accountCode === '2101' && l.debit === 1000 && l.partyKind === 'supplier' && l.partyId === supplier.id) && entry(supplierDoc.journalEntryId).lines.some((l) => l.accountCode === '1103' && l.credit === 1000))
ok('دين المورد انخفض 1000 وتكلفة الصنف عادت 1000', S().getSupplierBalance(supplier.id) === supplierBefore - 1000 && liveItem().costMinor === 1000, `${supplierBefore} → ${S().getSupplierBalance(supplier.id)} / تكلفة ${liveItem().costMinor}`)
ok('كشف حساب المورد يسمّي التسوية برقم مستندها', S().getSupplierStatementRows(supplier.id).some((row) => row.docLabel.includes(`تسوية مصروف شراء ${supplierDoc.number}`) && row.debitMinor === 1000))
throws('يرفض الاسترداد النقدي لمصروف حُمّل على المورد', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 2, mode: 'refund_treasury', treasury: '1101', ...reversalArgs }), /المورد/)

console.log('\n5️⃣ مصروف محمّل على المخزون بعد بيع جزء: المخزون المتبقي وما بيع')
const purchaseB = S().postPurchase({
  supplierId: supplier.id, date: '2026-09-25',
  lines: [{ itemId: stockItem.id, qty: 10, unitPriceMinor: 1000 }],
  expenses: [{ nameAr: 'جمارك', amountMinor: 5000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'inventory' }],
  paidMinor: 10000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, notes: '',
})
// 10 وحدات سابقة بتكلفة 1000 + 10 وحدات بـ1000 + جمارك 5000 ⇒ 20 وحدة بمتوسط 1250
ok('تكلفة الصنف 1250 والمخزون 1103 = 25000 (20 وحدة)', liveItem().costMinor === 1250 && bal('1103') === 25000, `${liveItem().costMinor} / ${bal('1103')}`)
S().postSale({ lines: [{ itemId: stockItem.id, nameAr: stockItem.nameAr, qty: 16, unitPriceMinor: 3000, unitCostMinor: 1250, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
const cogsBefore = bal('5101'), inv1103Before = bal('1103')
ok('بيع 16 وحدة: تكلفة المبيعات 20000 والمتبقي 4 وحدات بقيمة 5000', cogsBefore === 20000 && inv1103Before === 5000 && liveItem().stockQty === 4, `${cogsBefore} / ${inv1103Before} / ${liveItem().stockQty}`)
// قاعدة المحرك نفسها للمصروف اللاحق: نصيب السطر المتبقي = min(المتبقي بالصنف، كمية السطر) — هنا 4 من 10
const split = S().reversePurchaseExpense({ purchaseId: purchaseB.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 2500, ...reversalArgs })
ok('عكس جزئي 2500: نصيب المخزون المتبقي 1000 (4/10) ونصيب ما بيع 1500 (5101)', split.inventoryMinor === 1000 && split.cogsMinor === 1500 && split.remainingMinor === 2500, JSON.stringify({ inv: split.inventoryMinor, cogs: split.cogsMinor }))
ok('القيد: مدين البنك 2500 / دائن 1103 1000 / دائن 5101 1500', entry(split.journalEntryId).lines.some((l) => l.accountCode === '1102' && l.debit === 2500) && entry(split.journalEntryId).lines.some((l) => l.accountCode === '1103' && l.credit === 1000) && entry(split.journalEntryId).lines.some((l) => l.accountCode === '5101' && l.credit === 1500))
ok('تكلفة الصنف 1000 والكمية 4 كما هي، و1103 = قيمة الأصناف = 4000', liveItem().costMinor === 1000 && liveItem().stockQty === 4 && bal('1103') === 4000 && bal('1103') === stockValue() && bal('5101') === cogsBefore - 1500, `${liveItem().costMinor} / ${bal('1103')} / ${stockValue()}`)
ok('المستند يحمل أثر الأصناف بالتفصيل', split.itemReductions.length === 1 && split.itemReductions[0].itemId === stockItem.id && split.itemReductions[0].valueMinor === 1000)
throws('يرفض عكساً أكبر من المتبقي من المصروف (2500 متاحة فقط)', () => S().reversePurchaseExpense({ purchaseId: purchaseB.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 2501, ...reversalArgs }), /متاح|المتبقي|أكبر/)

console.log('\n6️⃣ مصروف فاتورة مشروع: 5110 دائناً وبند تكلفة عاكس يدخل الربحية')
const customer = S().customers.at(-1)
const project = S().addProject({ nameAr: 'مشروع اختبار', clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-09-01', notes: '' })
const purchaseP = S().postPurchase({
  supplierId: supplier.id, date: '2026-09-26', projectId: project.id,
  lines: [{ itemId: stockItem.id, qty: 5, unitPriceMinor: 1000 }],
  expenses: [{ nameAr: 'نولون موقع', amountMinor: 2000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'inventory' }],
  paidMinor: 5000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, notes: '',
})
const profitBefore = S().getProjectProfit(project.id)
const projectDoc = S().reversePurchaseExpense({ purchaseId: purchaseP.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', ...reversalArgs })
const profitAfter = S().getProjectProfit(project.id)
ok('دائن 5110 بمقدار المصروف كاملاً ولا يمس المخزون', projectDoc.projectMinor === 2000 && projectDoc.projectId === project.id && entry(projectDoc.journalEntryId).lines.some((l) => l.accountCode === '5110' && l.credit === 2000) && !entry(projectDoc.journalEntryId).lines.some((l) => l.accountCode === '1103'))
ok('ربحية المشروع: التكاليف انخفضت 2000 دون كسر', profitBefore.costsMinor - profitAfter.costsMinor === 2000, JSON.stringify({ before: profitBefore.costsMinor, after: profitAfter.costsMinor }))
ok('بند التكلفة العاكس سالب ومرتبط بالتسوية', S().projectCosts.find((row) => row.id === projectDoc.projectCostId)?.amountMinor === -2000)

console.log('\n7️⃣ مصروف محمّل على مركبة: بند عاكس سالب في دفتر المركبة')
const purchaseV = S().postPurchase({
  supplierId: supplier.id, date: '2026-09-27',
  lines: [{ itemId: stockItem.id, qty: 2, unitPriceMinor: 1000 }],
  expenses: [{ nameAr: 'صيانة دينا', amountMinor: 1500, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'period', vehicleId: vehicle.id }],
  paidMinor: 2000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, notes: '',
})
const vehicleDoc = S().reversePurchaseExpense({ purchaseId: purchaseV.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', ...reversalArgs })
const vehicleEntry = S().vehicleCostEntries.find((row) => row.id === vehicleDoc.vehicleCostEntryId)
ok('بند المركبة العاكس سالب ويرتبط بالأصلي', vehicleEntry?.amountMinor === -1500 && vehicleEntry.kind === 'internal_revenue' && vehicleEntry.reversesVehicleCostEntryId === S().vehicleCostEntries.find((row) => row.purchaseId === purchaseV.id && row.id !== vehicleEntry.id)?.id)

console.log('\n8️⃣ مصروف لاحق محمّل على المخزون: يُعكس بقيد اللاحق وبتوزيعه الحالي')
const purchaseL = S().postPurchase({ supplierId: supplier.id, date: '2026-09-28', lines: [{ itemId: stockItem.id, qty: 4, unitPriceMinor: 1000 }], expenses: [], paidMinor: 4000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, notes: '' })
const costBeforeLate = liveItem().costMinor
S().addLatePurchaseExpense({ purchaseId: purchaseL.id, nameAr: 'تخزين لاحق', amountMinor: 800, method: 'value', paidBy: 'supplier', costTreatment: 'inventory', date: '2026-09-28' })
ok('المصروف اللاحق رفع تكلفة الصنف', liveItem().costMinor > costBeforeLate, `${costBeforeLate} → ${liveItem().costMinor}`)
const lateDoc = S().reversePurchaseExpense({ purchaseId: purchaseL.id, expenseIndex: 0, mode: 'supplier_credit', ...reversalArgs })
ok('عكس اللاحق: 2101 مدين / 1103 دائن وتكلفة الصنف عادت', lateDoc.amountMinor === 800 && entry(lateDoc.journalEntryId).lines.some((l) => l.accountCode === '2101' && l.debit === 800) && entry(lateDoc.journalEntryId).lines.some((l) => l.accountCode === '1103' && l.credit === 800) && liveItem().costMinor === costBeforeLate)

console.log('\n9️⃣ الرفض الذري والحدود')
throws('بلا تأكيد', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'supplier_credit', evidenceReference: 'x', reason: 'y', confirmed: false }), /أكد|تأكيد/)
throws('بلا دليل', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'supplier_credit', evidenceReference: '', reason: 'y', confirmed: true }), /مرجع|دليل/)
throws('بلا سبب', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'supplier_credit', evidenceReference: 'x', reason: '', confirmed: true }), /سبب/)
throws('خزينة غير موجودة', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '9999', ...reversalArgs }), /الخزينة/)
throws('مصروف غير موجود', () => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 9, mode: 'supplier_credit', ...reversalArgs }), /مصروف/)
const fiscalYearsBackup = useAppStore.getState().fiscalYears
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: 'سنة 2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'closed' }] })
throws('داخل سنة مالية مقفلة', () => S().reversePurchaseExpense({ purchaseId: purchaseB.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 100, ...reversalArgs }), /مقفلة/)
useAppStore.setState({ fiscalYears: fiscalYearsBackup })
ok('أربعة مستندات مستقلة للفاتورة الأولى: استرداد الشحن، عكس المتبقي + استرداد المسدد للنولون، تخفيض دين المورد للتخزين', S().purchaseExpenseReversals.filter((row) => row.purchaseId === purchase.id).length === 4 && new Set(S().purchaseExpenseReversals.map((row) => row.number)).size === S().purchaseExpenseReversals.length)
ok('الفاتورة الأصلية وقيدها لم يتغيرا منذ الترحيل', entry(purchase.journalEntryId).lines === originEntry.lines || JSON.stringify(entry(purchase.journalEntryId)) === JSON.stringify(originEntry))

console.log('\n🔟 الحارس: لقطة استعادة/مزامنة محرّفة تُرفض، والسليمة تمر')
const snapshot = JSON.parse(JSON.stringify(S()))
ok('اللقطة السليمة تمر', (() => { try { assertJournalSnapshotSafe(structuredClone(snapshot)); return true } catch { return false } })())
const tampered = structuredClone(snapshot)
tampered.purchaseExpenseReversals[0].taxNoticeReference = null
ok('لقطة بلا إشعار ضريبي لتسوية ضريبية تُرفض', (() => { try { assertJournalSnapshotSafe(tampered); return false } catch (e) { return /غير متطابق|الإشعار/.test(String(e.message)) } })())
const tamperedLines = structuredClone(snapshot)
tamperedLines.journal.find((row) => row.id === refund.journalEntryId).lines[0].credit = 1
ok('لقطة بسطور قيد مختلفة عن المستند تُرفض', (() => { try { assertJournalSnapshotSafe(tamperedLines); return false } catch { return true } })())
const duplicated = structuredClone(snapshot)
duplicated.purchaseExpenseReversals.push({ ...duplicated.purchaseExpenseReversals[0], id: 999 })
ok('لقطة بتسوية مكررة فوق المتاح تُرفض', (() => { try { assertJournalSnapshotSafe(duplicated); return false } catch { return true } })())
ok('سطح حفظ اللقطة يرفض التحرير أيضاً', (() => { try { newJournalEntries(JSON.stringify({ state: tampered }), JSON.stringify({ state: snapshot })); return false } catch { return true } })())
const concurrent = structuredClone(baseSnapshot)
concurrent.purchaseExpensePayables.find((row) => row.purchaseId === purchase.id && row.expenseIndex === 1).paidMinor += 100
ok('دمج لقطة جهاز سدد الاستحقاق في أثناء عكسه محلياً يُرفض', (() => { try { mergeConcurrentSnapshots(JSON.stringify({ state: baseSnapshot }), JSON.stringify({ state: snapshot }), JSON.stringify({ state: concurrent })); return false } catch { return true } })())
ok('دمج لقطة متطابقة لا يرمي', (() => { try { mergeConcurrentSnapshots(JSON.stringify({ state: baseSnapshot }), JSON.stringify({ state: snapshot }), JSON.stringify({ state: baseSnapshot })); return true } catch (e) { console.log('     ', e.message); return false } })())

console.log('\n1️⃣1️⃣ الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
ok('لا حساب مخزون سالب ولا قيمة أصناف سالبة', S().items.every((it) => it.stockQty >= 0 && it.costMinor >= 0) && bal('1103') === stockValue())
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines} · المصادر: ${stats.sourceTypes.join(', ')}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
