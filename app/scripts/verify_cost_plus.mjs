/**
 * verify_cost_plus.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * البند 2 (2026-12-07) — عقد «تكلفة + هامش» (Cost-Plus) بهامش **لكل فئة تكلفة** وسقف اختياري:
 * 1) النواة: cost_plus نوع ثالث؛ هوامش الفئات أعداد صحيحة 0–200 والغائب 0؛ لا هامش كميات؛ السقف
 *    لعقد cost_plus فقط و≤ 0 = بلا سقف؛ حارس اللقطة يرفض ما خرج عن المدى ولا يلمس القديم.
 * 2) المحرك: المستخلص = Σ التكاليف المؤهلة (ح/ 5110) حتى التاريخ × (1 + هامش فئتها) تراكمياً
 *    − المستخلصات السابقة الصافية (بعد الإشعارات الدائنة)؛ السقف يخفّض التراكمي؛ «غير قابل
 *    للفوترة» والأحدث من التاريخ مستبعدان؛ IFRS 15 تكلفة-إلى-تكلفة.
 * 3) المستودع: يُحسب من التكاليف عند الإصدار والتعديل (يستثني نفسه)، يُرحّل 4107/1104،
 *    يُرفض بلا علم costPlus أو بمبلغ/بنود، وبقيمة صفر؛ النوع/الهوامش/السقف مقفلة بعد أول مستخلص؛
 *    الختامي لا يشترط المساواة؛ علم «غير قابل للفوترة» يُقفل بعد دخول البند في مستخلص.
 * 4) الواجهة: لوحة الحقول في النموذجين، لوحة المستخلص بدل المبلغ/BOQ، العلم في البطاقة
 *    والمصروفات، جدول الفئات في الطباعة، صفوف العقد في بطاقة التقرير، المعالج يستثني هذه العقود.
 * 5) الثوابت العشر (auditKit) على كل القيود.
 * 6) (1.0.79) رفع السقف بعد الاستخلص **بأمر تغيير معتمد** فقط: مسودة بمبلغ صفر تُثبت السقف القديم؛
 *    الاعتماد يطبّق السقف الجديد بشرط ألا يهبط تحت المُفوتر وأن السقف لم يتغير؛ لا يُستخلَص؛ قيمة العقد ثابتة.
 * تشغيل: node --experimental-strip-types scripts/verify_cost_plus.mjs
 */
