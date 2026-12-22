/**
 * verify_ifrs_provisions.mjs — الطبقة ⑤ من منهجية الفحص: **سلاسل العمليات المترابطة**
 * 1.0.83 (2026-12-10) — قواعد مستمدة من IFRS 15/9 (قرار المالك المُفوَّض د4)، **قيد المراجعة
 * المحاسبية**: لا تُعلن «مطابقة IFRS» إلا بتوقيع مختص محاسبي.
 * ① المخصص الائتماني: لا نسب افتراضية — لا معاينة ولا ترحيل قبل أن يدخل المالك النسب؛
 *    المطلوب = Σ(شريحة عمر × نسبتها) من كشف العميل حتى التاريخ، والتعديل = المطلوب − رصيد 1199
 *    (5121/1199)، بلقطة شرائح ونسب مثبتة في المستند، ولا ترحيل في سنة مقفلة.
 * ② تخفيض الدين المعدوم: 1199 بحدود نصيب المخصص · الباقي 5121 · 1104 دائنًا بحمل العميل
 *    (يدخل كشفه من الدفتر ويُسدد الفواتير المفتوحة) بمستند وسبب ومرجع دليل.
 * ③ العقد الضعيف: الخسارة تُطفئ أولًا أصول تكلفة العقد (§65) ثم مخصص 2119 بالفارق (5122)؛
 *    وانخفاض الخسارة يخفّض المخصص فقط (§66: الأصول المخفَّضة لا تُستعاد).
 * ④ تكاليف العقود: رأسمالة سطر مصروف مرحَّل فقط (1115/1116)، طفو خط مستقيم أو بنسبة الإيراد
 *    لكل أصل، عكس الرأسمالة يغلق الأصل مع قيده قبل أي طفو، ولا عكس مباشر لأي قيد IFRS آخر.
 * تشغيل: node --experimental-strip-types scripts/verify_ifrs_provisions.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
const setup = { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true }
mem.set('shopsys-app', JSON.stringify({ state: { setup, companySetup: setup } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { hashPin } = await import('../src/core/audit.ts')
const { mergeConcurrentSnapshots } = await import('../src/data/persistentStorage.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const { todayLocalIso } = await import('../src/core/time.ts')
const { straightLineDueMinor, IFRS_ACCOUNTS } = await import('../src/core/ifrsProvisions.ts')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = async (name, re, fn) => { try { await fn(); ok(name, false, 'لم يرمِ') } catch (e) { ok(name, re.test(e.message), e.message) } }
const shiftDays = (iso, days) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
const T = todayLocalIso()
const lines = (entry) => Object.fromEntries(entry.lines.map((l) => [l.accountCode, l.debit - l.credit]))
const bal = (code, entries = S().journal) => entries.flatMap((e) => e.lines).filter((l) => l.accountCode === code).reduce((s, l) => s + l.debit - l.credit, 0)

useAppStore.setState({ fiscalYears: [] })
useDataStore.setState({
  ...S(), currentUserId: null, appUsers: [], loggedOut: false, activeBranchId: null, branches: [], ownerPinHash: await hashPin('123456'),
  customers: [], projects: [], boqItems: [], projectExtracts: [], projectExtractDrafts: [], changeOrders: [], clientAdvances: [], clientAdvanceRefunds: [], retentionReleases: [], projectFinalSettlements: [],
  journal: [], vouchers: [], clientSettlements: [], sales: [], projectCosts: [], auditLog: [], idFloors: {}, eclRates: null, eclAdjustments: [], badDebtWriteOffs: [], contractCostAssets: [], onerousEstimates: [],
  treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
})

console.log('1️⃣ المخصص الائتماني: لا نسب ⇒ لا ترحيل · المطلوب من الشرائح · التعديل بالفارق · لقطة مثبتة')
await throws('بلا نسب: المعاينة تُرفض', /نسب المخصص الائتماني غير محددة/, async () => S().getEclProvisionPreview())
await throws('نسبة خارج 0–100 تُرفض', /من 0 إلى 100/, async () => S().setEclRates({ current: 1, d31_60: 5, d61_90: 20, over90: 101 }))
await throws('بلا نسب: تخفيض دين يُرفض', /نسب المخصص الائتماني غير محددة/, async () => S().postBadDebtWriteOff({ customerId: 1, amountMinor: 1, reason: 'س', evidenceReference: 'د' }))
S().setEclRates({ current: 1, d31_60: 5, d61_90: 20, over90: 50 })
ok('النسب محفوظة كما أُدخلت (بلا افتراض)', S().eclRates?.current === 1 && S().eclRates?.over90 === 50)
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل قديم', phone: '', creditLimitMinor: 0, notes: '' })
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل حديث', phone: '', creditLimitMinor: 0, notes: '' })
const [oldCustomer, recentCustomer] = S().customers
S().postManualEntry({ date: shiftDays(T, -200), description: 'مستخلص سابق', lines: [{ accountCode: '1104', debit: 100_000, credit: 0, partyKind: 'customer', partyId: oldCustomer.id }, { accountCode: '3101', debit: 0, credit: 100_000 }] })
S().postManualEntry({ date: shiftDays(T, -45), description: 'مستخلص حديث', lines: [{ accountCode: '1104', debit: 60_000, credit: 0, partyKind: 'customer', partyId: recentCustomer.id }, { accountCode: '3101', debit: 0, credit: 60_000 }] })
let preview = S().getEclProvisionPreview()
ok('الشرائح حتى اليوم: +90 = 100,000 · 31–60 = 60,000 · المطلوب 53,000 (50% + 5%) · القائم 0 · التعديل +53,000',
  preview.buckets.over90Minor === 100_000 && preview.buckets.d31_60Minor === 60_000 && preview.requiredMinor === 53_000 && preview.provisionBalanceMinor === 0 && preview.adjustmentMinor === 53_000,
  JSON.stringify(preview.buckets) + ` required=${preview.requiredMinor}`)
await throws('اعتماد بقيمة معاينة متقادمة يُرفض', /تغيّرت أعمار الذمم/, async () => S().postEclAdjustment({ expectedAdjustmentMinor: 52_000 }))
const ecl1 = S().postEclAdjustment({ expectedAdjustmentMinor: 53_000, note: 'إقفال ربع سنوي' })
const eclEntry1 = S().journal.find((e) => e.id === ecl1.journalEntryId)
ok('ECL-0001: 5121 مدين 53,000 · 1199 دائن 53,000 · مصدره ecl_adjustment ومجموعته eclAdjustments',
  ecl1.number === 'ECL-0001' && lines(eclEntry1)['5121'] === 53_000 && lines(eclEntry1)[IFRS_ACCOUNTS.creditLossProvision] === -53_000
  && eclEntry1.sourceType === 'ecl_adjustment' && eclEntry1.sourceId === ecl1.id && eclEntry1.sourceCollection === 'eclAdjustments')
ok('المستند يثبت لقطة النسب والشرائح والمطلوب والقائم والتعديل', ecl1.rates.over90 === 50 && ecl1.buckets.over90Minor === 100_000 && ecl1.requiredMinor === 53_000 && ecl1.previousMinor === 0 && ecl1.adjustmentMinor === 53_000 && ecl1.approvedBy.length > 0)
preview = S().getEclProvisionPreview()
ok('بعده: القائم 53,000 = المطلوب ⇒ التعديل صفر', preview.provisionBalanceMinor === 53_000 && preview.adjustmentMinor === 0)
await throws('لا قيد بلا تعديل', /لا تعديل/, async () => S().postEclAdjustment({ expectedAdjustmentMinor: 0 }))
await throws('قيد المخصص لا يُعكس مباشرة', /لا يُعكس هذا القيد مباشرة: تعديل مخصص ائتماني/, async () => S().reverseEntry(ecl1.journalEntryId, 'خطأ'))
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed' }] })
await throws('تعديل حتى تاريخ في سنة مقفلة يُرفض', /السنة المالية المقفلة «2025»/, async () => S().postEclAdjustment({ asOf: '2025-12-31', expectedAdjustmentMinor: 53_000 }))
useAppStore.setState({ fiscalYears: [] })

console.log('\n2️⃣ تخفيض الدين المعدوم: المخصص بحدود نصيبه · الباقي مصروف · 1104 دائن بحمل العميل')
await throws('بلا سبب ودليل يُرفض', /إلزاميان/, async () => S().postBadDebtWriteOff({ customerId: oldCustomer.id, amountMinor: 1_000, reason: ' ', evidenceReference: '' }))
await throws('فوق دين العميل يُرفض', /يتجاوز دين العميل القائم حتى التاريخ \(100000\)/, async () => S().postBadDebtWriteOff({ customerId: oldCustomer.id, amountMinor: 100_001, reason: 'قرار', evidenceReference: 'حكم' }))
const bdw = S().postBadDebtWriteOff({ customerId: oldCustomer.id, amountMinor: 20_000, reason: 'إعسار مثبت', evidenceReference: 'حكم قضائي 123' })
const bdwEntry = S().journal.find((e) => e.id === bdw.journalEntryId)
ok('BDW-0001: 1199 مدين 10,000 (50%) · 5121 مدين 10,000 · 1104 دائن 20,000',
  bdw.number === 'BDW-0001' && bdw.provisionShareMinor === 10_000 && bdw.expenseMinor === 10_000 && lines(bdwEntry)['1199'] === 10_000 && lines(bdwEntry)['5121'] === 10_000 && lines(bdwEntry)['1104'] === -20_000,
  JSON.stringify(lines(bdwEntry)))
const row1104 = bdwEntry.lines.find((l) => l.accountCode === '1104')
ok('سطر 1104 يحمل العميل فيدخل كشفه من الدفتر', row1104.partyKind === 'customer' && row1104.partyId === oldCustomer.id)
ok('رصيد العميل 80,000 وكشفه يُظهر التخفيض دائنًا 20,000 مرة واحدة', S().getCustomerBalance(oldCustomer.id) === 80_000 && S().getCustomerStatementRows(oldCustomer.id).filter((r) => r.creditMinor === 20_000).length === 1)
ok('حساب 1104 في الدفتر = مجموع أرصدة العملاء (140,000)', bal('1104') === S().getCustomerBalance(oldCustomer.id) + S().getCustomerBalance(recentCustomer.id) && bal('1104') === 140_000)
preview = S().getEclProvisionPreview()
ok('المخصص بعده: المطلوب 43,000 = القائم 43,000 ⇒ لا تعديل', preview.requiredMinor === 43_000 && preview.provisionBalanceMinor === 43_000 && preview.adjustmentMinor === 0, JSON.stringify([preview.requiredMinor, preview.provisionBalanceMinor]))
await throws('قيد التخفيض لا يُعكس مباشرة', /لا يُعكس هذا القيد مباشرة: تخفيض دين معدوم/, async () => S().reverseEntry(bdw.journalEntryId, 'خطأ'))

console.log('\n3️⃣ العقد الضعيف: الخسارة من الدفتر والتقدير · تخفيض أصول التكلفة أولًا ثم المخصص · §66')
const project = S().addProject({ nameAr: 'مشروع خاسر', clientId: oldCustomer.id, clientName: 'عميل قديم', contractValueMinor: 50_000, retentionPercent: 0, startDate: shiftDays(T, -60), notes: '' })
const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'أعمال', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
S().addProjectExtract({ projectId: project.id, descriptionAr: 'حصر', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 1000 }] })
S().addProjectCost({ projectId: project.id, kind: 'materials', amountMinor: 40_000, payment: 'cash', paidMinor: 40_000, treasury: '1101', description: 'مواد' })
let pos = S().getOnerousPosition(project.id, 20_000)
ok('المركز: التكاليف 40,000 + الإكمال 20,000 = 60,000 · الإيراد 50,000 · الخسارة 10,000 · لا أصول تكلفة ⇒ المطلوب 10,000',
  pos.costsIncurredMinor === 40_000 && pos.expectedCostMinor === 60_000 && pos.expectedRevenueMinor === 50_000 && pos.lossMinor === 10_000 && pos.writeDownMinor === 0 && pos.movementMinor === 10_000, JSON.stringify(pos))
await throws('بلا ملاحظة أساس التقدير يُرفض', /إلزامية/, async () => S().postOnerousEstimate({ projectId: project.id, completionCostMinor: 20_000, note: '' }))
const est1 = S().postOnerousEstimate({ projectId: project.id, completionCostMinor: 20_000, note: 'أساس: عروض الباطن' })
ok('التقدير 1: 5122 مدين 10,000 · 2119 دائن 10,000 · قيده مرتبط بالمستند', lines(S().journal.find((e) => e.id === est1.journalEntryId))['5122'] === 10_000 && bal('2119') === -10_000 && S().journal.find((e) => e.id === est1.journalEntryId).sourceId === est1.id)
const est2 = S().postOnerousEstimate({ projectId: project.id, completionCostMinor: 15_000, note: 'تحسّن الأسعار' })
ok('التقدير 2 (خسارة 5,000): 2119 مدين 5,000 · 5122 دائن 5,000 ⇒ رصيد المخصص 5,000', lines(S().journal.find((e) => e.id === est2.journalEntryId))['2119'] === 5_000 && bal('2119') === -5_000)
await throws('تاريخ يسبق آخر تقدير يُرفض', /يسبق آخر تقدير/, async () => S().postOnerousEstimate({ projectId: project.id, completionCostMinor: 15_000, note: 'رجعي', date: shiftDays(T, -1) }))
await throws('قيد التقدير لا يُعكس مباشرة', /لا يُعكس هذا القيد مباشرة: تقدير عقد ضعيف/, async () => S().reverseEntry(est1.journalEntryId, 'خطأ'))

console.log('\n4️⃣ تكاليف العقود: رأسمالة سطر مرحَّل · طفو بالخيارين · عكس الرأسمالة يغلق الأصل · §65 تخفيض أولًا')
S().postManualEntry({ date: shiftDays(T, -10), description: 'عمولة وساطة', lines: [{ accountCode: '5113', debit: 12_000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 12_000 }] })
const srcId = S().journal.find((e) => e.description === 'عمولة وساطة').id
await throws('فوق المتاح من قيد المصدر يُرفض', /يتجاوز المتاح للرأسمالة/, async () => S().capitalizeContractCost({ kind: 'fulfil', sourceEntryId: srcId, amountMinor: 12_001, projectId: null, amortization: 'straight_line', startDate: shiftDays(T, -10), endDate: T }))
await throws('خط مستقيم بلا نهاية مدة يُرفض', /يشترط بداية ونهاية/, async () => S().capitalizeContractCost({ kind: 'fulfil', sourceEntryId: srcId, amountMinor: 12_000, projectId: null, amortization: 'straight_line', startDate: shiftDays(T, -10) }))
const cca1 = S().capitalizeContractCost({ kind: 'fulfil', sourceEntryId: srcId, amountMinor: 12_000, projectId: null, amortization: 'straight_line', startDate: shiftDays(T, -10), endDate: shiftDays(shiftDays(T, -10), 364), notes: 'عمولة عقد' })
ok('CCA-0001: 1116 مدين 12,000 · 5113 دائن 12,000 · الحساب الأصلي 5113 · صافي 5113 للقيد صفر',
  cca1.number === 'CCA-0001' && cca1.expenseAccountCode === '5113' && lines(S().journal.find((e) => e.id === cca1.journalEntryId))['1116'] === 12_000 && S().journal.filter((e) => e.id === srcId || e.id === cca1.journalEntryId).flatMap((e) => e.lines).filter((l) => l.accountCode === '5113').reduce((s, l) => s + l.debit - l.credit, 0) === 0)
await throws('الرأسمالة الثانية من القيد نفسه: لا متاح', /يتجاوز المتاح للرأسمالة/, async () => S().capitalizeContractCost({ kind: 'obtain', sourceEntryId: srcId, amountMinor: 1, projectId: null, amortization: 'straight_line', startDate: T, endDate: T }))
const due = straightLineDueMinor({ amountMinor: 12_000, startDate: shiftDays(T, -10), endDate: shiftDays(shiftDays(T, -10), 364), asOf: T })
const amort1 = S().amortizeContractCost({ assetId: cca1.id })
ok(`طفو خط مستقيم حتى اليوم = ${due}: 5113 مدين · 1116 دائن · تاريخ الطفو اليوم`,
  due > 0 && amort1.amortizedMinor === due && lines(S().journal.find((e) => e.id === amort1.amortizations[0].journalEntryId))['5113'] === due && lines(S().journal.find((e) => e.id === amort1.amortizations[0].journalEntryId))['1116'] === -due)
await throws('طفو ثانٍ في التاريخ نفسه: لا مستحق', /لا طفو مستحق/, async () => S().amortizeContractCost({ assetId: cca1.id }))
await throws('أصل طُفئ منه شيء: لا يُعكس قيد رأسمالته', /طُفئ منه شيء/, async () => S().reverseEntry(cca1.journalEntryId, 'خطأ'))
const secondEntry = S().postManualEntry({ date: shiftDays(T, -10), description: 'عمولة الحصول', lines: [{ accountCode: '5113', debit: 8_000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 8_000 }] })
const src2 = S().journal.find((e) => e.description === 'عمولة الحصول').id
await throws('طفو بنسبة الإيراد بلا مشروع يُرفض', /يشترط مشروعًا/, async () => S().capitalizeContractCost({ kind: 'obtain', sourceEntryId: src2, amountMinor: 8_000, projectId: null, amortization: 'revenue', startDate: T }))
const cca2 = S().capitalizeContractCost({ kind: 'obtain', sourceEntryId: src2, amountMinor: 8_000, projectId: project.id, amortization: 'revenue', startDate: shiftDays(T, -10) })
ok('CCA-0002 بنسبة الإيراد: 1115 مدين 8,000 · 5113 دائن 8,000', cca2.number === 'CCA-0002' && lines(S().journal.find((e) => e.id === cca2.journalEntryId))['1115'] === 8_000)
// §65: العقد الآن خاسر 5,000 وأصول تكلفة العقد 8,000 ⇒ تخفيض الأصول 5,000 أولًا بلا مخصص جديد (المخصص القائم 5,000 يُعكس بالكامل)
pos = S().getOnerousPosition(project.id, 15_000)
ok('المركز مع أصل 8,000: الخسارة 5,000 ⇒ تخفيض الأصول 5,000 · المخصص المطلوب 0 · حركة المخصص −5,000',
  pos.unamortizedContractCostMinor === 8_000 && pos.writeDownMinor === 5_000 && pos.provisionRequiredMinor === 0 && pos.movementMinor === -5_000, JSON.stringify(pos))
const est3 = S().postOnerousEstimate({ projectId: project.id, completionCostMinor: 15_000, note: 'مع أصل تكلفة' })
const woEntry = S().journal.find((e) => e.id === est3.contractCostWriteOffEntryIds[0])
ok('التقدير 3: 5122 مدين 5,000 · 1115 دائن 5,000 (تخفيض الأصل) + 2119 مدين 5,000 · 5122 دائن 5,000 (عكس المخصص)',
  est3.contractCostWrittenOffMinor === 5_000 && lines(woEntry)['5122'] === 5_000 && lines(woEntry)['1115'] === -5_000 && lines(S().journal.find((e) => e.id === est3.journalEntryId))['2119'] === 5_000)
ok('الأصل CCA-0002: المكتوب 5,000 · نشط بقيمة دفترية 3,000', S().contractCostAssets.find((a) => a.id === cca2.id).writtenOffMinor === 5_000 && S().contractCostAssets.find((a) => a.id === cca2.id).status === 'active')
await throws('أصل مشروع لا يُعدَم يدويًا (ضمن التقدير فقط)', /يُخفَّض تلقائيًا ضمن تقدير العقد الضعيف/, async () => S().writeOffContractCost({ assetId: cca2.id, reason: 'يدوي' }))
// §66: صار العقد رابحًا ⇒ لا استعادة للأصول المخفَّضة، والمخصص صفر
pos = S().getOnerousPosition(project.id, 5_000)
ok('§66 عقد رابح: الخسارة 0 · المخصص 0 · الأصول المخفَّضة لا تُستعاد (القيمة الدفترية 3,000)', pos.lossMinor === 0 && pos.movementMinor === 0 && S().contractCostAssets.find((a) => a.id === cca2.id).writtenOffMinor === 5_000)
const thirdEntry = S().postManualEntry({ date: shiftDays(T, -5), description: 'مصروف قابل', lines: [{ accountCode: '5113', debit: 5_000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 5_000 }] })
const src3 = S().journal.find((e) => e.description === 'مصروف قابل').id
const cca3 = S().capitalizeContractCost({ kind: 'obtain', sourceEntryId: src3, amountMinor: 5_000, projectId: null, amortization: 'straight_line', startDate: shiftDays(T, -5), endDate: shiftDays(shiftDays(T, -5), 364) })
const reversal = S().reverseEntry(cca3.journalEntryId, 'خطأ إدخال')
ok('عكس رأسمالة قبل أي طفو: قيد عاكس (5113 مدين 5,000 · 1115 دائن 5,000) والأصل مُغلق «reversed»',
  S().contractCostAssets.find((a) => a.id === cca3.id).status === 'reversed' && lines(reversal)['5113'] === 5_000 && lines(reversal)['1115'] === -5_000 && S().journal.find((e) => e.id === cca3.journalEntryId).reversedByEntryId === reversal.id)
await throws('أصل مُلغى لا يُطفأ', /غير نشط/, async () => S().amortizeContractCost({ assetId: cca3.id }))
const cca4 = S().capitalizeContractCost({ kind: 'obtain', sourceEntryId: src3, amountMinor: 5_000, projectId: null, amortization: 'straight_line', startDate: shiftDays(T, -5), endDate: shiftDays(shiftDays(T, -5), 364) })
ok('بعد العكس: المصروف متاح للرأسمالة من جديد (CCA-0004)', cca4.number === 'CCA-0004')
const writtenOff = S().writeOffContractCost({ assetId: cca4.id, reason: 'لم يعد مرتبطًا بعقد' })
ok('إعدام أصل بلا مشروع بمبرر: 5122 مدين 5,000 · 1115 دائن 5,000 · الحالة written_off', writtenOff.status === 'written_off' && lines(S().journal.find((e) => e.id === writtenOff.writeOffs[0].journalEntryId))['5122'] === 5_000)
await throws('قيد الإعدام لا يُعكس مباشرة', /لا يُعكس هذا القيد مباشرة: إعدام تكلفة عقد/, async () => S().reverseEntry(writtenOff.writeOffs[0].journalEntryId, 'خطأ'))
await throws('قيد الطفو لا يُعكس مباشرة', /لا يُعكس هذا القيد مباشرة: طفو تكلفة عقد/, async () => S().reverseEntry(amort1.amortizations[0].journalEntryId, 'خطأ'))

console.log('\n5️⃣ الدمج المتزامن · الثوابت · الأرصدة الختامية')
const base = JSON.parse(JSON.stringify(S()))
const ifrsSide = structuredClone(base); ifrsSide.eclAdjustments[0].note = ifrsSide.eclAdjustments[0].note + ' '
const otherSide = structuredClone(base); otherSide.prefs = { ...(otherSide.prefs ?? {}), theme: 'dark' }
const snap = (state) => JSON.stringify({ state })
const merged = JSON.parse(mergeConcurrentSnapshots(snap(base), snap(ifrsSide), snap(otherSide)))
ok('دمج لقطة فيها حركات IFRS مع تفضيلات جهاز آخر ينجح ويحفظ الحركات والنسب', merged.state.eclAdjustments.length === 1 && merged.state.badDebtWriteOffs.length === 1 && merged.state.contractCostAssets.length === 4 && merged.state.onerousEstimates.length === 3 && merged.state.eclRates?.over90 === 50 && merged.state.prefs.theme === 'dark')
const { errors } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر (حساب 1104 = مجموع الأرصدة…)', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
ok('الأرصدة: 1199 دائن 43,000 · 5121 مدين 63,000 · 5122 صافي مدين 10,000 (10,000 − 5,000 + 5,000 − 5,000 + 5,000) · 2119 دائن 0', bal('1199') === -43_000 && bal('5121') === 63_000 && bal('5122') === 10_000 && bal('2119') === 0, [bal('1199'), bal('5121'), bal('5122'), bal('2119')].join(','))
// بند ضريبة تخفيض الدين المعدوم (أمر المالك 2026-12-13): الإشعار الدائن الضريبي يخفّض ضريبة المخرج — 2102 مدينًا
await throws('إشعار دائن ضريبي بلا ضريبة يُرفض', /أدخل ضريبة المخرج/, async () => S().postBadDebtWriteOff({ customerId: oldCustomer.id, amountMinor: 100, reason: 'إعسار', evidenceReference: 'حكم 1', taxCreditNoteReference: 'CN-1' }))
await throws('تخفيض ضريبة بلا مرجع الإشعار يُرفض', /مرجع الإشعار الدائن/, async () => S().postBadDebtWriteOff({ customerId: oldCustomer.id, amountMinor: 100, reason: 'إعسار', evidenceReference: 'حكم 1', outputVatReversedMinor: 10 }))
const vatBefore = bal('2102')
const bdwTax = S().postBadDebtWriteOff({ customerId: oldCustomer.id, amountMinor: 20_000, reason: 'إعسار مثبت', evidenceReference: 'حكم 124', taxCreditNoteReference: 'CN-88', outputVatReversedMinor: 2_609 })
const bt = S().journal.find((e) => e.id === bdwTax.journalEntryId).lines
const btNet = (code) => bt.filter((l) => l.accountCode === code).reduce((n, l) => n + l.debit - l.credit, 0)
ok('BDW بإشعار دائن ضريبي: 2102 مدين 2,609 · 1199 بحدود (20,000 − 2,609) · 5121 = الباقي · 1104 دائن 20,000 بعميله',
  btNet('2102') === 2_609 && btNet('1104') === -20_000 && btNet('1199') === bdwTax.provisionShareMinor && bdwTax.provisionShareMinor <= 17_391
  && btNet('5121') === 20_000 - 2_609 - bdwTax.provisionShareMinor && bdwTax.expenseMinor === 20_000 - 2_609 - bdwTax.provisionShareMinor
  && bdwTax.taxCreditNoteReference === 'CN-88' && bdwTax.outputVatReversedMinor === 2_609 && bt.find((l) => l.accountCode === '1104').partyKind === 'customer', JSON.stringify(bt))
ok('بعد الإشعار الدائن: 1199 دائن 33,000 (43,000 − 10,000 مستعمل) · 5121 مدين 70,391 (63,000 + 7,391) · 2102 يزيد مدينًا 2,609 عن رصيده السابق', bal('1199') === -33_000 && bal('5121') === 70_391 && bal('2102') === vatBefore + 2_609, `${bal('1199')},${bal('5121')},${bal('2102')}`)
ok('تدقيق: كل حركة IFRS لها حدث', S().auditLog.filter((e) => /مخصص ائتماني|دين معدوم|عقد ضعيف|تكلفة عقد/.test(e.title)).length >= 10)
console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
