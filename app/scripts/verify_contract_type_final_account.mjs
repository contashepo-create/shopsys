/**
 * verify_contract_type_final_account.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * سد فجوات المقاولات (2026-12-07) — نوع العقد وهامش إعادة القياس والحساب الختامي:
 * 1) نوع العقد: القياسي (إعادة قياس) يُستخلص بالكميات بسعر العقد ويُسمح بتجاوز كميات العقد حتى
 *    quantityTolerancePercent دون أمر تغيير (فوقه يلزم أمر)؛ المقطوعي بالنسب فقط ولا أوامر كمية
 *    له؛ المقطوعي لا يحمل هامشاً. غياب النوع = قياسي (السلوك التاريخي).
 * 2) محرك الكميات والمستودع يطبّقان الهامش نفسه على سقف الكمية وسقف القيمة، والرسالة تذكر الهامش.
 * 3) الحساب الختامي قراءة من المستخلصات الصافية: الفعلي × المنفَّذ × غير المنفَّذ/الزائد بأربع حالات،
 *    ويظهر في بطاقة التقرير وطباعتها.
 * 4) حارس اللقطة يرفض مقطوعياً بهامش كمية أو هامشاً خارج المدى.
 * 5) الواجهة: لوح الزيادة وأمر التغيير بخطوة واحدة في الحصر والمستخلص؛ المعاينة تحمل الهامش.
 * 6) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_contract_type_final_account.mjs
 */
import { readFileSync } from 'node:fs'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true }, companySetup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { CONTRACT_TYPE_LABELS, QUANTITY_TOLERANCE_MAX_PERCENT, FINAL_ACCOUNT_STATUS_LABELS, validateContractTypeFields, projectContractType, projectQuantityTolerancePercent, quantityCeilingMilli, effectiveContractValue, finalAccountStatement, projectReportCard, assertProjectContractFieldsSafe } = await import('../src/core/contracting.ts')
const { computeQuantityExtractLines } = await import('../src/core/projectExtractQuantity.ts')
const { quantityDraftPreview } = await import('../src/ui/contracting/extractQuantityDraft.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = (name, re, fn) => { try { fn(); ok(name, false, 'لم يرمِ') } catch (e) { ok(name, re.test(e.message), e.message) } }

console.log('1️⃣ النواة: نوع العقد وهامش الكميات')
ok('القياسي بهامش 15 صالح', validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 15 }).length === 0)
ok('المقطوعي لا يحمل هامشاً', validateContractTypeFields({ contractType: 'lump_sum', quantityTolerancePercent: 10 }).some((e) => /مقطوعي/.test(e)))
ok('الهامش محدود 0–50 صحيحاً', validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: QUANTITY_TOLERANCE_MAX_PERCENT + 1 }).length > 0 && validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 1.5 }).length > 0)
ok('النوع المجهول مرفوض', validateContractTypeFields({ contractType: 'cost_plus' }).some((e) => /نوع العقد غير معروف/.test(e)))
ok('غياب النوع = قياسي', projectContractType({}) === 'unit_rate' && projectContractType({ contractType: null }) === 'unit_rate' && CONTRACT_TYPE_LABELS.unit_rate.includes('قياسي'))
ok('هامش المقطوعي صفر دائماً', projectQuantityTolerancePercent({ contractType: 'lump_sum', quantityTolerancePercent: 15 }) === 0 && projectQuantityTolerancePercent({ quantityTolerancePercent: 15 }) === 15 && projectQuantityTolerancePercent({}) === 0)
ok('السقف بالملّي = الكمية × (1 + الهامش)', quantityCeilingMilli(1000, 15) === 1_150_000 && quantityCeilingMilli(1000, 0) === 1_000_000)
const items = [{ id: 1, projectId: 1, code: '1', descriptionAr: 'دهانات', unit: 'م2', qty: 1000, unitPriceMinor: 50, progressPercent: 0 }]
ok('بلا هامش: 1000 تمر', computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1000 }], items, []).grossMinor === 50_000)
throws('بلا هامش: 1000.001 ترفض', /تتجاوز كمية العقد — أصدر/, () => computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1000.001 }], items, []))
ok('بهامش 15٪: 1150 تمر بقيمة 57,500', computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1150 }], items, [], false, 15).grossMinor === 57_500)
throws('بهامش 15٪: 1150.001 ترفض بذكر الهامش', /مع هامش 15٪/, () => computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1150.001 }], items, [], false, 15))
ok('معاينة الواجهة تحمل الهامش', quantityDraftPreview(items, [], { 1: '1150' }, 'cumulative', false, 15).grossMinor === 57_500 && /تتجاوز/.test(quantityDraftPreview(items, [], { 1: '1150' }, 'cumulative', false, 0).error))
throws('حارس اللقطة: مقطوعي بهامش كمية', /مقطوعي.*لقطة غير متطابقة/, () => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, contractType: 'lump_sum', quantityTolerancePercent: 10 }] }))
throws('حارس اللقطة: هامش خارج المدى', /بين 0 و50.*لقطة غير متطابقة/, () => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, quantityTolerancePercent: 80 }] }))
ok('حارس اللقطة: القديم بلا حقول يمر', (() => { try { assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100 }] }); return true } catch { return false } })())

