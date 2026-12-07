/**
 * verify_project_contract_position.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * البند 5 من خطة المالك (IFRS 15 + العقد الشامل للضريبة):
 * 1) فكّ الضريبة الشاملة: الصافي = الإجمالي × 100 ÷ (100 + النسبة)؛ والسالب/النسبة خارج النطاق تُرفض.
 * 2) المستودع: مشروع ببنود شاملة يُخزَّن صافياً مع الشاملة ونسبتها؛ والصافي غير المفكوك أو الشاملة
 *    التي لا تساوي مجموع البنود تُرفض ولا تُكتب؛ وتعديل سعر بند يعيد الفكّ للصافي والشاملة معاً.
 * 3) أساس الاعتراف (IFRS 15) يُختار بدليل من العقد: بلا أساس تُحجب أرقام مركز العقد؛ «على مدى الزمن»
 *    = الإيراد المعترف به هو المفوتر الصافي؛ «نقطة زمنية» قبل التسليم = المفوتر التزام عقد وبعده
 *    أصل/التزام بالفرق عن قيمة العقد الفعلية (بعد أوامر التغيير).
 * 4) بطاقة تقرير المشروع تحمل المركز من قيود المستخلصات الفعلية (الصافي بعد الإشعارات).
 * 5) حارس اللقطة: دمج/استعادة لقطة بشاملة لا تطابق صافيها أو أساس بلا دليل ⇒ رفض كامل.
 * 6) المطبوع (بيان المشروع) يُظهر الشاملة ونسبتها والأساس بدليله، وينبّه حين لا أساس.
 * 7) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_project_contract_position.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore } = await import('../src/data/repo.ts')
const { netFromInclusiveVat, contractPosition, projectReportCard, validateRevenueRecognition, assertProjectContractFieldsSafe, REVENUE_RECOGNITION_LABELS } = await import('../src/core/contracting.ts')
const { renderProjectHtml } = await import('../src/ui/print/printProject.ts')
const { assertJournalSnapshotSafe } = await import('../src/core/ledgerSnapshotGuard.ts')
const { mergeConcurrentSnapshots } = await import('../src/data/persistentStorage.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = (name, fn, part) => {
  const before = JSON.stringify([S().projects, S().boqItems])
  try { fn(); fail++; console.log(`  ❌ ${name} (لم يرمِ)`) }
  catch (e) { const good = !part || (part instanceof RegExp ? part.test(String(e.message)) : String(e.message).includes(part)); const atomic = JSON.stringify([S().projects, S().boqItems]) === before; good && atomic ? (pass++, console.log(`  ✅ ${name}`)) : (fail++, console.log(`  ❌ ${name} — ${good ? 'أثر جزئي' : String(e.message)}`)) }
}

console.log('1️⃣ فكّ الضريبة الشاملة لقيمة العقد')
ok('115000 شاملة 15٪ ⇒ 100000 صافياً', netFromInclusiveVat(115000, 15) === 100000)
ok('105000 شاملة 5٪ ⇒ 100000 صافياً', netFromInclusiveVat(105000, 5) === 100000)
ok('نسبة صفر لا تغيّر القيمة', netFromInclusiveVat(100000, 0) === 100000)
throws('إجمالي سالب يُرفض', () => netFromInclusiveVat(-1, 15), /قيمة غير صحيحة/)
throws('نسبة 101٪ تُرفض', () => netFromInclusiveVat(1000, 101), /نسبة غير صالحة/)
throws('نسبة غير رقمية تُرفض', () => netFromInclusiveVat(1000, Number.NaN), /نسبة غير صالحة/)

console.log('\n2️⃣ مشروع ببنود شاملة للضريبة: الصافي هو قيمة العقد والشاملة للتوثيق')
const base = { nameAr: 'مبنى إداري', clientName: 'جهة حكومية', retentionPercent: 5, startDate: '2026-01-01', notes: '' }
const line = { code: 'A', descriptionAr: 'أعمال إنشائية', unit: 'م2', qty: 10, unitPriceMinor: 11500, estCostMinor: 8000 }
const project = S().addProjectWithBoq({ ...base, contractValueMinor: 100000, contractGrossMinor: 115000, contractVatPercent: 15 }, [line])
ok('الصافي مخزَّن كقيمة العقد', project.contractValueMinor === 100000)
ok('الشاملة ونسبتها محفوظتان للتوثيق', project.contractGrossMinor === 115000 && project.contractVatPercent === 15)
ok('أسعار البنود شاملة كما وُجدت في العقد', S().boqItems[0].unitPriceMinor === 11500)
throws('صافٍ لا يطابق الشاملة بعد الفكّ ⇒ رفض', () => S().addProjectWithBoq({ ...base, nameAr: 'خاطئ', contractValueMinor: 100001, contractGrossMinor: 115000, contractVatPercent: 15 }, [line]), /لا تطابق القيمة الشاملة/)
throws('شاملة لا تساوي مجموع البنود ⇒ رفض', () => S().addProjectWithBoq({ ...base, nameAr: 'خاطئ 2', contractValueMinor: 100000, contractGrossMinor: 120000, contractVatPercent: 15 }, [line]), /لا تطابق/)
throws('نسبة بلا شاملة ⇒ رفض', () => S().addProject({ ...base, nameAr: 'خاطئ 3', contractValueMinor: 100000, contractVatPercent: 15 }), /معاً أو لا تُسجَّلان/)
ok('لا أثر جزئي: مشروع واحد فقط', S().projects.length === 1)
const edited = S().updateProjectWithBoq({ id: project.id, expectedFingerprint: S().previewProjectEditFingerprint(project.id), changes: {}, sections: [], lines: [{ ...line, unitPriceMinor: 23000 }] })
ok('تعديل سعر البند يعيد الفكّ: 230000 شاملة ⇒ 200000 صافياً', edited.contractValueMinor === 200000 && edited.contractGrossMinor === 230000 && edited.contractVatPercent === 15)

console.log('\n3️⃣ أساس الاعتراف (IFRS 15) يُختار بدليل ولا يُستنتج')
throws('أساس بلا دليل ⇒ رفض', () => S().updateProject(project.id, { revenueRecognition: 'point_in_time' }), /دليل أساس الاعتراف من العقد مطلوب/)
throws('دليل بلا أساس ⇒ رفض', () => S().updateProject(project.id, { revenueRecognitionEvidence: 'بند 9' }), /اختر أساس الاعتراف أولاً/)
ok('المشروع بلا أساس: مركز العقد محجوب', contractPosition({ project: { ...project, contractEffectiveMinor: 200000 }, billedNetMinor: 50000, extractsCount: 1 }).status === 'unspecified')
ok('validateRevenueRecognition يقبل الأساس بدليله', validateRevenueRecognition({ basis: 'over_time', evidence: 'البند 3' }).length === 0)
S().updateProject(project.id, { revenueRecognition: 'over_time', revenueRecognitionEvidence: 'البند 3 — إنشاء على أرض الجهة' })
ok('«على مدى الزمن» محفوظ بدليله', S().projects[0].revenueRecognition === 'over_time' && S().projects[0].revenueRecognitionEvidence.startsWith('البند 3'))

console.log('\n4️⃣ بطاقة تقرير المشروع تحسب المركز من قيود المستخلصات الفعلية')
const extract = S().addProjectExtract({ projectId: project.id, description: 'مستخلص أول', grossMinor: 60000, vatPercent: 15, payment: 'cash' })
ok('المستخلص رحّل إيراداً وصافي ذمة', S().journal.some((e) => e.id === extract.journalEntryId && e.lines.some((l) => l.accountCode.startsWith('41') && l.credit > 0)))
const cardOf = (p) => { const extracts = S().projectExtracts.filter((e) => e.projectId === p.id); return projectReportCard(p, extracts.map((e) => ({ grossMinor: e.totals.grossMinor ?? e.grossMinor, vatMinor: e.totals.vatMinor ?? 0, retentionMinor: e.totals.retentionMinor ?? 0, date: e.date })), [], 0, S().changeOrders.filter((o) => o.projectId === p.id), []) }
let card = cardOf(S().projects[0])
ok('على مدى الزمن: المعترف به = المفوتر الصافي، بلا أصل/التزام', card.contractPosition.status === 'aligned' && card.contractPosition.recognizedRevenueMinor === card.contractPosition.billedNetMinor && card.contractPosition.contractAssetMinor === 0 && card.contractPosition.contractLiabilityMinor === 0)
S().updateProject(project.id, { revenueRecognition: 'point_in_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح' })
card = cardOf(S().projects[0])
ok('نقطة زمنية قبل التسليم: المفوتر كله التزام عقد والإيراد صفر', card.contractPosition.status === 'before_handover' && card.contractPosition.recognizedRevenueMinor === 0 && card.contractPosition.contractLiabilityMinor === card.contractPosition.billedNetMinor)
S().updateProject(project.id, { actualHandoverDate: '2026-03-01' })
card = cardOf(S().projects[0])
ok('بعد التسليم: المعترف به = العقد الفعلي، والفرق أصل عقد', card.contractPosition.status === 'after_handover' && card.contractPosition.recognizedRevenueMinor === 200000 && card.contractPosition.contractAssetMinor === 200000 - card.contractPosition.billedNetMinor && card.contractPosition.contractLiabilityMinor === 0)
ok('تسمية الأساس معروضة بالعربية', REVENUE_RECOGNITION_LABELS.point_in_time.includes('نقطة زمنية'))

console.log('\n5️⃣ حارس اللقطة: الدمج والاستعادة يرفضان الشاملة غير المفكوكة والأساس بلا دليل')
const snapshotOf = (patch) => JSON.stringify({ state: { ...S(), projects: [{ ...S().projects[0], ...patch }] } })
const tamperedGross = snapshotOf({ contractGrossMinor: 230001 })
const tamperedEvidence = snapshotOf({ revenueRecognitionEvidence: '' })
const baseSnapshot = JSON.stringify({ state: { ...S(), projects: [S().projects[0]] } })
ok('لقطة متطابقة تمرّ في حارس الدفتر', (() => { try { assertJournalSnapshotSafe(JSON.parse(baseSnapshot).state); return true } catch { return false } })())
ok('شاملة محرَّفة ⇒ حارس الدفتر يرفض', (() => { try { assertJournalSnapshotSafe(JSON.parse(tamperedGross).state); return false } catch { return true } })())
ok('أساس بلا دليل ⇒ حارس الدفتر يرفض', (() => { try { assertJournalSnapshotSafe(JSON.parse(tamperedEvidence).state); return false } catch { return true } })())
ok('دمج لقطة محرَّفة الشاملة يُرفض', (() => { try { mergeConcurrentSnapshots(baseSnapshot, tamperedGross, baseSnapshot); return false } catch { return true } })())
ok('دمج لقطة متطابقة لا يرمي', (() => { try { mergeConcurrentSnapshots(baseSnapshot, baseSnapshot, baseSnapshot); return true } catch { return false } })())
ok('مشروع قديم بلا الحقول الجديدة يمرّ', (() => { try { assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 5 }] }); return true } catch { return false } })())
ok('لقطة بلا مشاريع تمرّ', (() => { try { assertProjectContractFieldsSafe({}); return true } catch { return false } })())

console.log('\n6️⃣ بيان المشروع المطبوع يُظهر الشاملة والأساس')
const html = renderProjectHtml({ shopName: 'شركة', project: S().projects[0], items: [], orders: [], history: [], fmt: String, currency: 'ر.س' })
ok('الشاملة ونسبتها في المطبوع', html.includes('قيمة العقد كما وردت (شاملة 15٪)') && html.includes('<b>230000 ر.س</b>'))
ok('الأساس ودليله في المطبوع', html.includes('عند نقطة زمنية (التسليم) — دليل العقد: البند 9 — تسليم مفتاح'))
const legacyHtml = renderProjectHtml({ shopName: 'شركة', project: { ...base, id: 99, code: 'PRJ-0099', clientId: null, contractValueMinor: 1000, status: 'active' }, items: [], orders: [], history: [], fmt: String, currency: 'ر.س' })
ok('مشروع بلا أساس ينبّه في المطبوع', legacyHtml.includes('غير محدد في بيانات المشروع') && !legacyHtml.includes('شاملة'))

console.log('\n7️⃣ الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
