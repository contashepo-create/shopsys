/**
 * verify_project_extract_credit_note.mjs — الطبقة ③ من منهجية الفحص: **مطابقة المستند بالدفتر**
 * فحص إشعارات المستخلص الدائنة: مرجع الإشعار الضريبي ودليل التسوية — البند 4 من خطة التدقيق المحاسبي الشامل:
 * 1) السعودية: إشعار يعكس ضريبة مخرجات بلا مرجع الإشعار الضريبي يُرفض بلا أثر (لا قيد ولا تغيير للمستخلص).
 * 2) السعودية: الرد النقدي بلا دليل تسوية (حوالة/شيك/مرجع رد الماكينة) يُرفض ذرياً.
 * 3) إشعار «على حساب العميل» موثق: 4102 مدين بالأعمال · 2102 مدين بحصة الضريبة · 1104 دائن بالمبلغ، والدليل محفوظ مع القيد.
 * 4) الرد النقدي الموثق: الخزينة دائنة بدل 1104، ودليل التسوية محفوظ.
 * 5) التناقضات تُرفض في كل الدول: مرجح ضريبي لإشعار لا يعكس ضريبة، مرجع طويل، مرجع غير نصي.
 * 6) خارج السعودية: الدليل اختياري ويُحفظ إن وُجد ولا تُختلق قيم.
 * 7) حارس التاريخ المالي: حفظ/دمج اللقطة يقبل الإشعار الموثق ويرفض إسقاط الدليل أو مناقضته.
 * 8) مدقق سلامة الإشعارات يرفض دليلاً تالفاً عند القراءة ويقبل السجلات القديمة بلا دليل دون اختلاق.
 * 9) الضريبة في تقرير الإقرار تنخفض بحصة الإشعار المعكوسة فقط (لا تكرار ولا ضياع).
 * 10) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_project_extract_credit_note.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { vatReport } = await import('../src/core/financialReports.ts')
const { isValidProjectExtractCreditEvidence, planProjectExtractCreditEvidence } = await import('../src/core/projectExtractCreditEvidence.ts')
const { assertProjectFinancialHistoryPreserved } = await import('../src/core/projectFinancialHistoryGuard.ts')
const { mergeConcurrentSnapshots, newJournalEntries } = await import('../src/data/persistentStorage.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const throws = (name, fn, part) => {
  const before = JSON.stringify({ journal: S().journal, extracts: S().projectExtracts })
  try { fn(); fail++; console.log(`  ❌ ${name} (لم يرمِ)`) }
  catch (e) { const good = !part || (part instanceof RegExp ? part.test(String(e.message)) : String(e.message).includes(part)); const atomic = JSON.stringify({ journal: S().journal, extracts: S().projectExtracts }) === before; good && atomic ? pass++ : fail++; console.log(`  ${good && atomic ? '✅' : '❌'} ${name} — ${String(e.message).slice(0, 90)}${atomic ? '' : ' ⚠ أثر جزئي!'}`) }
}
const bal = (code) => { let v = 0; for (const e of S().journal) for (const l of e.lines) if (l.accountCode === code) v += l.debit - l.credit; return v }
const posted = (entryId) => S().journal.find((e) => e.id === entryId).lines.map((l) => [l.accountCode, l.debit, l.credit]).filter((l) => l[1] || l[2])
const output = () => vatReport(S().journal, { from: '2000-01-01', to: '2999-12-31' }).outputVatMinor
const asCountry = (countryCode) => { const setup = { ...useAppStore.getState().setup, countryCode }; useAppStore.setState({ setup, companySetup: setup }) }
const snap = () => JSON.parse(JSON.stringify({ projects: S().projects, boqItems: S().boqItems, customers: S().customers, projectExtracts: S().projectExtracts, retentionReleases: S().retentionReleases, clientAdvances: S().clientAdvances, journal: S().journal, sales: S().sales, saleReturns: S().saleReturns, vouchers: S().vouchers, clientSettlements: S().clientSettlements, changeOrders: S().changeOrders, paymentTerminals: S().paymentTerminals, paymentTerminalTransactions: S().paymentTerminalTransactions, treasuries: S().treasuries }))
const wrap = (state) => JSON.stringify({ state })

console.log('🧾 التأسيس: منشأة سعودية مسجلة (15٪) · مشروع ببند 100 وحدة × 100 · مستخلص آجل 100 وحدة')
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل المقاولات', phone: '', creditLimitMinor: 0, notes: '' })
const p1 = S().addProject({ nameAr: 'مشروع الإشعار الدائن', clientId: S().customers[0].id, clientName: 'عميل المقاولات', contractValueMinor: 10000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
const item1 = S().addBoqItem({ projectId: p1.id, code: '1', descriptionAr: 'أعمال', unit: 'م', qty: 100, unitPriceMinor: 100 })
const ex1 = S().addProjectExtract({ projectId: p1.id, description: 'أعمال', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: item1.id, cumulativeQty: 100 }] })
ok('المستخلص: 10000 + 1500 ضريبة = 11500 ذمة على العميل', ex1.totals.grossMinor === 10000 && ex1.totals.vatMinor === 1500 && S().getCustomerBalance(S().customers[0].id) === 11500)
/** 40 وحدة ⇒ أعمال 4000 · ضريبة 600 · مبلغ 4600 */
const creditArgs = (extractId, boqItemId, qty = 40) => ({ extractId, quantities: [{ boqItemId, qty }], amountMinor: qty * 115, mode: 'customer_credit', reason: 'رفض المالك جزءاً من الأعمال' })