console.log('\n2️⃣ الحساب الختامي — الحالات الأربع')
const fa = (o, e, x) => finalAccountStatement({ contractOriginalMinor: o, contractEffectiveMinor: e, executedNetMinor: x, retentionHeldMinor: 0, retentionReleasedMinor: 0, advancesRemainingMinor: 0 })
ok('لم يُستخلص بعد', fa(100, 100, 0).status === 'not_started' && fa(100, 100, 0).unexecutedMinor === 100)
ok('مطابق', fa(100, 100, 100).status === 'balanced' && fa(100, 100, 100).executedPercent === 100)
ok('دون العقد: غير المنفَّذ = الفرق وأوامر التغيير = الفعلي − الأصلي', fa(100, 120, 90).status === 'under_executed' && fa(100, 120, 90).unexecutedMinor === 30 && fa(100, 120, 90).changeOrdersMinor === 20 && fa(100, 120, 90).executedPercent === 75)
ok('فوق العقد: الزائد يظهر ويلزم أمر تغيير', fa(100, 100, 110).status === 'over_executed' && fa(100, 100, 110).overExecutedMinor === 10 && /أمر تغيير/.test(FINAL_ACCOUNT_STATUS_LABELS.over_executed))
ok('عقد صفر لا يقسم على صفر', fa(0, 0, 0).executedPercent === 0)

