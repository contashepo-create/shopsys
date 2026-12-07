/**
 * verify_project_commitments.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * التزامات المتعهدَين (2026-12-07، قرار المالك: الالتزام ينشأ بالاعتماد):
 * 1) النواة: أوامر الشراء المرتبطة بمشروع في حالة sent/partial التزام «مواد» بالمفتوح
 *    (الكمية − المستلم) × السعر؛ المسودة والمكتمل والملغى وغير المرتبط صفر. عقد الباطن
 *    النشط التزام «مقاولون» = قيمته − شهاداته؛ المكتمل/الملغى صفر. الموازنة تحتسب
 *    الملتزم في الاستهلاك والحالة وتعطي «المتاح»؛ EVM يعرض الملتزم بجانب الفعلي دون
 *    إدخاله في CPI.
 * 2) المستودع: أمر الشراء يحمل projectId ويُرفض بمشروع غير موجود؛ الإرسال ينشئ الالتزام
 *    والاستلام ينقله إلى فعلي والإلغاء يحرره. حارس الاعتماد يرمي CommitmentOverBudgetError
 *    حين يرفع (الفعلي + الملتزم) فوق موازنة الفئة، ولا يغيّر الحالة، والتأكيد الصريح يعتمد.
 *    عقد الباطن من اعتماده، ورفع قيمته يُحرس كالتزام إضافي، والشهادة تنقصه، والإقفال يحرره.
 *    فئة بلا موازنة (صفر) لا حارس عليها (قرار 2026-10-21).
 * 3) الواجهة: حقل «مشروع المقاولات» في أمر الشراء وشريحة المشروع في القائمة، تأكيد صريح
 *    عند تجاوز الموازنة في أمر الشراء وعقد الباطن، عمودا «ملتزم/المتاح» في الموازنة
 *    وتفصيل الالتزامات، وبطاقة EVM.
 * 4) الثوابت العشر (auditKit) على كل القيود — القراءة فقط لا تُنشئ قيداً.
 * تشغيل: node --experimental-strip-types scripts/verify_project_commitments.mjs
 */