console.log('\n1️⃣ السعودية: إشعار يعكس ضريبة مخرجات بلا مرجع الإشعار الضريبي يُرفض بلا أثر')
throws('بلا دليل إطلاقاً', () => S().refundProjectExtract(creditArgs(ex1.id, item1.id)), /مرجع الإشعار الضريبي/)
throws('بمرجع فراغات', () => S().refundProjectExtract({ ...creditArgs(ex1.id, item1.id), evidence: { taxNoticeReference: '   ' } }), /مرجع الإشعار الضريبي/)
throws('بدليل غير نصي', () => S().refundProjectExtract({ ...creditArgs(ex1.id, item1.id), evidence: { taxNoticeReference: 12 } }), /غير صالح/)
ok('لا إشعارات على المستخلص ولا قيود جديدة بعد الرفض', (ex1.refunds ?? []).length === 0 && (S().projectExtracts[0].refunds ?? []).length === 0 && S().journal.length === 1)

console.log('\n2️⃣ السعودية: الرد النقدي بلا دليل تسوية يُرفض ذرياً')
throws('نقدي بمرجع ضريبي فقط', () => S().refundProjectExtract({ ...creditArgs(ex1.id, item1.id), mode: 'cash', treasury: '1101', evidence: { taxNoticeReference: 'CN-20' } }), /دليل التسوية/)
ok('نموذج التخطيط يعتبر مرجع رد الماكينة دليل تسوية إن لم يُذكر غيره', (() => { const r = planProjectExtractCreditEvidence({ taxShareMinor: 600, mode: 'cash', required: true, evidence: { taxNoticeReference: 'CN-20' }, terminalProviderReference: ' REF-9 ' }); return r.settlementReference === 'REF-9' && r.taxNoticeReference === 'CN-20' && isValidProjectExtractCreditEvidence(r, 600, 'cash') })())
ok('ونموذج بلا ضريبة وبلا رد نقدي لا يشترط شيئاً', (() => { const r = planProjectExtractCreditEvidence({ taxShareMinor: 0, mode: 'customer_credit', required: true, evidence: null }); return r.taxNoticeReference === null && r.settlementReference === null && isValidProjectExtractCreditEvidence(r, 0, 'customer_credit') })())

console.log('\n3️⃣ إشعار «على حساب العميل» موثق: 4102 مدين · 2102 مدين بحصة الضريبة · 1104 دائن، والدليل محفوظ')
const base = snap()
const c1 = S().refundProjectExtract({ ...creditArgs(ex1.id, item1.id), evidence: { taxNoticeReference: ' CN-12 ', originalDocumentReference: 'INV-7', settlementReference: '  ' } })
const afterCredit = snap()
const r1 = c1.refunds[0]
ok('الإشعار: أعمال 4000 · ضريبة 600 · مبلغ 4600', r1.amountMinor === 4600 && r1.taxShareMinor === 600 && r1.grossMinor === 4000 && r1.retentionMinor === 0)
ok(`القيد: ${JSON.stringify(posted(r1.journalEntryId))}`, JSON.stringify(posted(r1.journalEntryId)) === JSON.stringify([['4102', 4000, 0], ['2102', 600, 0], ['1104', 0, 4600]]))
ok('الدليل محفوظ مقصوصاً: إشعار CN-12 · مستند أصلي INV-7 · بلا تسوية نقدية', JSON.stringify(r1.evidence) === JSON.stringify({ version: 1, taxNoticeReference: 'CN-12', originalDocumentReference: 'INV-7', settlementReference: null }))
ok('وصف القيد يذكر مرجع الإشعار والمصدر project_extract على المستخلص', S().journal.find((e) => e.id === r1.journalEntryId).description.includes('CN-12') && S().journal.find((e) => e.id === r1.journalEntryId).sourceType === 'project_extract')
ok('اعتماد المشرف/المالك مثبت على الإشعار', typeof r1.approvedBy === 'string' && r1.approvedBy.length > 0 && typeof r1.requestedBy === 'string')
ok('ذمة العميل 11500 → 6900 والربح صافي المستخلصات 6000', S().getCustomerBalance(S().customers[0].id) === 6900 && S().getProjectProfit(p1.id).extractedMinor === 6000)
ok('مدقق سلامة الإشعارات يمر', (() => { try { S().assertProjectExtractRefunds(p1.id); return true } catch { return false } })())