console.log('\n3️⃣ المستودع: الحفظ والتحقق والسقف وأوامر التغيير')
let seq = 0
const setup = (extra = {}, qty = 1000, price = 50) => {
  seq += 1
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `جهة ${seq}`, phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)
  const project = S().addProject({ nameAr: `مشروع ${seq}`, clientId: customer.id, clientName: customer.nameAr, contractValueMinor: qty * price, retentionPercent: 0, startDate: '2026-01-01', notes: '', ...extra })
  const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'دهانات', unit: 'م2', qty, unitPriceMinor: price })
  return { project, boq }
}
const measured = (projectId, boqId, q) => S().addProjectExtract({ projectId, description: 'حصر', payment: 'credit', vatPercent: 0, extractQtyLines: [{ boqItemId: boqId, cumulativeQty: q }] })
throws('الإنشاء: مقطوعي بهامش مرفوض', /مقطوعي/, () => S().addProject({ nameAr: 'x', clientName: 'y', contractValueMinor: 1000, retentionPercent: 0, startDate: '2026-01-01', notes: '', contractType: 'lump_sum', quantityTolerancePercent: 10 }))
const a = setup({ contractType: 'unit_rate', quantityTolerancePercent: 15 })
ok('الإنشاء: القياسي يُحفظ بنوعه وهامشه', S().projects.find((p) => p.id === a.project.id).contractType === 'unit_rate' && S().projects.find((p) => p.id === a.project.id).quantityTolerancePercent === 15)
throws('التعديل: مقطوعي بهامش مرفوض', /مقطوعي/, () => S().updateProject(a.project.id, { contractType: 'lump_sum' }))
ok('التعديل: مقطوعي بلا هامش مقبول', S().updateProject(a.project.id, { contractType: 'lump_sum', quantityTolerancePercent: 0 }).contractType === 'lump_sum')
S().updateProject(a.project.id, { contractType: 'unit_rate', quantityTolerancePercent: 15 })
ok('المستخلص: 1150 على 1000 بهامش 15٪ تمر', measured(a.project.id, a.boq.id, 1150).totals.grossMinor === 57_500)
const b = setup({}, 1000, 50)
throws('المستخلص: بلا هامش 1150 ترفض برسالة السقف', /تتجاوز كمية العقد — أصدر/, () => measured(b.project.id, b.boq.id, 1150))
ok('المستخلص: بلا هامش 1000 تمر', measured(b.project.id, b.boq.id, 1000).totals.grossMinor === 50_000)
const c = setup({ contractType: 'unit_rate', quantityTolerancePercent: 10 }, 1000, 50)
measured(c.project.id, c.boq.id, 1100)
throws('سقف القيمة يتسع بالهامش فقط: فوقه يرفض بذكر الهامش', /مع هامش 10٪/, () => S().addProjectExtract({ projectId: c.project.id, description: 'إضافي', grossMinor: 10_000, payment: 'credit', vatPercent: 0 }))
const lump = setup({ contractType: 'lump_sum' }, 10, 100)
throws('المقطوعي: 11 على 10 ترفض (لا هامش)', /تتجاوز كمية العقد — أصدر/, () => measured(lump.project.id, lump.boq.id, 11))
ok('المقطوعي: 10 على 10 تمر', measured(lump.project.id, lump.boq.id, 10).totals.grossMinor === 1000)
throws('المقطوعي: أمر تغيير كمية مرفوض', /مقطوعي/, () => S().addChangeOrder({ projectId: lump.project.id, titleAr: 'زيادة', amountMinor: 1000, quantityChange: { originalBoqItemId: lump.boq.id, qty: 10 } }))
ok('المقطوعي: أمر تغيير بالقيمة لنطاق مسموح', S().addChangeOrder({ projectId: lump.project.id, titleAr: 'نطاق إضافي', amountMinor: 1000 }).status === 'draft')
const d = setup()
const order = S().addChangeOrder({ projectId: d.project.id, titleAr: 'زيادة كمية البند 1', amountMinor: 10_000, quantityChange: { originalBoqItemId: d.boq.id, qty: 200 } })
S().setChangeOrderStatus(order.id, 'approved')
const slice = S().boqItems.find((row) => row.quantityChange?.orderId === order.id)
ok('القياسي: أمر الكمية يُنشئ شريحة بسعر البند ويرفع العقد الفعلي', !!slice && slice.qty === 200 && slice.unitPriceMinor === 50 && effectiveContractValue(d.project.contractValueMinor, S().changeOrders.filter((o) => o.projectId === d.project.id)) === 60_000)
ok('القياسي: الشريحة تُستخلص بكامل كميتها', measured(d.project.id, d.boq.id, 1000).totals.grossMinor === 50_000 && measured(d.project.id, slice.id, 200).totals.grossMinor === 10_000)
const dCard = projectReportCard(S().projects.find((p) => p.id === d.project.id), S().projectExtracts.filter((e) => e.projectId === d.project.id).map((e) => ({ grossMinor: e.totals.grossMinor, vatMinor: 0, retentionMinor: 0, date: e.date })), [], 0, S().changeOrders.filter((o) => o.projectId === d.project.id), [])
ok('بطاقة التقرير: الحساب الختامي مطابق للعقد الفعلي والمنفَّذ', dCard.finalAccount.contractEffectiveMinor === 60_000 && dCard.finalAccount.executedNetMinor === 60_000 && dCard.finalAccount.status === 'balanced' && dCard.finalAccount.changeOrdersMinor === 10_000 && dCard.finalAccount.executedNetMinor === dCard.extractedMinor)
const e2 = setup()
measured(e2.project.id, e2.boq.id, 800)
const eCard = projectReportCard(S().projects.find((p) => p.id === e2.project.id), S().projectExtracts.filter((x) => x.projectId === e2.project.id).map((x) => ({ grossMinor: x.totals.grossMinor, vatMinor: 0, retentionMinor: 0, date: x.date })), [], 0, [], [])
ok('بطاقة التقرير: نقص الكميات يظهر «غير المنفَّذ»', eCard.finalAccount.unexecutedMinor === 10_000 && eCard.finalAccount.executedPercent === 80 && eCard.finalAccount.status === 'under_executed')

