/**
 * verify_final_settlement.mjs — الطبقة ⑤ من منهجية الفحص: **سلاسل العمليات المترابطة**
 * 1.0.81 (2026-12-09) — التسوية الختامية للمشروع (قرار المالك المُفوَّض د3): مستند جمعي
 * بأرقام الدفتر (العقد الفعلي · المنفَّذ · المحتجز · الدفعات · مدفوعات العميل · الإشعارات ·
 * التوثيق) وبنود استقطاع **كلٌّ مرتبط بمستند مرحَّل قائم** (إشعار دائن · أمر تغيير مخفِّض
 * معتمد · قيد يدوي دائن 1104). المسودة لا تُقفل شيئًا ولا تنشئ قيدًا؛ **الاعتماد وحده**
 * يُنهي المشروع (أو يثبّت ختام مشروع أُقفل سلفًا بتحصيل المحتجز). الموانع: لا مستخلصات ·
 * محتجز قائم · أوامر تغيير مسودة · سنة مقفلة · دليل غير صحيح · تغيّر الأساس منذ المراجعة.
 * الدمج المتزامن يرفض اعتمادًا مع تعديل متزامن للمشروع أو الدفتر.
 * تشغيل: node --experimental-strip-types scripts/verify_final_settlement.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true }, companySetup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { hashPin } = await import('../src/core/audit.ts')
const { mergeConcurrentSnapshots } = await import('../src/data/persistentStorage.ts')
const { renderFinalSettlementHtml } = await import('../src/ui/print/printFinalSettlement.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = async (name, re, fn) => { try { await fn(); ok(name, false, 'لم يرمِ') } catch (e) { ok(name, re.test(e.message), e.message) } }

useAppStore.setState({ fiscalYears: [] })
useDataStore.setState({
  ...S(), currentUserId: null, appUsers: [], loggedOut: false, activeBranchId: null, branches: [], ownerPinHash: await hashPin('123456'),
  customers: [], projects: [], boqItems: [], projectExtracts: [], projectExtractDrafts: [], changeOrders: [], clientAdvances: [], clientAdvanceRefunds: [], retentionReleases: [], projectFinalSettlements: [],
  journal: [], vouchers: [], clientSettlements: [], sales: [], projectCosts: [], auditLog: [], idFloors: {},
  treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
})
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'جهة حكومية', phone: '', creditLimitMinor: 0, notes: '' })
const customerId = S().customers[0].id
const setupProject = (nameAr, retentionPercent, withFinal = true) => {
  const project = S().addProject({ nameAr, clientId: customerId, clientName: 'جهة حكومية', contractValueMinor: 50_000, retentionPercent, startDate: '2026-01-01', notes: '' })
  const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'رصفة', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
  const first = S().addProjectExtract({ projectId: project.id, description: 'حصر أول', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 400 }] })
  const final = withFinal ? S().addProjectExtract({ projectId: project.id, description: 'ختامي', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 1000 }] }) : null
  return { project, boq, first, final }
}

console.log('1️⃣ المشروع بمحتجز 10٪: المحتجز القائم يمنع الاعتماد، والمسودة لا تُقفل شيئًا')
const a = setupProject('مشروع بمحتجز', 10)
let view = S().getProjectFinalSettlement(a.project.id)
ok('العرض الحيّ: مستخلصان · ختامي · عقد فعال 50,000 · محتجز قائم > 0 · مانع واحد «المحتجز القائم»',
  view.snapshot.extractsCount === 2 && view.snapshot.hasFinalExtract && view.snapshot.contractEffectiveMinor === 50_000 && view.snapshot.retentionRemainingMinor > 0
  && view.blockers.map((b) => b.code).join(',') === 'retention_remaining', JSON.stringify(view.blockers))
ok('المحتجز المخصوم = المُفرج + القائم', view.snapshot.retentionHeldMinor === view.snapshot.retentionReleasedMinor + view.snapshot.retentionRemainingMinor)
S().refundProjectExtract({ extractId: a.first.id, amountMinor: 1_050, quantities: [{ boqItemId: a.boq.id, qty: 20 }], mode: 'customer_credit', reason: 'رفض جزء من الأعمال', evidence: { taxNoticeReference: 'CN-101' } })
view = S().getProjectFinalSettlement(a.project.id)
ok('بعد الإشعار الدائن: خيار دليل واحد (إشعار دائن) والإشعارات 1,050', view.evidenceOptions.length === 1 && view.evidenceOptions[0].kind === 'credit_notice' && view.snapshot.creditNoticesMinor === 1_050)
const notice = view.evidenceOptions[0]
const draftA = S().saveFinalSettlementDraft(a.project.id, { date: '2026-12-09', notes: 'مراجعة', deductions: [{ labelAr: 'أعمال مرفوضة', amountMinor: 1_050, evidence: { kind: 'credit_notice', extractId: notice.refId, journalEntryId: notice.journalEntryId } }] })
const journalBeforeA = S().journal.length
ok('المسودة: FST-0001 · مسودة · استقطاع 1,050 في لقطته · المشروع ما زال جاريًا · لا قيد جديد',
  draftA.number === 'FST-0001' && draftA.status === 'draft' && draftA.snapshot.deductionsMinor === 1_050 && S().projects.find((p) => p.id === a.project.id).status === 'active' && S().journal.length === journalBeforeA)
await throws('الاعتماد يُرفض والمحتجز قائم', /المحتجز القائم/, async () => S().approveFinalSettlement(a.project.id, S().getProjectFinalSettlement(a.project.id).fingerprint))
ok('بعد الرفض: التسوية ما زالت مسودة', S().projectFinalSettlements[0].status === 'draft')
S().releaseRetention(a.project.id, '1101')
view = S().getProjectFinalSettlement(a.project.id)
ok('بعد تحصيل المحتجز: لا موانع والمشروع مكتمل بتحصيله', view.blockers.length === 0 && S().projects.find((p) => p.id === a.project.id).status === 'completed')
const completedAt = S().projects.find((p) => p.id === a.project.id).completedAt
const approvedA = S().approveFinalSettlement(a.project.id, view.fingerprint)
ok('اعتماد تسوية على مشروع مكتمل: تُثبَّت «كان مكتملًا» ولا يتغير وقت الإقفال ولا يُنشأ قيد',
  approvedA.status === 'approved' && approvedA.projectStatusAtApproval === 'completed' && S().projects.find((p) => p.id === a.project.id).completedAt === completedAt && S().journal.length === journalBeforeA + 1)
await throws('التسوية المعتمدة لا تُعدَّل', /معتمدة — لا تُعدَّل/, async () => S().saveFinalSettlementDraft(a.project.id, { date: '2026-12-09', notes: '', deductions: [] }))
await throws('التسوية المعتمدة لا تُحذف', /معتمدة — لا تُحذف/, async () => S().deleteFinalSettlementDraft(a.project.id))
await throws('لا اعتماد ثانٍ', /لا توجد تسوية ختامية مسودة/, async () => S().approveFinalSettlement(a.project.id, S().getProjectFinalSettlement(a.project.id).fingerprint))

console.log('\n2️⃣ المشروع بلا محتجز: دليل غير صحيح · أمر تغيير مسودة · بصمة متقادمة · اعتماد يُقفل')
const b = setupProject('مشروع سريع', 0, false)
await throws('دليل مجهول يُرفض عند الحفظ', /المستند المرجعي غير موجود/, async () => S().saveFinalSettlementDraft(b.project.id, { date: '2026-12-09', notes: '', deductions: [{ labelAr: 'x', amountMinor: 100, evidence: { kind: 'journal_entry', journalEntryId: 999 } }] }))
S().postManualEntry({ date: '2026-11-01', description: 'غرامة تأخير', lines: [{ accountCode: '5108', debit: 2_000, credit: 0 }, { accountCode: '1104', debit: 0, credit: 2_000, partyKind: 'customer', partyId: customerId }] })
view = S().getProjectFinalSettlement(b.project.id)
ok('قيد يدوي دائن 1104 للعميل يصير خيار دليل (حتى 2,000)', view.evidenceOptions.length === 1 && view.evidenceOptions[0].kind === 'journal_entry' && view.evidenceOptions[0].maxMinor === 2_000)
await throws('مبلغ فوق المستند يُرفض', /يتجاوز مبلغ المستند \(2000\)/, async () => S().saveFinalSettlementDraft(b.project.id, { date: '2026-12-09', notes: '', deductions: [{ labelAr: 'غرامة', amountMinor: 2_001, evidence: { kind: 'journal_entry', journalEntryId: view.evidenceOptions[0].refId } }] }))
const order = S().addChangeOrder({ projectId: b.project.id, titleAr: 'تخفيض نطاق', amountMinor: -1_000 })
ok('أمر تغيير مسودة يمنع الاعتماد', S().getProjectFinalSettlement(b.project.id).blockers.some((row) => row.code === 'pending_change_orders'))
S().setChangeOrderStatus(order.id, 'rejected')
const draftB = S().saveFinalSettlementDraft(b.project.id, { date: '2026-12-09', notes: 'اتفاق', deductions: [{ labelAr: 'غرامة تأخير', amountMinor: 2_000, evidence: { kind: 'journal_entry', journalEntryId: view.evidenceOptions[0].refId } }] })
const journalBeforeB = S().journal.length
S().addBoqItem({ projectId: b.project.id, code: '2', descriptionAr: 'إضافي', unit: 'م', qty: 1, unitPriceMinor: 1 })
useDataStore.setState({ projects: S().projects.map((row) => row.id === b.project.id ? { ...row, notes: `${row.notes} — تعديل متزامن` } : row) })
await throws('بصمة متقادمة تُرفض', /تغيّرت بيانات المشروع/, async () => S().approveFinalSettlement(b.project.id, S().getProjectFinalSettlement(b.project.id).fingerprint + 'x'))
const approvedB = S().approveFinalSettlement(b.project.id, S().getProjectFinalSettlement(b.project.id).fingerprint)
ok('الاعتماد: معتمدة · لقطة اعتماد باستقطاع 2,000 · كان جاريًا · المشروع مكتمل ومرتبط بالتسوية · لا قيد جديد',
  approvedB.status === 'approved' && approvedB.approvalSnapshot.deductionsMinor === 2_000 && approvedB.projectStatusAtApproval === 'active'
  && S().projects.find((p) => p.id === b.project.id).status === 'completed' && S().projects.find((p) => p.id === b.project.id).finalSettlementId === approvedB.id && S().journal.length === journalBeforeB)
ok('تدقيق الاعتماد مسجَّل باسم التسوية والمشروع', S().auditLog.at(-1).title.includes('اعتماد تسوية ختامية FST-0002 لمشروع «مشروع سريع»') && S().auditLog.at(-1).title.includes('أُقفل المشروع بهذه التسوية'))
ok('ترقيم التسويات متسلسل', draftB.number === 'FST-0002')
await throws('بعد الإقفال لا مستخلصات جديدة', /المشروع مقفل — لا مستخلصات جديدة/, async () => S().addProjectExtract({ projectId: b.project.id, description: 'بعد', payment: 'credit', vatPercent: 15, grossMinor: 100 }))
await throws('مشروع له تسوية لا يُحذف', /له تسوية/, async () => S().deleteUnpostedProject(b.project.id, 'سبب', undefined, '123456'))

console.log('\n3️⃣ مشروع بلا مستخلصات وتاريخ في سنة مقفلة')
const empty = S().addProject({ nameAr: 'فارغ', clientId: customerId, clientName: 'جهة حكومية', contractValueMinor: 1_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
ok('بلا مستخلصات: مانع «لا مستخلصات»', S().getProjectFinalSettlement(empty.id).blockers.some((row) => row.code === 'no_extracts'))
S().saveFinalSettlementDraft(empty.id, { date: '2026-12-09', notes: '', deductions: [] })
await throws('الاعتماد بلا مستخلصات مرفوض', /لا مستخلصات للمشروع/, async () => S().approveFinalSettlement(empty.id, S().getProjectFinalSettlement(empty.id).fingerprint))
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed' }] })
await throws('تاريخ في سنة مقفلة يُرفض عند الحفظ', /السنة المالية المقفلة «2025»/, async () => S().saveFinalSettlementDraft(empty.id, { date: '2025-06-01', notes: '', deductions: [] }))
useAppStore.setState({ fiscalYears: [] })
S().deleteFinalSettlementDraft(empty.id)
ok('حذف المسودة يعيد المشروع بلا تسوية', S().projectFinalSettlements.length === 2 && !S().projectFinalSettlements.some((row) => row.projectId === empty.id))

console.log('\n4️⃣ النموذج المطبوع والدمج المتزامن')
const html = renderFinalSettlementHtml({ shopName: 'منشأة', settings: useAppStore.getState().reportPrint, project: S().projects.find((p) => p.id === b.project.id), settlement: approvedB, currency: 'ر.س', fmt: (m) => String(m) })
ok('النموذج: العنوان والرقم · «لا قيد جديد» · بند الاستقطاع ومستنده · «أُقفل المشروع» · بلا undefined',
  html.includes('التسوية الختامية FST-0002') && html.includes('لا قيد جديد') && html.includes('غرامة تأخير') && html.includes('قيد يومية #') && html.includes('أُقفل المشروع بهذه التسوية') && !html.includes('undefined'))
const snap = (state) => JSON.stringify({ state })
const base = { ...S(), projectFinalSettlements: [draftA], projects: S().projects.map((p) => p.id === a.project.id ? { ...p, status: 'completed' } : p) }
const approvedSide = { ...base, projectFinalSettlements: [approvedA] }
const concurrentEdit = { ...base, projects: base.projects.map((p) => p.id === a.project.id ? { ...p, notes: 'تعديل متزامن' } : p) }
const unrelated = { ...base, auditLog: [...base.auditLog, { at: '2026-12-09T00:00:00.000Z', user: 'x', kind: 'ops', title: 'حدث آخر' }] }
await throws('الدمج: اعتماد التسوية مع تعديل متزامن للمشروع ⇒ تعارض', /تعارض اعتماد التسوية الختامية/, async () => mergeConcurrentSnapshots(snap(base), snap(approvedSide), snap(concurrentEdit)))
const merged = JSON.parse(mergeConcurrentSnapshots(snap(base), snap(approvedSide), snap(unrelated)))
ok('الدمج: اعتماد التسوية مع تعديل غير متعارض يمرّ والتسوية المعتمدة محفوظة', merged.state.projectFinalSettlements[0].status === 'approved')

console.log('\n5️⃣ الثوابت العشر على القيود الناتجة')
const { errors } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