import { readFileSync } from 'node:fs'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true }, companySetup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { CONTRACT_TYPE_LABELS, COST_KINDS, COST_PLUS_MARGIN_MAX_PERCENT, validateContractTypeFields, effectiveContractValue, projectContractType, projectCostPlusMargins, projectCostPlusCeilingMinor, costPlusMarkupMinor, assertProjectContractFieldsSafe, contractPosition } = await import('../src/core/contracting.ts')
const { computeCostPlusBreakdown, costPlusProgressPercent, costPlusRecognizedRevenueMinor, costPlusNothingToBillMessage } = await import('../src/core/costPlus.ts')
const { renderExtractHtml } = await import('../src/ui/print/printExtract.ts')
const { todayLocalIso } = await import('../src/core/time.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = (name, re, fn) => { try { fn(); ok(name, false, 'لم يرمِ') } catch (e) { ok(name, re.test(e.message), e.message) } }

console.log('1️⃣ النواة: النوع وهوامش الفئات والسقف')
ok('cost_plus نوع ثالث مسمّى', CONTRACT_TYPE_LABELS.cost_plus?.includes('Cost-Plus') && COST_KINDS.length === 5)
ok('cost_plus بهوامش صحيحة صالح', validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 10, labor: 20 } }).length === 0)
ok('cost_plus لا يحمل هامش كميات', validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 5 }).some((e) => /لا يُسعَّر بالكميات/.test(e)))
ok('هامش الفئة محدود 0–200 صحيحاً', validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: COST_PLUS_MARGIN_MAX_PERCENT } }).length === 0 && validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: COST_PLUS_MARGIN_MAX_PERCENT + 1 } }).some((e) => /بين 0 و200٪/.test(e)) && validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { labor: 12.5 } }).length > 0)
ok('غير cost_plus لا يحمل هامش فئة غير صفري', validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 0, costPlusMargins: { materials: 10 } }).some((e) => /تكلفة \+ هامش» فقط/.test(e)) && validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 0, costPlusMargins: { materials: 0 } }).length === 0)
ok('السقف لعقد cost_plus فقط، و≤ 0 = بلا سقف', validateContractTypeFields({ contractType: 'lump_sum', quantityTolerancePercent: 0, costPlusCeilingMinor: 1000 }).some((e) => /السقف التعاقدي يُدخل لعقد/.test(e)) && validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusCeilingMinor: 0 }).length === 0 && validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusCeilingMinor: -1 }).some((e) => /سقف.*غير صالح/.test(e)))
const zeros = { materials: 0, labor: 0, equipment: 0, subcontract: 0, other: 0 }
ok('القراءة: الفئة الغائبة 0 وغير cost_plus أصفار', JSON.stringify(projectCostPlusMargins({ contractType: 'cost_plus', costPlusMargins: { materials: 15 } })) === JSON.stringify({ ...zeros, materials: 15 }) && JSON.stringify(projectCostPlusMargins({ contractType: 'unit_rate', costPlusMargins: { materials: 15 } })) === JSON.stringify(zeros))
ok('القراءة: السقف الفعلي', projectCostPlusCeilingMinor({ contractType: 'cost_plus', costPlusCeilingMinor: 250_000 }) === 250_000 && projectCostPlusCeilingMinor({ contractType: 'cost_plus', costPlusCeilingMinor: 0 }) === null && projectCostPlusCeilingMinor({ contractType: 'lump_sum', costPlusCeilingMinor: 250_000 }) === null)
ok('هامش الفئة = التكلفة × النسبة بأقرب وحدة', costPlusMarkupMinor(1000, 15) === 150 && costPlusMarkupMinor(999, 33) === 330 && costPlusMarkupMinor(-1000, 10) === -100)
throws('حارس اللقطة: هامش خارج المدى', /بين 0 و200.*لقطة غير متطابقة/, () => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 300 } }] }))
throws('حارس اللقطة: سقف سالب', /سقف.*لقطة غير متطابقة/, () => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusCeilingMinor: -1 }] }))
ok('حارس اللقطة: القديم بلا حقول يمر', (() => { try { assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100 }] }); return true } catch { return false } })())