console.log('\n4️⃣ الواجهة: لوح الزيادة وأمر التغيير بخطوة واحدة والحساب الختامي في البطاقة')
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const surveysSrc = read('../src/ui/pages/ProjectSurveysPage.tsx'), extractsSrc = read('../src/ui/pages/ContractingPages.tsx'), reportsSrc = read('../src/ui/pages/ContractingReportsPage.tsx'), panelSrc = read('../src/ui/contracting/QuantityExcessPanel.tsx'), editorSrc = read('../src/ui/contracting/ExtractQuantityEditor.tsx')
ok('لوح الزيادة مستخدم في الحصر والمستخلص', /QuantityExcessPanel/.test(surveysSrc) && /QuantityExcessPanel/.test(extractsSrc))
ok('اللوح ينشئ ويعتمد تحت قفل الالتزام', /withProjectExtractCommit\(/.test(panelSrc) && /addChangeOrder\(/.test(panelSrc) && /setChangeOrderStatus\(.*'approved'\)/.test(panelSrc))
ok('الحصر يحدّث بصمة الالتزام بعد الأمر', /setBasis\(projectExtractFingerprint/.test(surveysSrc))
ok('المحرر يحمل الهامش ويحسب المتبقي من السقف', /tolerancePercent/.test(editorSrc) && /quantityCeilingMilli\(item\.qty, tolerancePercent \?\? 0\)/.test(editorSrc))
ok('المستخلص يحمّل كميات الحصر جاهزة ونوع العقد يحدد نمط الإدخال', /quantityExtractBasis\(item, pExtracts\)\.previousQty/.test(extractsSrc) && /projectContractType\(project\) === 'lump_sum' \? 'percent' : 'quantity'/.test(extractsSrc))
ok('بطاقة التقرير تعرض الحساب الختامي وفي الطباعة', /data-project-final-account/.test(reportsSrc) && /FINAL_ACCOUNT_STATUS_LABELS\[selected\.card\.finalAccount\.status\]/.test(reportsSrc) && /finalAccountRows\(c, selected\.project\)/.test(reportsSrc))
ok('نموذجا المشروع يعرضان نوع العقد والهامش', /data-project-contract-type/.test(extractsSrc) && /data-project-edit-contract-type/.test(extractsSrc) && /data-project-quantity-tolerance/.test(extractsSrc) && /data-project-edit-quantity-tolerance/.test(extractsSrc))
ok('فاتورة ضريبية (توثيق) من بطاقة المستخلص', /data-extract-tax-invoice/.test(extractsSrc) && /projectBilling: 'documentation', docExtractIds: \[viewingExtract\.id\]/.test(extractsSrc))

console.log('\n5️⃣ الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
