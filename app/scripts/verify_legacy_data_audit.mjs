/**
 * verify_legacy_data_audit.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة المستندات بالدفتر**
 * البند 10 من خطة المالك (جرد البيانات التاريخية — قراءة فقط):
 * 1) مستند حقيقي مرحّل (فاتورة شراء) يمرّ بلا ملاحظات: قيده موجود وتاريخه صالح.
 * 2) مستند قديم بلا قيد مطابق ⇒ «حجب» (أرقامه غير معتمدة)، وتاريخ غير صالح ⇒ «حجب».
 * 3) منشأة متعددة الفروع: مستند وقیده بلا فرع ⇒ «مراجعة»؛ بفرع واحد لا تُرصد؛ والقيد
 *    الحامل فرعاً يُغني عن فرع المستند.
 * 4) مستخلص مالي قديم بلا دليل كميات ⇒ «مراجعة»؛ واسترداد مقدمة بلا توزيع ⇒ «مراجعة»؛
 *    والمستخلص الكمي (نسخة 2) بتوزيه يمرّ.
 * 5) السعودية فقط: دفعة مقدمة حقيقية بلا واقعة ضريبية (سجل قديم) ⇒ «مراجعة»؛ وباقي الدول لا تُرصد.
 * 6) سطر شراء بلا تكلفة مثبتة ⇒ «مراجعة» بعدد السطور؛ وسطر بمصاريف فقط لا يُرصد.
 * 7) الجرد لا يعدّل شيئاً: اللقطة قبل الفحص وبعده متطابقتان.
 * 8) CSV يُحاد الخلايا النصية التي تبدأ برمز صيغة.
 * 9) القسم معروض في تبويب «القوائم المالية» بمركز التقارير (فحص مصدري مطابق للنمط الفعلي).
 * 10) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_legacy_data_audit.mjs
 */