console.log('\n2️⃣ المحرك: المستخلص من التكاليف المؤهلة — والسقف — وIFRS 15')
const project = { contractType: 'cost_plus', costPlusMargins: { materials: 10, labor: 20 }, costPlusCeilingMinor: null }
const costs = [
  { id: 1, date: '2026-10-05T10:00:00', kind: 'materials', amountMinor: 100_000 },
  { id: 2, date: '2026-10-20T10:00:00', kind: 'labor', amountMinor: 50_000 },
  { id: 3, date: '2026-11-15T10:00:00', kind: 'labor', amountMinor: 30_000 },
  { id: 4, date: '2026-10-01T10:00:00', kind: 'materials', amountMinor: 20_000, nonBillable: true },
  { id: 5, date: '2026-12-01T10:00:00', kind: 'equipment', amountMinor: 9_000 },
]
const b = computeCostPlusBreakdown({ project, costs, extracts: [], asOfDate: '2026-11-30' })
ok('لكل فئة هامشها: مواد 110,000 وعمالة 96,000', b.categories.find((c) => c.kind === 'materials').billableMinor === 110_000 && b.categories.find((c) => c.kind === 'labor').billableMinor === 96_000 && b.billableMinor === 206_000)
ok('«غير قابل للفوترة» والأحدث من التاريخ مستبعدان', b.excludedNonBillableMinor === 20_000 && b.excludedLaterDatedMinor === 9_000 && JSON.stringify(b.costIds) === '[1,2,3]')
ok('السابق الصافي يُخصم (بعد الإشعار الدائن)', computeCostPlusBreakdown({ project, costs, extracts: [{ id: 7, totals: { grossMinor: 100_000 }, refundedMinor: 20_000 }], asOfDate: '2026-11-30' }).currentMinor === 126_000)
const capped = computeCostPlusBreakdown({ project: { ...project, costPlusCeilingMinor: 150_000 }, costs, extracts: [], asOfDate: '2026-11-30' })
ok('السقف يخفّض التراكمي ويُذكر مقداره', capped.capMinor === 150_000 && capped.capAppliedMinor === 56_000 && capped.cappedBillableMinor === 150_000 && capped.currentMinor === 150_000)
ok('رسالة «لا جديد» تفرّق: لا تكاليف / مستخلصة سابقاً / بلغ السقف', /لا تكاليف مؤهلة/.test(costPlusNothingToBillMessage(computeCostPlusBreakdown({ project, costs: [], extracts: [], asOfDate: '2026-11-30' }))) && /مستخلصة سابقاً/.test(costPlusNothingToBillMessage(computeCostPlusBreakdown({ project, costs, extracts: [{ id: 1, totals: { grossMinor: 206_000 } }], asOfDate: '2026-11-30' }))) && /السقف التعاقدي/.test(costPlusNothingToBillMessage(computeCostPlusBreakdown({ project: { ...project, costPlusCeilingMinor: 150_000 }, costs, extracts: [{ id: 1, totals: { grossMinor: 150_000 } }], asOfDate: '2026-11-30' }))))
const std = computeCostPlusBreakdown({ project: { contractType: 'unit_rate', costPlusMargins: { materials: 50 }, costPlusCeilingMinor: 1 }, costs, extracts: [], asOfDate: '2026-11-30' })
ok('غير cost_plus: بلا هامش وبلا سقف (لا تُقرأ هوامش محفوظة)', std.markupMinor === 0 && std.billableMinor === std.eligibleMinor && std.capMinor === null)
throws('تاريخ غير صالح يرمي', /تاريخ المستخلص غير صالح/, () => computeCostPlusBreakdown({ project, costs, extracts: [], asOfDate: 'bad' }))
throws('تكلفة بمبلغ غير آمن ترمي', /غير آمن/, () => computeCostPlusBreakdown({ project, costs: [{ ...costs[0], amountMinor: 1.5 }], extracts: [], asOfDate: '2026-11-30' }))
ok('IFRS 15: النسبة تكلفة-إلى-تكلفة (40٪ من 450k، تُقصّ عند 100، وبلا موازنة null)', costPlusProgressPercent(b, 450_000) === 40 && costPlusProgressPercent(b, 90_000) === 100 && costPlusProgressPercent(b, 0) === null)
ok('IFRS 15: الإيراد المعترف به = المؤهلة × (1+هامش) حين الموازنة بنفس النسبة', costPlusRecognizedRevenueMinor(b, { materials: 250_000, labor: 200_000 }) === 206_000 && costPlusRecognizedRevenueMinor(b, {}) === null)
const pos = contractPosition({ project: { contractType: 'cost_plus', revenueRecognition: 'over_time', actualHandoverDate: null, contractEffectiveMinor: 500_000 }, billedNetMinor: 206_000, extractsCount: 1 })
ok('مركز العقد: متوافق بلا أصل/التزام وملاحظة التكلفة-إلى-التكلفة', pos.status === 'aligned' && pos.recognizedRevenueMinor === 206_000 && pos.contractAssetMinor === 0 && pos.contractLiabilityMinor === 0 && /التكلفة-إلى-التكلفة/.test(pos.note))
ok('مركز العقد لغير cost_plus لا يحمل الملاحظة', !/التكلفة-إلى-التكلفة/.test(contractPosition({ project: { revenueRecognition: 'over_time', actualHandoverDate: null, contractEffectiveMinor: 500_000 }, billedNetMinor: 206_000, extractsCount: 1 }).note))