import { readFileSync } from 'node:fs'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', modules: ['contracting', 'inventory', 'purchases'], completed: true }, companySetup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', modules: ['contracting', 'inventory', 'purchases'], completed: true } }, version: 0 }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { projectCommitments, budgetVarianceReport, CommitmentOverBudgetError, COST_KIND_LABELS } = await import('../src/core/contracting.ts')
const { computeProjectEvm } = await import('../src/core/projectOps.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = (name, re, fn) => { try { fn(); ok(name, false, 'لم يرمِ') } catch (e) { ok(name, re.test(e.message), e.message) } }

console.log('1️⃣ النواة: محرك الالتزامات والموازنة وEVM')
const L = (qty, receivedQty, price = 100) => ({ nameAr: '', qty, receivedQty, unitPriceMinor: price })
const SUBS = [
  { id: 1, contractNumber: 'SC-1', status: 'active', projectId: 7, contractorName: 'كهرباء', scopeAr: '', contractValueMinor: 5000 },
  { id: 2, contractNumber: 'SC-2', status: 'completed', projectId: 7, contractorName: 'سباكة', scopeAr: '', contractValueMinor: 3000 },
  { id: 3, contractNumber: 'SC-3', status: 'cancelled', projectId: 7, contractorName: 'دهانات', scopeAr: '', contractValueMinor: 9000 },
  { id: 4, contractNumber: 'SC-4', status: 'active', projectId: 8, contractorName: 'أخرى', scopeAr: '', contractValueMinor: 100 },
]
const core = projectCommitments({
  projectId: 7, certificates: [],
  purchaseOrders: [
    { id: 1, orderNumber: 'PO-1', status: 'sent', projectId: 7, supplierName: 'أ', lines: [L(10, 0)] },
    { id: 2, orderNumber: 'PO-2', status: 'partial', projectId: 7, supplierName: 'ب', lines: [L(10, 4)] },
    { id: 3, orderNumber: 'PO-3', status: 'draft', projectId: 7, supplierName: 'ج', lines: [L(10, 0)] },
    { id: 4, orderNumber: 'PO-4', status: 'closed', projectId: 7, supplierName: 'د', lines: [L(10, 10)] },
    { id: 5, orderNumber: 'PO-5', status: 'cancelled', projectId: 7, supplierName: 'هـ', lines: [L(10, 0)] },
    { id: 6, orderNumber: 'PO-6', status: 'sent', projectId: 8, supplierName: 'و', lines: [L(10, 0)] },
    { id: 7, orderNumber: 'PO-7', status: 'sent', projectId: null, supplierName: 'ز', lines: [L(10, 0)] },
    { id: 8, orderNumber: 'PO-8', status: 'sent', projectId: 7, supplierName: 'ح', lines: [L(10, 0, 250), L(4, 1, 125)] },
  ],
  subcontracts: SUBS,
})
const withCerts = projectCommitments({ projectId: 7, purchaseOrders: [], certificates: [{ contractId: 1, amountMinor: 2000 }, { contractId: 2, amountMinor: 3000 }, { contractId: 4, amountMinor: 100 }], subcontracts: SUBS })
ok('أوامر sent/partial فقط التزام مواد بالمفتوح (1000 + 600 + 2500 + 375)', core.rows.materials === 1000 + 600 + 2500 + 375 && core.purchaseOrdersMinor === 4475)
ok('عقد باطن بلا شهادات التزام بقيمته؛ المسودة والمكتمل والملغى وغير المرتبط ومشروع آخر من الأوامر صفر', core.rows.subcontract === 5000 && core.sources.length === 4 && !core.sources.some((s) => ['PO-3', 'PO-4', 'PO-5', 'PO-6', 'PO-7'].includes(s.number)) && !core.sources.some((s) => s.number === 'SC-4'))
ok('عقد باطن نشط التزام مقاولون = قيمته − شهاداته (5000 − 2000)', withCerts.rows.subcontract === 3000 && withCerts.subcontractsMinor === 3000)
ok('العقد المكتمل/الملغى وشهادة عقد آخر لا تدخل', withCerts.sources.length === 1 && withCerts.sources[0].number === 'SC-1' && withCerts.totalMinor === 3000)
ok('شهادة تغطي العقد كله تحرره', projectCommitments({ projectId: 7, purchaseOrders: [], subcontracts: [{ id: 1, contractNumber: 'SC-1', status: 'active', projectId: 7, contractorName: 'ك', scopeAr: '', contractValueMinor: 5000 }], certificates: [{ contractId: 1, amountMinor: 5000 }] }).totalMinor === 0)
ok('شهادة فوق العقد لا تصنع التزامًا سالبًا', projectCommitments({ projectId: 7, purchaseOrders: [], subcontracts: [{ id: 1, contractNumber: 'SC-1', status: 'active', projectId: 7, contractorName: 'ك', scopeAr: '', contractValueMinor: 5000 }], certificates: [{ contractId: 1, amountMinor: 6000 }] }).totalMinor === 0)
ok('المصادر مرتبة بالرقم', JSON.stringify(core.sources.map((s) => s.number)) === JSON.stringify(['PO-1', 'PO-2', 'PO-8', 'SC-1']))
const bv = budgetVarianceReport([{ kind: 'materials', amountMinor: 1000 }, { kind: 'labor', amountMinor: 0 }], [{ kind: 'materials', amountMinor: 100 }], [{ kind: 'materials', amountMinor: 800 }, { kind: 'labor', amountMinor: 500 }])
const bvMat = bv.rows.find((r) => r.kind === 'materials'), bvLab = bv.rows.find((r) => r.kind === 'labor')
ok('الموازنة: الاستهلاك = (الفعلي + الملتزم) ÷ الموازنة = 90٪ تحذير', bvMat.usagePercent === 90 && bvMat.status === 'warning' && bvMat.committedMinor === 800 && bvMat.availableMinor === 100 && bvMat.varianceMinor === 900)
ok('الموازنة: الملتزم فوق الموازنة ⇒ over والمتاح سالب', budgetVarianceReport([{ kind: 'materials', amountMinor: 1000 }], [], [{ kind: 'materials', amountMinor: 1200 }]).rows[0].status === 'over' && budgetVarianceReport([{ kind: 'materials', amountMinor: 1000 }], [], [{ kind: 'materials', amountMinor: 1200 }]).rows[0].availableMinor === -200)
ok('الموازنة: فئة بلا موازنة لا حكم رغم الملتزم', bvLab.status === 'no-budget' && bvLab.committedMinor === 500)
ok('الموازنة: الإجمالي الملتزم 1300', bv.totalCommittedMinor === 1300)
ok('الموازنة: صف بلا موازنة ولا فعلي ولا ملتزم يسقط', budgetVarianceReport([{ kind: 'materials', amountMinor: 0 }], [], [{ kind: 'materials', amountMinor: 0 }]).rows.length === 0 && budgetVarianceReport([{ kind: 'other', amountMinor: 0 }], [], [{ kind: 'other', amountMinor: 5 }]).rows.length === 1)
ok('الموازنة: غياب الملتزم = السلوك السابق (متاح = موازنة − فعلي)', budgetVarianceReport([{ kind: 'materials', amountMinor: 1000 }], [{ kind: 'materials', amountMinor: 250 }]).rows[0].availableMinor === 750)
const evm = computeProjectEvm([{ boqItemId: 1, code: '1', descriptionAr: 'بند', qty: 10, unitPriceMinor: 1000, estCostMinor: 800, progressPercent: 50 }], 3000, 2000)
ok('EVM: الملتزم يُعرض ولا يدخل في CPI', evm.committedCostMinor === 2000 && evm.actualPlusCommittedMinor === 5000 && evm.cpi === 1.33 && evm.costOverrun === false)
ok('EVM: بلا معامل ملتزم = صفر (توافق قديم)', computeProjectEvm([], 0).committedCostMinor === 0 && computeProjectEvm([], 0).actualPlusCommittedMinor === 0)
const err = new CommitmentOverBudgetError('أمر الشراء PO-1', 'materials', 1200, 1000)
ok('خطأ الحارس يحمل الفئة والمبالغ واسمًا مميزًا', err instanceof Error && err.name === 'CommitmentOverBudgetError' && err.kind === 'materials' && err.consumedMinor === 1200 && err.budgetMinor === 1000 && err.message.includes(COST_KIND_LABELS.materials.nameAr) && /فوق موازنتها/.test(err.message))

console.log('\n2️⃣ المستودع: أمر الشراء — الربط، الالتزام عند الإرسال، الاستلام، الإلغاء، الحارس')
let seq = 0
const newProject = (budgetKind, budgetMinor) => {
  seq += 1
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `جهة ${seq}`, phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)
  const project = S().addProject({ nameAr: `مشروع ${seq}`, clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 1_000_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
  if (budgetKind) S().setProjectBudget(project.id, [{ kind: budgetKind, amountMinor: budgetMinor }])
  return project
}
const newPo = (projectId, qty = 10, price = 100) => S().addPurchaseOrder({ supplierId: null, supplierName: 'مورد', date: '2026-02-01', expectedDate: '2026-02-10', warehouseId: null, notes: '', projectId, lines: [{ itemId: 0, nameAr: 'أسمنت', qty, unitAr: 'كيس', unitPriceMinor: price, vatPercent: 0, notes: '' }] })
const p1 = newProject('materials', 5000)
const po1 = newPo(p1.id)
ok('أمر الشراء يحفظ projectId', po1.projectId === p1.id && S().purchaseOrders.find((o) => o.id === po1.id).projectId === p1.id)
ok('أمر بلا مشروع يحفظ null', newPo(null).projectId === null)
throws('مشروع غير موجود يُرفض بلا أثر', /المشروع/, () => newPo(9999))
ok('الرفض لم ينشئ أمراً', S().purchaseOrders.length === 2)
ok('المسودة ليست التزاماً', S().getProjectCommitments(p1.id).totalMinor === 0 && S().getProjectBudgetVariance(p1.id).rows.find((r) => r.kind === 'materials').committedMinor === 0 && S().getProjectEvm(p1.id).committedCostMinor === 0)
S().setPurchaseOrderStatus(po1.id, 'sent')
ok('الإرسال للمورد ينشئ التزام المواد بالمفتوح', S().getProjectCommitments(p1.id).totalMinor === 1000 && S().getProjectCommitments(p1.id).sources[0].number === po1.orderNumber)
const row1 = S().getProjectBudgetVariance(p1.id).rows.find((r) => r.kind === 'materials')
ok('الموازنة: ملتزم 1000 ومتاح 4000 واستهلاك 20٪', row1.committedMinor === 1000 && row1.availableMinor === 4000 && row1.usagePercent === 20 && row1.status === 'ok' && S().getProjectBudgetVariance(p1.id).totalCommittedMinor === 1000)
ok('EVM يعرض الملتزم', S().getProjectEvm(p1.id).committedCostMinor === 1000 && S().getProjectEvm(p1.id).actualPlusCommittedMinor === 1000)
ok('القراءة فقط لا تنشئ قيداً', S().journal.length === 0)
S().receivePurchaseOrder(po1.id, [{ itemId: 0, qty: 4 }])
ok('الاستلام الجزئي: الحالة partial والالتزام ينقص إلى 600', S().purchaseOrders.find((o) => o.id === po1.id).status === 'partial' && S().getProjectCommitments(p1.id).totalMinor === 600)
const po2 = newPo(p1.id, 5)
S().setPurchaseOrderStatus(po2.id, 'sent')
ok('التزامان يُجمعان (1100)', S().getProjectCommitments(p1.id).totalMinor === 1100 && S().getProjectCommitments(p1.id).sources.length === 2)
S().setPurchaseOrderStatus(po2.id, 'cancelled')
ok('الإلغاء يحرر التزام الأمر (600)', S().getProjectCommitments(p1.id).totalMinor === 600)
S().receivePurchaseOrder(po1.id, [{ itemId: 0, qty: 6 }])
ok('الاستلام الكامل: closed والالتزام صفر', S().purchaseOrders.find((o) => o.id === po1.id).status === 'closed' && S().getProjectCommitments(p1.id).totalMinor === 0)
const p2 = newProject('materials', 800)
const po3 = newPo(p2.id)
const before = S()
throws('الحارس: إرسال 1000 على موازنة 800 يرمي CommitmentOverBudgetError', /فوق موازنتها/, () => S().setPurchaseOrderStatus(po3.id, 'sent'))
let guardType = null
try { S().setPurchaseOrderStatus(po3.id, 'sent') } catch (e) { guardType = e }
ok('الحارس: النوع الصحيح والفئة materials والنتيجة بلا تغيير حالة', guardType instanceof CommitmentOverBudgetError && guardType.kind === 'materials' && guardType.consumedMinor === 1000 && guardType.budgetMinor === 800)
ok('الحارس: الرفض لا يغيّر الحالة', S().purchaseOrders.find((o) => o.id === po3.id).status === 'draft' && S().journal.length === S().journal.length)
S().setPurchaseOrderStatus(po3.id, 'sent', { confirmCommitmentOverBudget: true })
ok('التأكيد الصريح يعتمد والحالة over والمتاح −200', S().purchaseOrders.find((o) => o.id === po3.id).status === 'sent' && S().getProjectBudgetVariance(p2.id).rows.find((r) => r.kind === 'materials').status === 'over' && S().getProjectBudgetVariance(p2.id).rows.find((r) => r.kind === 'materials').availableMinor === -200)
const p3 = newProject('materials', 1500)
const poA = newPo(p3.id, 10), poB = newPo(p3.id, 6)
S().setPurchaseOrderStatus(poA.id, 'sent')
throws('الحارس تجميعي: 1000 ثم 600 على موازنة 1500 يرفض الثاني', /فوق موازنتها/, () => S().setPurchaseOrderStatus(poB.id, 'sent'))
S().setPurchaseOrderStatus(poB.id, 'sent', { confirmCommitmentOverBudget: true })
ok('بعد التأكيد: الملتزم 1600 والمتاح −100', S().getProjectCommitments(p3.id).totalMinor === 1600 && S().getProjectBudgetVariance(p3.id).rows.find((r) => r.kind === 'materials').availableMinor === -100)
const p4 = newProject(null)
const po4 = newPo(p4.id, 1000)
ok('فئة بلا موازنة: إرسال 100,000 يمرّ بلا حارس (صفر = لا مقارنة)', (() => { try { S().setPurchaseOrderStatus(po4.id, 'sent'); return true } catch { return false } })() && S().getProjectCommitments(p4.id).totalMinor === 100_000 && S().getProjectBudgetVariance(p4.id).rows.find((r) => r.kind === 'materials').status === 'no-budget')
const p5 = newProject('materials', 5000)
const sc1 = S().addSubContract({ projectId: p5.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 9_999_999, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
ok('عقد باطن على فئة بلا موازنة لا يُحارس ويُحتسب في مقاولون', S().getProjectCommitments(p5.id).subcontractsMinor === 9_999_999 && S().getProjectCommitments(p5.id).rows.materials === 0)

console.log('\n3️⃣ المستودع: عقد الباطن — الالتزام من الاعتماد، التعديل، الشهادة، الإقفال')
const p6 = newProject('subcontract', 5000)
const before6 = S()
throws('الحارس: عقد 6000 على موازنة 5000 يرفض', /فوق موازنتها/, () => S().addSubContract({ projectId: p6.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 6000, retentionPercent: 0, startDate: '2026-01-01', notes: '' }))
ok('رفض العقد بلا أثر', S().subContracts.length === before6.subContracts.length && S().journal.length === before6.journal.length)
const sc6 = S().addSubContract({ projectId: p6.id, contractorName: 'مقاول', scopeAr: 'أعمال', contractValueMinor: 6000, retentionPercent: 10, startDate: '2026-01-01', notes: '', confirmCommitmentOverBudget: true })
ok('التأكيد الصريح يعتمد العقد والتزام 6000', sc6.status === 'active' && S().getProjectCommitments(p6.id).totalMinor === 6000 && S().getProjectEvm(p6.id).committedCostMinor === 6000)
throws('رفع قيمة عقد نشط فوق المتاح يُحرس', /فوق موازنتها/, () => S().updateSubContract(sc6.id, { contractValueMinor: 6001 }))
ok('الرفض لا يغيّر القيمة', S().subContracts.find((c) => c.id === sc6.id).contractValueMinor === 6000)
S().updateSubContract(sc6.id, { contractValueMinor: 5000 })
ok('التخفيض يحرر التزاماً (5000 = الموازنة، المتاح 0)', S().getProjectCommitments(p6.id).totalMinor === 5000 && S().getProjectBudgetVariance(p6.id).rows.find((r) => r.kind === 'subcontract').availableMinor === 0)
throws('رفع 1 فوق الموازنة بالضبط يُحرس', /فوق موازنتها/, () => S().updateSubContract(sc6.id, { contractValueMinor: 5001 }))
const cert6 = S().addSubCertificate({ contractId: sc6.id, amountMinor: 2000, description: 'أعمال' })
ok('الشهادة تنقل 2000 من ملتزم إلى فعلي (5110) والالتزام 3000', S().getProjectCommitments(p6.id).totalMinor === 3000 && S().projectCosts.some((c) => c.source === 'sub_certificate' && c.journalEntryId === cert6.journalEntryId && c.amountMinor === 2000))
const row6 = S().getProjectBudgetVariance(p6.id).rows.find((r) => r.kind === 'subcontract')
ok('الموازنة: فعلي 2000 + ملتزم 3000 = الموازنة (100٪ over حدّ 85٪ تحذير)', row6.actualMinor === 2000 && row6.committedMinor === 3000 && row6.availableMinor === 0 && row6.usagePercent === 100 && row6.status === 'warning')
throws('عقد ثانٍ بأي قيمة موجبة فوق المتاح الصفري يُحرس', /فوق موازنتها/, () => S().addSubContract({ projectId: p6.id, contractorName: 'ثانٍ', scopeAr: 'أعمال', contractValueMinor: 1, retentionPercent: 0, startDate: '2026-01-01', notes: '' }))
S().releaseSubRetention(sc6.id, '1101')
ok('إقفال العقد (إفراج المحتجز) يحرر ما تبقى من التزام', S().subContracts.find((c) => c.id === sc6.id).status === 'completed' && S().getProjectCommitments(p6.id).totalMinor === 0)
throws('مشروع خارج الفرع/غير موجود يرفض', /غير موجود/, () => S().getProjectCommitments(424242))

console.log('\n4️⃣ الواجهة: الحقول والأعمدة والتأكيد الصريح (مطابقة المصدر)')
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const poSrc = read('../src/ui/pages/PurchaseOrdersPage.tsx'), budgetSrc = read('../src/ui/pages/ContractingPlanPages.tsx'), depthSrc = read('../src/ui/pages/ContractingDepthPages.tsx'), evmSrc = read('../src/ui/pages/ProjectOpsPages.tsx')
ok('أمر الشراء: حقل المشروع يظهر مع وحدة المقاولات ويحفظ المعرّف', /modules\.includes\('contracting'\)/.test(poSrc) && /data-po-project-select/.test(poSrc) && /projectId: projectId === '' \? null : Number\(projectId\)/.test(poSrc))
ok('أمر الشراء: المسودة تحمل المشروع وتستعيده', /reference, lines, projectId \}\)/.test(poSrc) && /setProjectId\(data\.projectId \?\? ''\)/.test(poSrc))
ok('أمر الشراء: شريحة المشروع في القائمة', /data-po-project=\{order\.projectId\}/.test(poSrc))
ok('أمر الشراء: الإرسال يلتقط CommitmentOverBudgetError ويطلب confirmDialog ثم يعيد بالتأكيد', /e instanceof CommitmentOverBudgetError/.test(poSrc) && /confirmDialog\(\{ title: 'التزام فوق الموازنة'/.test(poSrc) && /setPurchaseOrderStatus\(order\.id, 'sent', \{ confirmCommitmentOverBudget: true \}\)/.test(poSrc))
ok('عقد الباطن: الالتقاط والتأكيد وإعادة الإنشاء بالتأكيد', /e instanceof CommitmentOverBudgetError/.test(depthSrc) && /confirmCommitmentOverBudget: true/.test(depthSrc) && /confirmDialog\(\{ title: 'التزام فوق الموازنة'/.test(depthSrc))
ok('الموازنة: عمودا ملتزم والمتاح للفئة وللإجمالي', /data-budget-committed/.test(budgetSrc) && /data-budget-available/.test(budgetSrc) && /data-budget-committed="total"/.test(budgetSrc) && /data-budget-available="total"/.test(budgetSrc))
ok('الموازنة: بطاقة تفصيل الالتزامات بعدد المجاميع', /data-project-commitments=\{project\.id\}/.test(budgetSrc) && /data-project-commitments-total/.test(budgetSrc) && /data-project-commitment=\{src\.number\}/.test(budgetSrc))
ok('الموازنة: تعتمد على مصادر الالتزام في إعادة القراءة', /purchaseOrders, subContracts, subCertificates\]/.test(budgetSrc) && /getProjectCommitments/.test(budgetSrc))
ok('EVM: بطاقتا الملتزم والفعلي + الملتزم', /data-evm-kpis/.test(evmSrc) && /ملتزم — أوامر شراء\/عقود باطن مفتوحة/.test(evmSrc) && /الفعلي \+ الملتزم/.test(evmSrc) && /evm\.committedCostMinor/.test(evmSrc) && /evm\.actualPlusCommittedMinor/.test(evmSrc))
ok('المستودع: القراءة من الخام بمعرّف المشروع بعد التحقق من الفرع', /raw\.purchaseOrders\.filter\(\(o\) => o\.projectId === projectId\)/.test(read('../src/data/repo.ts')))

console.log('\n5️⃣ الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