console.log('\n4️⃣ الرد النقدي الموثق: الخزينة دائنة بدل 1104، ودليل التسوية محفوظ')
const p2 = S().addProject({ nameAr: 'مشروع نقدي', clientId: S().customers[0].id, clientName: 'عميل المقاولات', contractValueMinor: 10000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
const item2 = S().addBoqItem({ projectId: p2.id, code: '1', descriptionAr: 'أعمال', unit: 'م', qty: 100, unitPriceMinor: 100 })
const ex2 = S().addProjectExtract({ projectId: p2.id, description: 'أعمال', payment: 'cash', vatPercent: 15, treasury: '1101', extractQtyLines: [{ boqItemId: item2.id, cumulativeQty: 100 }] })
const treasuryBefore = bal('1101')
const c2 = S().refundProjectExtract({ ...creditArgs(ex2.id, item2.id), mode: 'cash', treasury: '1101', evidence: { taxNoticeReference: 'CN-13', settlementReference: 'TRF-77' } })
const r2 = c2.refunds[0]
ok('القيد: 4102 مدين 4000 · 2102 مدين 600 · 1101 دائن 4600', JSON.stringify(posted(r2.journalEntryId)) === JSON.stringify([['4102', 4000, 0], ['2102', 600, 0], ['1101', 0, 4600]]))
ok('دليل التسوية TRF-77 محفوظ مع مرجع الإشعار CN-13', r2.evidence.settlementReference === 'TRF-77' && r2.evidence.taxNoticeReference === 'CN-13' && r2.mode === 'cash')
ok('الخزينة انخفضت بمبلغ الإشعار 4600', bal('1101') === treasuryBefore - 4600)
ok('مدقق سلامة الإشعارات يمر للمشروع النقدي', (() => { try { S().assertProjectExtractRefunds(p2.id); return true } catch { return false } })())

console.log('\n5️⃣ التناقضات تُرفض في كل الدول')
const p3 = S().addProject({ nameAr: 'مشروع معفى', clientId: S().customers[0].id, clientName: 'عميل المقاولات', contractValueMinor: 10000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
const item3 = S().addBoqItem({ projectId: p3.id, code: '1', descriptionAr: 'أعمال', unit: 'م', qty: 100, unitPriceMinor: 100 })
const ex3 = S().addProjectExtract({ projectId: p3.id, description: 'أعمال', payment: 'credit', vatPercent: 0, extractQtyLines: [{ boqItemId: item3.id, cumulativeQty: 100 }] })
throws('مرجع ضريبي لإشعار بلا ضريبة (السعودية)', () => S().refundProjectExtract({ ...creditArgs(ex3.id, item3.id), amountMinor: 4000, evidence: { taxNoticeReference: 'CN-1' } }), /لا يعكس ضريبة/)
throws('مرجع أطول من 240 حرفاً', () => S().refundProjectExtract({ ...creditArgs(ex3.id, item3.id), amountMinor: 4000, evidence: { originalDocumentReference: 'x'.repeat(241) } }), /طويل جداً/)
asCountry('EG')
throws('مرجع ضريبي لإشعار بلا ضريبة (خارج السعودية أيضاً)', () => S().refundProjectExtract({ ...creditArgs(ex3.id, item3.id), amountMinor: 4000, evidence: { taxNoticeReference: 'CN-1' } }), /لا يعكس ضريبة/)
ok('لا إشعارات على المستخلص المعفى بعد الرفض', (S().projectExtracts.find((e) => e.id === ex3.id).refunds ?? []).length === 0)

console.log('\n6️⃣ خارج السعودية: الدليل اختياري ويُحفظ إن وُجد ولا تُختلق قيم')
const c3 = S().refundProjectExtract({ ...creditArgs(ex3.id, item3.id), amountMinor: 4000, evidence: { originalDocumentReference: 'INV-EG' } })
ok('إشعار بلا ضريبة مع مستند أصلي فقط: المرجع الضريبي null', JSON.stringify(c3.refunds[0].evidence) === JSON.stringify({ version: 1, taxNoticeReference: null, originalDocumentReference: 'INV-EG', settlementReference: null }))
const c4 = S().refundProjectExtract(creditArgs(ex1.id, item1.id, 20))
ok('إشعار بخارج السعودية بضريبة وبلا مرجع: يُقبل ويُحفظ الدليل فارغاً (لا اختلاق)', c4.refunds[1].taxShareMinor === 300 && JSON.stringify(c4.refunds[1].evidence) === JSON.stringify({ version: 1, taxNoticeReference: null, originalDocumentReference: null, settlementReference: null }))
const c5 = S().refundProjectExtract({ ...creditArgs(ex1.id, item1.id, 10), evidence: { taxNoticeReference: 'CN-EG-2' } })
ok('وإشعار بمرجع يُحفظ بمرجعه', c5.refunds[2].evidence.taxNoticeReference === 'CN-EG-2' && c5.refundedMinor === 4600 + 2300 + 1150 && c5.refundedTaxMinor === 600 + 300 + 150)
ok('مدقق السلامة يمر بعد ثلاثة إشعارات متتابعة على المستخلص نفسه', (() => { try { S().assertProjectExtractRefunds(p1.id); return true } catch { return false } })())
asCountry('SA')

console.log('\n7️⃣ حارس التاريخ المالي: حفظ/دمج اللقطة يقبل الموثق ويرفض إسقاط الدليل أو مناقضته')
const safe = (previous, next) => { try { assertProjectFinancialHistoryPreserved(previous, next); return true } catch (e) { console.log('     ', e.message); return false } }
ok('حفظ لقطة بعد الإشعار الموثق لا يرمي', safe(base, afterCredit) && newJournalEntries(wrap(afterCredit), wrap(base)).length === 1)
const dropped = structuredClone(afterCredit); delete dropped.projectExtracts[0].refunds[0].evidence
ok('ويرفض لقطة تسقط دليل إشعار محفوظاً', !safe(afterCredit, dropped))
const edited = structuredClone(afterCredit); edited.projectExtracts[0].refunds[0].evidence.taxNoticeReference = 'CN-99'
ok('ويرفض لقطة تغيّر مرجع الإشعار المحفوظ', !safe(afterCredit, edited))
const injected = structuredClone(afterCredit)
injected.projectExtracts[0].refunds = [...injected.projectExtracts[0].refunds, { ...injected.projectExtracts[0].refunds[0], journalEntryId: 999, amountMinor: 1000, taxShareMinor: 0, evidence: { version: 1, taxNoticeReference: 'CN-BAD', originalDocumentReference: null, settlementReference: null } }]
injected.projectExtracts[0].refundedMinor += 1000
ok('ويرفض إشعاراً محقوناً بمرجع ضريبي لإشعار بلا ضريبة معكوسة', !safe(afterCredit, injected))
const merged = JSON.parse(mergeConcurrentSnapshots(wrap(base), wrap(afterCredit), wrap({ ...base, prefs: { theme: 'dark' } })))
ok('دمج لقطة إشعار موثق مع تفضيلات جهاز آخر ينجح ويحفظ الدليل', merged.state.projectExtracts[0].refunds[0].evidence.taxNoticeReference === 'CN-12' && merged.state.prefs.theme === 'dark')

console.log('\n8️⃣ مدقق السلامة يرفض الدليل التالف عند القراءة ويقبل السجلات القديمة بلا دليل دون اختلاق')
const originals = S().projectExtracts
const intact = snap()
useDataStore.setState({ projectExtracts: originals.map((row) => row.id === ex1.id ? { ...row, refunds: row.refunds.map((r) => ({ ...r, evidence: { ...r.evidence, version: 2 } })) } : row) })
ok('نسخة دليل مجهولة تُرفض عند القراءة', (() => { try { S().assertProjectExtractRefunds(p1.id); return false } catch { return true } })())
useDataStore.setState({ projectExtracts: originals })
const legacy = structuredClone(intact)
legacy.projectExtracts.find((row) => row.id === ex1.id).refunds.forEach((r) => { delete r.evidence })
ok('حذف الدليل من سجل محفوظ يُرفض أيضاً (لا يُسقط دليل بإعادة الكتابة)', !safe(intact, legacy))
useDataStore.setState({ projectExtracts: legacy.projectExtracts })
ok('لكن قراءة سجل قديم بلا دليل لا تُرفض ولا تُختلق له قيم', (() => { try { S().assertProjectExtractRefunds(p1.id); return true } catch { return false } })() && S().projectExtracts.find((row) => row.id === ex1.id).refunds.every((r) => r.evidence === undefined))
useDataStore.setState({ projectExtracts: originals })

console.log('\n9️⃣ الضريبة في تقرير الإقرار تنخفض بحصة الإشعار المعكوسة فقط')
// المخرجات: مستخلص 1500 + نقدي 1500 + معفى 0 − (600 + 300 + 150) − 600 = 1350
ok(`مخرجات الإقرار = 1500 + 1500 − 1050 − 600 = ${output()}`, output() === 1350)

console.log('\n🔟 الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines} · المصادر: ${stats.sourceTypes.join(', ')}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