console.log('\n3️⃣ المستودع: الإصدار والتعديل والعلم والقفل')
let seq = 0
const setup = (extra = {}) => {
  seq += 1
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `جهة ${seq}`, phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)
  const project = S().addProject({ nameAr: `مشروع ${seq}`, clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 500_000, retentionPercent: 0, startDate: '2026-01-01', notes: '', contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 10, labor: 20 }, costPlusCeilingMinor: null, ...extra })
  const supplier = S().suppliers.at(-1) ?? S().addSupplier({ ...EMPTY_EXTENDED, nameAr: `مورد ${seq}`, phone: '', notes: '' })
  return { project, supplierId: (S().suppliers.at(-1) ?? supplier).id }
}
const cost = (projectId, amountMinor, kind, supplierId, date = '2026-10-05') => S().addProjectCost({ projectId, kind, amountMinor, payment: 'credit', supplierId, description: `${kind}`, date })
const today10 = () => todayLocalIso()
const cp = (projectId, extra = {}) => S().addProjectExtract({ projectId, description: 'مستخلص تكلفة + هامش', payment: 'credit', vatPercent: 0, costPlus: true, ...extra })
throws('الإنشاء: هامش فئة 300 مرفوض', /بين 0 و200/, () => setup({ costPlusMargins: { materials: 300 } }))
throws('الإنشاء: هامش فئة لقياسي مرفوض', /تكلفة \+ هامش» فقط/, () => setup({ contractType: 'unit_rate', costPlusMargins: { materials: 10 } }))
throws('الإنشاء: هامش كميات مع cost_plus مرفوض', /لا يُسعَّر بالكميات/, () => setup({ quantityTolerancePercent: 5 }))
const a = setup()
ok('الإنشاء: cost_plus يُحفظ بهوامشه وبلا سقف', S().projects.find((p) => p.id === a.project.id)?.contractType === 'cost_plus' && S().projects.find((p) => p.id === a.project.id)?.costPlusCeilingMinor === null)
cost(a.project.id, 100_000, 'materials', a.supplierId)
cost(a.project.id, 50_000, 'labor', a.supplierId)
throws('المستخلص: بلا علم costPlus مرفوض', /costPlus/, () => S().addProjectExtract({ projectId: a.project.id, description: 'x', grossMinor: 123, payment: 'credit', vatPercent: 0 }))
throws('المستخلص: بعلم costPlus ومبلغ مرفوض', /لا تدخل مبلغاً أو بنوداً/, () => cp(a.project.id, { grossMinor: 123 }))
const ex1 = cp(a.project.id)
ok('المستخلص = مواد 100k×1.1 + عمالة 50k×1.2 = 170,000 ويُرحّل 4107/1104', ex1.totals.grossMinor === 170_000 && ex1.lines === undefined && S().journal.find((e) => e.id === ex1.journalEntryId)?.lines.find((l) => l.accountCode === '4107')?.credit === 170_000 && S().journal.find((e) => e.id === ex1.journalEntryId)?.lines.find((l) => l.accountCode === '1104')?.debit === 170_000)
ok('دليل المستخلص يُحفظ: الفئات والمعرفات والتاريخ', ex1.costPlus?.version === 1 && ex1.costPlus.eligibleMinor === 150_000 && ex1.costPlus.markupMinor === 20_000 && ex1.costPlus.currentMinor === 170_000 && ex1.costPlus.costIds.length === 2 && ex1.costPlus.asOfDate === today10())
throws('بلا تكاليف جديدة: قيمة صفر مرفوضة برسالة السبب', /مستخلصة سابقاً/, () => cp(a.project.id))
throws('التعديل: تغيير الهامش بعد المستخلص مرفوض', /لا يتغير نوع العقد ولا هوامش/, () => S().updateProject(a.project.id, { costPlusMargins: { materials: 12, labor: 20 } }))
throws('التعديل: تغيير السقف بعد المستخلص مرفوض', /لا يتغير نوع العقد ولا هوامش/, () => S().updateProject(a.project.id, { costPlusCeilingMinor: 900_000 }))
throws('التعديل: تغيير النوع بعد المستخلص مرفوض', /لا يتغير نوع العقد ولا هوامش/, () => S().updateProject(a.project.id, { contractType: 'unit_rate', costPlusMargins: null, costPlusCeilingMinor: null }))
ok('التعديل: نفس الهوامش بترتيب مختلف أو بصفر صريح ليس تغييراً', (() => { try { S().updateProject(a.project.id, { costPlusMargins: { labor: 20, materials: 10, equipment: 0 } }); return true } catch { return false } })())
throws('العلم: بند داخل مستخلص لا يُغيَّر', /دخل في مستخلص تكلفة \+ هامش صادر/, () => S().setProjectCostNonBillable(ex1.costPlus.costIds[0], true))
const c2 = cost(a.project.id, 40_000, 'labor', a.supplierId, today10())
S().setProjectCostNonBillable(c2.id, true)
throws('العلم موسوم: لا يدخل الحساب ⇒ لا جديد', /مستخلصة سابقاً/, () => cp(a.project.id))
const profit = S().getProjectProfit(a.project.id)
ok('العلم: التكلفة تبقى في 5110 والربحية', S().journal.find((e) => e.id === c2.journalEntryId)?.lines.find((l) => l.accountCode === '5110')?.debit === 40_000 && profit.costsMinor >= 190_000)
S().setProjectCostNonBillable(c2.id, false)
const ex2 = cp(a.project.id)
ok('فك العلم يعيد البند للفوترة: 40k×1.2 = 48,000', ex2.totals.grossMinor === 48_000 && ex2.costPlus.priorClaimedMinor === 170_000 && ex2.costPlus.currentMinor === 48_000)
throws('التعديل: مستخلص cost_plus بلا علم costPlus مرفوض', /costPlus/, () => S().editProjectExtract({ extractId: ex2.id, vatPercent: 0, payment: 'credit', description: 'x', reason: 'y' }))
cost(a.project.id, 25_000, 'materials', a.supplierId, today10())
const edited = S().editProjectExtract({ extractId: ex2.id, vatPercent: 0, payment: 'credit', description: 'تعديل', reason: 'تكلفة فاتت', costPlus: true })
ok('التعديل: يُعاد احتسابه (يستثني نفسه) = 48,000 + 27,500 ويُعكس القيد الأصلي', edited.totals.grossMinor === 75_500 && edited.costPlus.priorClaimedMinor === 170_000 && S().journal.find((e) => e.id === ex2.journalEntryId)?.reversedByEntryId === edited.editReversalEntryId)
const cap = setup({ costPlusMargins: { materials: 0 }, costPlusCeilingMinor: 120_000 })
cost(cap.project.id, 150_000, 'materials', cap.supplierId)
const cappedEx = cp(cap.project.id)
ok('السقف: 150,000 تُخفَّض إلى 120,000 ويُذكر المقدار', cappedEx.totals.grossMinor === 120_000 && cappedEx.costPlus.capAppliedMinor === 30_000 && cappedEx.costPlus.capMinor === 120_000)
throws('بعد بلوغ السقف: لا مستخلص دون تسوية/إشعار', /السقف التعاقدي/, () => cp(cap.project.id))
/* 1.0.79 — رفع السقف بأمر تغيير معتمد (cap: مستخلص 120,000 من تكاليف 150,000 بسقف 120,000) */
const capOrder = S().addChangeOrder({ projectId: cap.project.id, titleAr: 'رفع السقف التعاقدي', amountMinor: 0, ceilingChangeToMinor: 200_000 })
ok('أمر السقف: مسودة بمبلغ صفر تُثبت السقف القديم (120,000 → 200,000) ولا تُطبَّق', capOrder.status === 'draft' && capOrder.amountMinor === 0 && capOrder.ceilingChange?.fromMinor === 120_000 && capOrder.ceilingChange?.toMinor === 200_000 && S().projects.find((p) => p.id === cap.project.id)?.costPlusCeilingMinor === 120_000)
throws('أمر السقف: المسودة لا تفتح المستخلص', /السقف التعاقدي/, () => cp(cap.project.id))
throws('أمر السقف: مبلغ غير صفر مرفوض', /لا يغيّر قيمة العقد/, () => S().addChangeOrder({ projectId: cap.project.id, titleAr: 'سقف', amountMinor: 5, ceilingChangeToMinor: 200_000 }))
throws('أمر السقف: السقف المطابق للحالي مرفوض', /يطابق السقف الحالي/, () => S().addChangeOrder({ projectId: cap.project.id, titleAr: 'سقف', amountMinor: 0, ceilingChangeToMinor: 120_000 }))
throws('أمر السقف: أمر بلا مبلغ وبلا سقف مرفوض (قيمة صفر)', /لا تكون صفراً/, () => S().addChangeOrder({ projectId: cap.project.id, titleAr: 'لا شيء', amountMinor: 0 }))
const lowOrder = S().addChangeOrder({ projectId: cap.project.id, titleAr: 'خفض', amountMinor: 0, ceilingChangeToMinor: 100_000 })
throws('أمر السقف: الهبوط تحت المُفوتر (1,000 < 1,200) مرفوض عند الاعتماد', /أقل من المستخلصات والفواتير التراكمية/, () => S().setChangeOrderStatus(lowOrder.id, 'approved'))
ok('أمر السقف: الرفض لا يُطبِّق شيئاً — السقف 120,000 والأمر يبقى مسودة', S().projects.find((p) => p.id === cap.project.id)?.costPlusCeilingMinor === 120_000 && S().changeOrders.find((o) => o.id === lowOrder.id)?.status === 'draft')
throws('أمر السقف: لا يُعلَّم مُستخلَصاً', /لا يُستخلَص/, () => S().setChangeOrderStatus(capOrder.id, 'invoiced'))
const capContractValueBefore = S().projects.find((p) => p.id === cap.project.id).contractValueMinor
S().setChangeOrderStatus(capOrder.id, 'approved')
ok('أمر السقف: الاعتماد يطبّق 200,000 على المشروع وقيمة العقد الفعلية كما هي', S().projects.find((p) => p.id === cap.project.id)?.costPlusCeilingMinor === 200_000 && S().changeOrders.find((o) => o.id === capOrder.id)?.status === 'approved' && effectiveContractValue(capContractValueBefore, S().changeOrders.filter((o) => o.projectId === cap.project.id)) === capContractValueBefore)
const afterRaise = cp(cap.project.id)
ok('أمر السقف: المستخلص التالي = 150,000 − 120,000 = 30,000 بسقف 200,000', afterRaise.totals.grossMinor === 30_000 && afterRaise.costPlus.capMinor === 200_000 && afterRaise.costPlus.priorClaimedMinor === 120_000)
throws('أمر السقف: أمر متقادم بعد تغيّر السقف مرفوض', /تغيّر السقف منذ إنشاء/, (() => { const stale = S().addChangeOrder({ projectId: cap.project.id, titleAr: 'قديم', amountMinor: 0, ceilingChangeToMinor: 300_000 }); const other = S().addChangeOrder({ projectId: cap.project.id, titleAr: 'آخر', amountMinor: 0, ceilingChangeToMinor: 250_000 }); S().setChangeOrderStatus(other.id, 'approved'); return () => S().setChangeOrderStatus(stale.id, 'approved') })())
throws('أمر السقف: التعديل المباشر يبقى مرفوضاً ويوجّه إلى الأمر', /ارفع السقف بأمر تغيير/, () => S().updateProject(cap.project.id, { costPlusCeilingMinor: 400_000 }))
const capFinal = setup({ costPlusMargins: { materials: 0 }, costPlusCeilingMinor: 80_000 })
cost(capFinal.project.id, 90_000, 'materials', capFinal.supplierId)
const finalEx = cp(capFinal.project.id, { isFinal: true })
ok('الختامي بعقد cost_plus لا يشترط مساواة الإجمالي بقيمة العقد التقديرية', finalEx.isFinal === true && finalEx.totals.grossMinor === 80_000 && S().projects.find((p) => p.id === capFinal.project.id).contractValueMinor === 500_000)
const stdP = setup({ contractType: 'unit_rate', costPlusMargins: null, costPlusCeilingMinor: null })
throws('قياسي: علم costPlus مرفوض', /ليس عقد «تكلفة \+ هامش»/, () => cp(stdP.project.id))
const stdEx = S().addProjectExtract({ projectId: stdP.project.id, description: 'مبلغ', grossMinor: 1000, payment: 'credit', vatPercent: 0 })
ok('قياسي: المبلغ يمرّ بلا دليل cost_plus', stdEx.totals.grossMinor === 1000 && stdEx.costPlus === undefined)