import { readFileSync } from 'node:fs'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore } = await import('../src/data/repo.ts')
const { auditLegacyData, legacyAuditCsvRow, LEGACY_AUDITED_COLLECTIONS, LEGACY_ISSUE_LABELS } = await import('../src/core/legacyDataAudit.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const party = (nameAr) => ({ nameAr, phone: '', notes: '', taxNumber: '', commercialReg: '', email: '', address: '', city: '', postalCode: '', buildingNo: '', nationalId: '' })
const kinds = (result) => result.issues.map((i) => `${i.collection}:${i.id}:${i.kind}`)

console.log('1️⃣ مستندات حقيقية مرحّلة تمرّ بلا ملاحظات')
S().addSupplier(party('مورد البضاعة'))
S().addItem({ nameAr: 'صنف اختبار', sku: '', barcodes: [], categoryId: 1, baseUnit: 'قطعة', extraUnits: [], costMinor: 0, stockQty: 0, priceMinor: 20000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true })
const purchase = S().postPurchase({ supplierId: S().suppliers.at(-1).id, date: '2026-09-24', lines: [{ itemId: S().items.at(-1).id, qty: 10, unitPriceMinor: 1000 }], expenses: [], paidMinor: 10000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, notes: '' })
let result = auditLegacyData(S(), { countryCode: 'SA' })
ok(`فاتورة شراء مرحّلة بلا ملاحظات (${result.summary.checkedDocuments} مستنداً مفحوصاً)`, result.issues.length === 0, kinds(result).join(' | '))
ok('المجموعات المفحوصة اثنتا عشرة', LEGACY_AUDITED_COLLECTIONS.length === 12)
ok('كل أنواع الملاحظات لها تسمية وخطورة', Object.keys(LEGACY_ISSUE_LABELS).length === 7 && Object.values(LEGACY_ISSUE_LABELS).every((v) => v.label && (v.severity === 'blocked' || v.severity === 'review')))

console.log('\n2️⃣ مستند قديم بلا قيد مطابق أو بتاريخ غير صالح ⇒ حجب')
S().purchases.push({ ...purchase, id: 9001, invoiceNumber: 'PINV-LEGACY', journalEntryId: 424242 })
S().purchases.push({ ...purchase, id: 9002, invoiceNumber: 'PINV-BADDATE', date: '2026/13/45' })
result = auditLegacyData(S(), { countryCode: 'SA' })
ok('بلا قيد ⇒ missing_journal محجوب', result.issues.some((i) => i.kind === 'missing_journal' && i.id === 9001 && i.severity === 'blocked' && i.ref === 'PINV-LEGACY'))
ok('تاريخ غير صالح ⇒ invalid_date محجوب', result.issues.some((i) => i.kind === 'invalid_date' && i.id === 9002 && i.severity === 'blocked'))
ok('عدّاد الحجب = 2', result.summary.blocked === 2, JSON.stringify(result.summary))
S().purchases.splice(S().purchases.findIndex((p) => p.id === 9001), 2)

console.log('\n3️⃣ الفروع: منشأة متعددة الفروع ترصد المستند والقيد بلا فرع (مراجعة) فقط')
S().branches.push({ id: 1, nameAr: 'الرئيسي', isMain: true }, { id: 2, nameAr: 'فرع جدة', isMain: false })
S().purchases.push({ ...purchase, id: 9003, invoiceNumber: 'PINV-NOBRANCH', journalEntryId: 777001 })
S().journal.push({ id: 777001, date: '2026-09-24', lines: [], sourceType: 'purchase', sourceId: 9003, description: 'قيد قديم', memoOnly: false, reversedByEntryId: null, reversesEntryId: null })
S().purchases.push({ ...purchase, id: 9004, invoiceNumber: 'PINV-ENTRYBRANCH', journalEntryId: 777002 })
S().journal.push({ id: 777002, date: '2026-09-24', lines: [], sourceType: 'purchase', sourceId: 9004, description: 'قيد بفرع', branchId: 2, memoOnly: false, reversedByEntryId: null, reversesEntryId: null })
result = auditLegacyData(S(), { countryCode: 'SA' })
ok('مستند وقيد بلا فرع ⇒ missing_branch مراجعة', result.issues.some((i) => i.kind === 'missing_branch' && i.id === 9003 && i.severity === 'review'))
ok('القيد الحامل فرعاً يُغني عن فرع المستند', !result.issues.some((i) => i.kind === 'missing_branch' && i.id === 9004))
const singleBranch = auditLegacyData({ ...S(), branches: [{ id: 1, nameAr: 'الرئيسي', isMain: true }] }, { countryCode: 'SA' })
ok('بفرع واحد لا تُرصد إسنادات الفروع', !singleBranch.issues.some((i) => i.kind === 'missing_branch'))
S().purchases.splice(S().purchases.findIndex((p) => p.id === 9003), 2)
S().journal.splice(S().journal.findIndex((e) => e.id === 777001), 2)
S().branches.splice(0, 2)

console.log('\n4️⃣ المستخلصات: إشعار دائن بلا دليل كميات ⇒ مراجعة؛ ومستخلص المبلغ الإجمالي الحالي وتوزيه المثبت يمرّان')
const project = S().addProject({ nameAr: 'مشروع جرد', clientName: 'جهة', contractValueMinor: 1000000, retentionPercent: 5, startDate: '2026-01-01', notes: '' })
const extract = S().addProjectExtract({ projectId: project.id, description: 'مستخلص', grossMinor: 100000, vatPercent: 15, payment: 'cash' })
ok('مستخلص المبلغ الإجمالي الحالي بلا ملاحظات (لا يُختلق له دليل ولا يُرصد)', !auditLegacyData(S(), { countryCode: 'SA' }).issues.some((i) => i.collection === 'projectExtracts'))
S().projectExtracts.push({ ...extract, id: 9101, extractNumber: 'PRX-LEGACY', quantityCreditVersion: undefined, refundedMinor: 20000, refunds: [{ grossMinor: 20000 }], advanceRecoveryMinor: 5000, advanceAllocations: undefined })
S().projectExtracts.push({ ...extract, id: 9102, extractNumber: 'PRX-LEGACY-CREDIT', quantityCreditVersion: undefined, refundedMinor: 20000, refunds: [{ grossMinor: 20000 }], advanceRecoveryMinor: 5000, advanceAllocations: [{ advanceId: 1, amountMinor: 5000 }] })
result = auditLegacyData(S(), { countryCode: 'SA' })
ok('إشعار دائن بلا نسخة كمية ⇒ extract_without_quantity_evidence مراجعة', result.issues.some((i) => i.kind === 'extract_without_quantity_evidence' && i.id === 9101 && i.severity === 'review'))
ok('استرداد بلا توزيع ⇒ extract_advance_recovery_without_allocation مراجعة', result.issues.some((i) => i.kind === 'extract_advance_recovery_without_allocation' && i.id === 9101))
ok('الإشعار بلا كميات يُرصد ولو كان توزيع المقدمة مثبتاً (دليلان مستقلان)', result.issues.some((i) => i.kind === 'extract_without_quantity_evidence' && i.id === 9102) && !result.issues.some((i) => i.kind === 'extract_advance_recovery_without_allocation' && i.id === 9102))
S().projectExtracts.splice(S().projectExtracts.findIndex((e) => e.id === 9101), 2)

console.log('\n5️⃣ السعودية: دفعة مقدمة قديمة بلا واقعة ضريبية ⇒ مراجعة؛ وباقي الدول لا تُرصد')
S().clientAdvances.push({ id: 9201, projectId: project.id, date: '2026-01-10', amountMinor: 50000, recoveredMinor: 0, journalEntryId: extract.journalEntryId, number: 'CA-LEGACY', tax: null })
result = auditLegacyData(S(), { countryCode: 'SA' })
ok('دفعة سعودية بلا واقعة ضريبية ⇒ advance_without_tax_event مراجعة', result.issues.some((i) => i.kind === 'advance_without_tax_event' && i.id === 9201 && i.severity === 'review'))
ok('خارج السعودية لا تُرصد', !auditLegacyData(S(), { countryCode: 'EG' }).issues.some((i) => i.kind === 'advance_without_tax_event'))
ok('بلا تحديد دولة لا تُرصد', !auditLegacyData(S()).issues.some((i) => i.kind === 'advance_without_tax_event'))
S().clientAdvances.splice(S().clientAdvances.findIndex((a) => a.id === 9201), 1)

console.log('\n6️⃣ سطر شراء بلا تكلفة مثبتة ⇒ مراجعة بعدد السطور')
S().purchases.push({ ...purchase, id: 9005, invoiceNumber: 'PINV-ZEROCOST', journalEntryId: purchase.journalEntryId, lines: [{ itemId: 1, qty: 2, unitPriceMinor: 0, expenseShareMinor: 0, landedUnitCostMinor: 0 }, { itemId: 1, qty: 1, unitPriceMinor: 0, expenseShareMinor: 50, landedUnitCostMinor: 50 }] })
result = auditLegacyData(S(), { countryCode: 'SA' })
const zeroIssue = result.issues.find((i) => i.kind === 'purchase_line_without_cost' && i.id === 9005)
ok('سطر بسعر ومصاريف وتكلفة صفر ⇒ مراجعة', !!zeroIssue && zeroIssue.severity === 'review' && zeroIssue.detail.includes('1 سطر'))
S().purchases.splice(S().purchases.findIndex((p) => p.id === 9005), 1)

console.log('\n7️⃣ الجرد قراءة فقط: اللقطة قبل الفحص وبعده متطابقتان')
const before = JSON.stringify({ p: S().purchases, j: S().journal, e: S().projectExtracts })
auditLegacyData(S(), { countryCode: 'SA' })
ok('لا تغيير في المستندات ولا القيود', before === JSON.stringify({ p: S().purchases, j: S().journal, e: S().projectExtracts }))
ok('لقطة فارغة: صفر ملاحظات', auditLegacyData({}).summary.total === 0)
ok('مجموعة غير مصفوفة تُتجاهل', auditLegacyData({ purchases: 'x', journal: null }).summary.total === 0)

console.log('\n8️⃣ CSV: الخلايا النصية التي تبدأ برمز صيغة تُحاد')
const row = legacyAuditCsvRow({ kind: 'missing_journal', severity: 'blocked', collection: 'purchases', id: 7, ref: '=SUM(A1)', date: '2026-01-05', detail: '@x' })
ok('المرجع والبيان مُهددان بشرطة واحدة والمعرف رقم', row['رقم المستند'] === "'=SUM(A1)" && row['البيان'] === "'@x" && row['المعرف'] === 7 && row['الخطورة'] === 'حجب')

console.log('\n9️⃣ القسم معروض في تبويب «القوائم المالية» بمركز التقارير (فحص مصدري)')
const reportsPage = readFileSync(new URL('../src/ui/pages/ReportsPage.tsx', import.meta.url), 'utf8')
const section = readFileSync(new URL('../src/ui/pages/LegacyDataAuditSection.tsx', import.meta.url), 'utf8')
const financialBlock = reportsPage.slice(reportsPage.indexOf("{tab === 'financial' && ("), reportsPage.indexOf("{tab === 'currencies' && ("))
ok('تبويب القوائم المالية يعرض LegacyDataAuditSection بعد القوائم', financialBlock.includes('<FinancialReportsTab') && financialBlock.indexOf('<LegacyDataAuditSection') > financialBlock.indexOf('<FinancialReportsTab'))
ok('القسم يعرض عدّادات حجب/مراجعة ومفاتيح اختبار', section.includes('data-legacy-audit') && section.includes('data-legacy-issue') && section.includes('data-blocked') && section.includes('data-review'))
ok('القسم يصدر CSV بطريقة legacyAuditCsvRow ويطبع بالغلاف الموحّد', section.includes('legacyAuditCsvRow(') && section.includes('renderReportShell('))

console.log('\n🔟 الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