console.log('\n4️⃣ الواجهة: اللوحات والعلم والطباعة وبطاقة التقرير')
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const pagesSrc = read('../src/ui/pages/ContractingPages.tsx'), fieldsSrc = read('../src/ui/contracting/CostPlusContractFields.tsx'), panelSrc = read('../src/ui/contracting/CostPlusExtractPanel.tsx'), printSrc = read('../src/ui/print/printExtract.ts'), reportsSrc = read('../src/ui/pages/ContractingReportsPage.tsx'), wizardSrc = read('../src/ui/windows/ExtractWizardWindowView.tsx')
ok('حقول cost_plus في نموذجي الإنشاء والتعديل فقط عند اختيار النوع', /contractType === 'cost_plus' && \(\s*<CostPlusContractFields anchorPrefix="project"/.test(pagesSrc) && /epContractType === 'cost_plus' && \(\s*<CostPlusContractFields anchorPrefix="project-edit"/.test(pagesSrc) && /data-project-cost-plus-panel/.test(fieldsSrc) && /data-project-cost-plus-margin=\{kind\}/.test(fieldsSrc) && /data-project-cost-plus-ceiling/.test(fieldsSrc))
ok('هامش الكميات يُعطَّل لـ cost_plus في النموذجين', (pagesSrc.match(/disabled=\{contractType === 'lump_sum' \|\| contractType === 'cost_plus'\}/g) ?? []).length === 1 && (pagesSrc.match(/disabled=\{epContractType === 'lump_sum' \|\| epContractType === 'cost_plus'\}/g) ?? []).length === 1)
ok('أمر السقف في الواجهة: زر البطاقة ونوع «سقف» في أمر التغيير وتمرير السقف للمخزن', /data-project-cost-plus-ceiling-raise/.test(pagesSrc) && /<option value="ceiling">/.test(pagesSrc) && /ceilingChangeToMinor: toMinor\(coCeiling, cur\.decimals\)/.test(pagesSrc) && /data-extract-cost-plus-cap-reached/.test(panelSrc))
ok('مسار الإنشاء والتعديل يحفظان الهوامش والسقف لنوع cost_plus فقط', (pagesSrc.match(/costPlusMargins: (epContractType|contractType) === 'cost_plus' \? parseCostPlusMarginsInput\(/g) ?? []).length === 2 && (pagesSrc.match(/costPlusCeilingMinor: (epContractType|contractType) === 'cost_plus' && (epCostPlusCeiling|costPlusCeiling)\.trim\(\) \? toMinor\(/g) ?? []).length === 2)
ok('المستخلص: الوضع cost_plus يُشتق من نوع المشروع في مساري الإنشاء والتعديل', /projectContractType\(project\) === 'cost_plus' \? 'cost_plus'/.test(pagesSrc) && /ex\.costPlus \? 'cost_plus' : hasLines/.test(pagesSrc) && /if \(ex\.costPlus\) \{\s*\/\/ البند 2/.test(pagesSrc))
ok('المستخلص: اللوحة بدل المبلغ/BOQ والعلم يُرسل والقيمة من اللوحة', (pagesSrc.match(/<CostPlusExtractPanel preview=\{exCostPlus\}/g) ?? []).length === 2 && (pagesSrc.match(/costPlus: exMode === 'cost_plus' \? true : undefined/g) ?? []).length === 3 && (pagesSrc.match(/exMode === 'cost_plus' \? Math\.max\(0, exCostPlus\.breakdown\?\.currentMinor \?\? 0\)/g) ?? []).length === 2)
ok('لوحة المستخلص: الفئات والسقف والسابق والحالي والمستبعد وتحذير الصفر', /data-extract-cost-plus-row=\{row\.kind\}/.test(panelSrc) && /data-extract-cost-plus-cap/.test(panelSrc) && /data-extract-cost-plus-prior/.test(panelSrc) && /data-extract-cost-plus-current/.test(panelSrc) && /data-extract-cost-plus-excluded/.test(panelSrc) && /data-extract-cost-plus-nothing/.test(panelSrc) && /costPlusProgressPercent\(b, preview\.budgetTotal\)/.test(panelSrc))
ok('العلم «غير قابل للفوترة» في نافذة المشروع ومصفوفة المصروفات', /data-project-cost-non-billable=\{c\.id\}/.test(pagesSrc) && /data-project-expense-non-billable=\{c\.id\}/.test(pagesSrc) && (pagesSrc.match(/setProjectCostNonBillable\(c\.id, c\.nonBillable !== true\)/g) ?? []).length === 2)
ok('الطباعة: جدول الفئات بدل BOQ في الإصدارين والسقف في خانة العقد', /renderCostPlusTable\(args\.costPlus\)/.test(printSrc) && /args\.costPlus \? renderCostPlusTable/.test(printSrc) && /سقف تعاقدي/.test(pagesSrc) && /data-extract-view-cost-plus/.test(pagesSrc))
ok('بطاقة التقرير: صفوف العقد على الشاشة وفي الطباعة', /data-project-cost-plus-report/.test(reportsSrc) && /costPlusRows\(selected\.project\)\.map/.test(reportsSrc) && /projectContractType\(project\) === 'cost_plus' \? costPlusRows\(project\) : \[\]/.test(reportsSrc) && /\.\.\.finalAccountRows\(c, selected\.project\)/.test(reportsSrc))
ok('المعالج السريع يستثني عقود cost_plus ويشرح السبب', /projectContractType\(p\) !== 'cost_plus'/.test(wizardSrc) && /عقد التكلفة \+ هامش يُستخلص من صفحة المستخلصات/.test(wizardSrc))
const cpBlock = { asOfDate: '2026-11-30', rows: [{ label: 'مواد وخامات', costsCount: 2, eligible: '1,000.00 ر.س', markupPercent: 10, markup: '100.00 ر.س', billable: '1,100.00 ر.س' }], eligibleTotal: '1,000.00 ر.س', markupTotal: '100.00 ر.س', cap: '1,000.00 ر.س', capApplied: '100.00 ر.س', cumulative: '1,000.00 ر.س', priorClaimed: '0.00 ر.س' }
const html = renderExtractHtml({ shopName: 'منشأة', extractNumber: 'EX-1', dateIso: '2026-11-30', projectName: 'مشروع', projectCode: 'P-1', clientName: 'جهة', contractValue: 'سقف تعاقدي 1,000.00 ر.س', description: '', previousGross: '0.00', currentGross: '1,000.00', cumulativeGross: '1,000.00', progressPercent: 100, vat: '', retention: '', retentionPercent: 0, advanceRecovery: '', due: '1,000.00', payment: 'credit', currencySymbol: 'ر.س', costPlus: cpBlock })
ok('طباعة المستخلص: جدول الفئات والسقف والمستخلصات السابقة بلا NaN/undefined', /بنود التكلفة المستخلصة/.test(html) && /مواد وخامات/.test(html) && /بعد السقف/.test(html) && /المستخلصات السابقة الصافية/.test(html) && /فئات تكلفة/.test(html) && !/NaN|undefined/.test(html))

console.log('\n5️⃣ الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
