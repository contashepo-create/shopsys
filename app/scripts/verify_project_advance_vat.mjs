/**
 * verify_project_advance_vat.mjs — الطبقة ③ من منهجية الفحص: **مطابقة المستند بالدفتر**
 * فحص دفعات المشاريع المقدمة وضريبة القبض (السعودية) — البند 3 من خطة التدقيق المحاسبي الشامل:
 * 1) دفعة سعودية بلا واقعة ضريبية موثقة (مستند عند القبض أو أساس مكتوب لعدم الاستحقاق) تُرفض بلا أثر.
 * 2) دفعة خاضعة شاملة/قبل الضريبة: الخزينة بالإجمالي · 2109 بالصافي · 2102 بالضريبة، وتاريخ الاستحقاق الأسبق.
 * 3) دفعة بلا ضريبة بأساس مكتوب: التزام فقط، والواقعة محفوظة للمراجعة.
 * 4) الواقعة الناقصة/المتناقضة (نسبة بلا مستند، تاريخ إصدار لاحق، نسبة صفر بلا أساس…) تُرفض.
 * 5) استرداد الدفعة من المستخلص بشامل حصتها الضريبية: 2109 بالصافي و2102 مديناً بالحصة، فلا تتكرر المخرجات.
 * 6) تعديل المستخلص يعيد حساب الحصة ويحفظ توزيعاً مطابقاً؛ والإلغاء يعيد الرصيد والحصة.
 * 7) رد الدفعة بمستند مستقل (CAR-####): 2109 صافي + 2102 حصة مقابل الخزينة بالإجمالي، بإشعار دائن إلزامي.
 * 8) الرفض الذري: رد فوق المتاح، بلا تأكيد/دليل/سبب، بتاريخ سابق، سنة مقفلة، إشعار لدفعة بلا ضريبة.
 * 9) الدفعة القديمة (بلا واقعة) لا تُعدَّل: قيدها واستردادها وردّها كما كانا بلا أي ضريبة.
 * 10) الحارس: حفظ/دمج اللقطات يقبل الحركة الموثقة ويرفض الحصة الضريبية بلا استرداد والمردود بلا مستند.
 * 11) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_project_advance_vat.mjs
 */
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, countryCode: 'SA', activityId: 'contracting', vatPercent: 15, taxRegistrationStatus: 'registered', completed: true } } }))

const { useDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { vatReport } = await import('../src/core/financialReports.ts')
const { advanceTaxPortion, planProjectAdvanceTax, isValidAdvanceTaxEvidence } = await import('../src/core/projectAdvanceTax.ts')
const { SOURCE_REFERENCE_COLLECTIONS, SOURCE_TYPE_VALUES } = await import('../src/core/sourceTypes.ts')
const { assertProjectFinancialHistoryPreserved } = await import('../src/core/projectFinancialHistoryGuard.ts')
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
const posted = (id) => entry(id).lines.map((l) => [l.accountCode, l.debit, l.credit]).filter((l) => l[1] || l[2])
const output = () => vatReport(S().journal, { from: '2000-01-01', to: '2999-12-31' }).outputVatMinor
const today = new Date().toISOString().slice(0, 10)
const project = (nameAr) => S().addProject({ nameAr, clientName: '', contractValueMinor: 1000000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
const taxed = { percent: 15, inclusive: true, documentKind: 'advance_tax_invoice', documentReference: 'VAT-ADV-100', issuedDate: today, basis: '' }
const untaxed = { percent: 0, inclusive: true, documentKind: 'none', documentReference: '', issuedDate: '', basis: 'ضمان أداء لا توريد — خطاب العميل 33' }
const snap = () => JSON.parse(JSON.stringify({ projects: S().projects, clientAdvances: S().clientAdvances, clientAdvanceRefunds: S().clientAdvanceRefunds ?? [], projectExtracts: S().projectExtracts, retentionReleases: S().retentionReleases, journal: S().journal, prefs: { theme: 'light' } }))
const wrap = (state) => JSON.stringify({ state })
const accepts = (name, previous, next) => { try { assertProjectFinancialHistoryPreserved(previous, next); return true } catch (e) { console.log(`     ${name}: ${e.message}`); return false } }

console.log('🧾 التأسيس: مشروعان سعوديان مسجلان للضريبة (15٪)')
const p1 = project('مشروع الخاضع'), p2 = project('مشروع آخر')
ok('المشروعان أُنشئا', p1.id > 0 && p2.id > p1.id)

console.log('\n1️⃣ دفعة سعودية بلا واقعة ضريبية موثقة تُرفض بلا أثر (السجلات السابقة لا تُعدَّل)')
throws('بلا واقعة ولا أساس', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 11500, treasury: '1101' }), /واقعة ضريبية موثقة/)
throws('بواقعة بلا تأكيد قراءتها', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 11500, treasury: '1101', taxFact: taxed }), /أكد قراءة الواقعة الضريبية/)
ok('لا دفعات ولا قيود بعد الرفض', S().clientAdvances.length === 0 && S().journal.length === 0)

console.log('\n2️⃣ دفعة خاضعة شاملة الضريبة: الخزينة بالإجمالي · 2109 بالصافي · 2102 بالضريبة')
S().receiveClientAdvance({ projectId: p1.id, amountMinor: 11500, treasury: '1101', taxFact: taxed, confirmed: true })
const a1 = S().clientAdvances[0]
ok('المقبوض 11500 = صافي 10000 + ضريبة 1500', a1.amountMinor === 11500 && a1.tax?.netMinor === 10000 && a1.tax?.vatMinor === 1500)
ok('القيد: 1101 مدين 11500 · 2109 دائن 10000 · 2102 دائن 1500', JSON.stringify(posted(a1.journalEntryId)) === JSON.stringify([['1101', 11500, 0], ['2109', 0, 10000], ['2102', 0, 1500]]))
ok('تاريخ الاستحقاق الضريبي = الأسبق (الإصدار أو القبض)', a1.tax?.taxPointDate === today && a1.tax?.documentReference === 'VAT-ADV-100')
ok('الواقعة المحفوظة سليمة وفق isValidAdvanceTaxEvidence', isValidAdvanceTaxEvidence(a1.tax) === true)
ok('مخرجات الإقرار 1500 عند القبض', output() === 1500)
ok('رصيد الدفعة المتاح 11500', S().getAdvanceBalance(p1.id) === 11500)

console.log('\n3️⃣ دفعة خاضعة قبل الضريبة: المقبوض = المبلغ + الضريبة')
S().receiveClientAdvance({ projectId: p2.id, amountMinor: 10000, treasury: '1101', taxFact: { ...taxed, inclusive: false, documentReference: 'VAT-ADV-200', issuedDate: '2020-01-01' }, confirmed: true })
const a2 = S().clientAdvances[1]
ok('المقبوض 11500 والاستحقاق تاريخ الإصدار الأسبق', a2.amountMinor === 11500 && a2.tax?.taxPointDate === '2020-01-01' && a2.tax?.inclusive === false)
ok('نفس خريطة القيد للدفعة الثانية', JSON.stringify(posted(a2.journalEntryId)) === JSON.stringify([['1101', 11500, 0], ['2109', 0, 10000], ['2102', 0, 1500]]))

console.log('\n4️⃣ دفعة بلا ضريبة بأساس مكتوب: التزام فقط بلا سطر 2102')
S().receiveClientAdvance({ projectId: p2.id, amountMinor: 5000, treasury: '1101', taxFact: untaxed, confirmed: true })
const a3 = S().clientAdvances[2]
ok('القيد: 1101 مدين 5000 · 2109 دائن 5000 فقط', JSON.stringify(posted(a3.journalEntryId)) === JSON.stringify([['1101', 5000, 0], ['2109', 0, 5000]]))
ok('الواقعة محفوظة: نسبة صفر، مستند none، الأساس المكتوب', a3.tax?.percent === 0 && a3.tax?.vatMinor === 0 && a3.tax?.documentKind === 'none' && a3.tax?.basis === untaxed.basis && isValidAdvanceTaxEvidence(a3.tax))
ok('مخرجات الإقرار لم تتغير', output() === 3000)

console.log('\n5️⃣ الواقعة الناقصة أو المتناقضة تُرفض ذرياً')
throws('نسبة بلا مستند ضريبي', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...taxed, documentKind: 'none' }, confirmed: true }), /فاتورة أو إشعار ضريبي/)
throws('نسبة بلا مرجع مستند', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...taxed, documentReference: ' ' }, confirmed: true }), /مرجع المستند الضريبي/)
throws('نسبة بلا تاريخ إصدار', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...taxed, issuedDate: '' }, confirmed: true }), /تاريخ إصدار المستند الضريبي/)
throws('تاريخ الإصدار لاحق للقبض (تأخير الاستحقاق)', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...taxed, issuedDate: '2999-01-01' }, confirmed: true }), /لاحق لتاريخ القبض/)
throws('نسبة صفر بلا أساس مكتوب', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...untaxed, basis: '' }, confirmed: true }), /أساس عدم استحقاق/)
throws('نسبة صفر مع مستند ضريبي', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...untaxed, documentKind: 'advance_notice', documentReference: 'N-1', issuedDate: today }, confirmed: true }), /نسبة الضريبة صفر مع مستند/)
throws('نسبة خارج النطاق', () => S().receiveClientAdvance({ projectId: p1.id, amountMinor: 1000, treasury: '1101', taxFact: { ...taxed, percent: 115 }, confirmed: true }), /بين 0 و100/)
throws('مبلغ أصغر من وحدة ضريبية لا يُسجَّل بوهم نسبة', () => planProjectAdvanceTax({ enteredMinor: 3, fact: { ...taxed, inclusive: false }, receiptDate: today }), /الضريبة المحتسبة للدفعة صفر/)
ok('عدد الدفعات باقٍ على ثلاث', S().clientAdvances.length === 3)

console.log('\n6️⃣ استرداد الدفعة الخاضعة من المستخلص بشامل حصتها الضريبية — لا تكرار للمخرجات')
const preRecovery = snap()
const ex1 = S().addProjectExtract({ projectId: p1.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 5750 })
ok('المستخلص: 20000 + 3000 ضريبة = 23000 مستحق', ex1.totals.grossMinor === 20000 && ex1.totals.vatMinor === 3000 && ex1.totals.dueMinor === 23000)
ok('القيد: 1101 مدين 17250 · 2109 مدين 5000 · 2102 مدين 750 · 4107 دائن 20000 · 2102 دائن 3000', JSON.stringify(posted(ex1.journalEntryId)) === JSON.stringify([['1101', 17250, 0], ['2109', 5000, 0], ['2102', 750, 0], ['4107', 0, 20000], ['2102', 0, 3000]]))
ok('التوزيع موثق بالحصة الضريبية: {الدفعة 1، 5750، ضريبة 750}', JSON.stringify(ex1.advanceAllocations) === JSON.stringify([{ advanceId: a1.id, journalEntryId: a1.journalEntryId, amountMinor: 5750, vatMinor: 750 }]))
ok('الدفعة: مسترد 5750 منه ضريبة 750، والمتاح 5750', S().clientAdvances[0].recoveredMinor === 5750 && S().clientAdvances[0].recoveredVatMinor === 750 && S().getAdvanceBalance(p1.id) === 5750)
ok('مخرجات الإقرار: 1500 + 1500 + 0 + 3000 − 750 = 5250 (الحصة المستردة لا تتكرر)', output() === 5250)
ok('رصيد الخزينة = المقبوض + صافي المستخلص النقدي', bal('1101') === 11500 + 11500 + 5000 + 17250)
throws('استرداد أكبر من المتاح يُرفض', () => S().addProjectExtract({ projectId: p1.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 5751 }), /أكبر من رصيد الدفعات/)

console.log('\n7️⃣ تعديل المستخلص يعيد حساب الحصة ويحفظ توزيعاً مطابقاً؛ الإلغاء يعيد الرصيد والحصة')
const ex1Edited = S().editProjectExtract({ extractId: ex1.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال معدلة', reason: 'تصحيح الاسترداد', advanceRecoveryMinor: 2300 })
ok('بعد التعديل: 2109 مدين 2000 · 2102 مدين 300', JSON.stringify(posted(ex1Edited.journalEntryId)) === JSON.stringify([['1101', 20700, 0], ['2109', 2000, 0], ['2102', 300, 0], ['4107', 0, 20000], ['2102', 0, 3000]]))
ok('التوزيع الجديد {2300، ضريبة 300} والدفعة مستردة 2300/300', JSON.stringify(ex1Edited.advanceAllocations) === JSON.stringify([{ advanceId: a1.id, journalEntryId: a1.journalEntryId, amountMinor: 2300, vatMinor: 300 }]) && S().clientAdvances[0].recoveredMinor === 2300 && S().clientAdvances[0].recoveredVatMinor === 300)
ok('القيد الأصلي معلوم بالعكس بقيد عكسي صريح', entry(ex1.journalEntryId).reversedByEntryId != null && entry(entry(ex1.journalEntryId).reversedByEntryId)?.reversesEntryId === ex1.journalEntryId)
const ex1Cleared = S().editProjectExtract({ extractId: ex1.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال معدلة', reason: 'إلغاء الاسترداد', advanceRecoveryMinor: 0 })
ok('الإلغاء: لا توزيع، والدفعة مستردة 0/0', (ex1Cleared.advanceRecoveryMinor ?? 0) === 0 && (ex1Cleared.advanceAllocations ?? []).length === 0 && S().clientAdvances[0].recoveredMinor === 0 && S().clientAdvances[0].recoveredVatMinor === 0)
const ex1Final = S().editProjectExtract({ extractId: ex1.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', reason: 'إعادة الاسترداد', advanceRecoveryMinor: 5750 })
ok('إعادة الاسترداد تعيد الحصة 750 بالضبط', S().clientAdvances[0].recoveredVatMinor === 750 && ex1Final.advanceAllocations[0].vatMinor === 750)
ok('مخرجات الإقرار بعد سلسلة التعديلات = 1500 + 1500 + 3000 − 750', output() === 5250)
const afterRecovery = snap()

console.log('\n8️⃣ رد الدفعة الخاضعة بمستند مستقل CAR-####: 2109 صافي + 2102 حصة مقابل الخزينة بالإجمالي')
const refundBase = { advanceId: a1.id, amountMinor: 5750, treasury: '1101', evidenceReference: 'TRF-9', reason: 'إنهاء التعاقد', confirmed: true }
throws('رد ضريبة بلا إشعار دائن يُرفض', () => S().refundClientAdvance({ ...refundBase, taxNoticeReference: null }), /الإشعار الدائن الضريبي/)
ok('لا مستندات رد بعد الرفض', (S().clientAdvanceRefunds ?? []).length === 0)
const refund = S().refundClientAdvance({ ...refundBase, taxNoticeReference: 'CN-7' })
const afterRefund = snap()
ok('المستند CAR-0001: 5750 = صافي 5000 + ضريبة 750', refund.number === 'CAR-0001' && refund.amountMinor === 5750 && refund.netMinor === 5000 && refund.vatMinor === 750)
ok('القيد: 2109 مدين 5000 · 2102 مدين 750 · 1101 دائن 5750', JSON.stringify(posted(refund.journalEntryId)) === JSON.stringify([['2109', 5000, 0], ['2102', 750, 0], ['1101', 0, 5750]]))
ok('القيد مصدره client_advance_refund ومجموعته clientAdvanceRefunds', entry(refund.journalEntryId).sourceType === 'client_advance_refund' && entry(refund.journalEntryId).sourceCollection === 'clientAdvanceRefunds' && SOURCE_REFERENCE_COLLECTIONS.client_advance_refund === 'clientAdvanceRefunds' && SOURCE_TYPE_VALUES.includes('client_advance_refund'))
ok('المستند يحفظ الدليل والإشعار والسبب ولقطة الواقعة والأصل', S().clientAdvanceRefunds[0].evidenceReference === 'TRF-9' && S().clientAdvanceRefunds[0].taxNoticeReference === 'CN-7' && S().clientAdvanceRefunds[0].reason === 'إنهاء التعاقد' && S().clientAdvanceRefunds[0].originEntryId === a1.journalEntryId && S().clientAdvanceRefunds[0].taxEvidenceSnapshot?.vatMinor === 1500 && S().clientAdvanceRefunds[0].confirmed === true)
ok('الدفعة: مردود 5750 منه ضريبة 750، والمتاح صفر (مسترد 5750 + مردود 5750)', S().clientAdvances[0].refundedMinor === 5750 && S().clientAdvances[0].refundedVatMinor === 750 && S().getAdvanceBalance(p1.id) === 0)
const p1Lines = S().journal.filter((e) => [a1.journalEntryId, ex1Final.journalEntryId, ex1.journalEntryId, ex1Edited.journalEntryId, ex1Cleared.journalEntryId, refund.journalEntryId].includes(e.id) && (e.reversedByEntryId == null))
const net2109 = p1Lines.flatMap((e) => e.lines).filter((l) => l.accountCode === '2109').reduce((s, l) => s + l.debit - l.credit, 0)
ok('2109 للمشروع الأول صافي صفر (القيود الحية فقط)', net2109 === 0, `net2109=${net2109}`)
ok('مخرجات الإقرار: 1500 + 1500 + 3000 − 750 − 750 = 4500', output() === 4500)
ok('رصيد الخزينة = 11500 + 11500 + 5000 + 17250 − 5750', bal('1101') === 11500 + 11500 + 5000 + 17250 - 5750)

console.log('\n9️⃣ الرفض الذري لرد غير موثق أو خارج المتاح أو في سنة مقفلة')
const ok_ = { advanceId: a2.id, amountMinor: 1000, treasury: '1101', evidenceReference: 'TRF-10', taxNoticeReference: 'CN-8', reason: 'سبب', confirmed: true }
throws('رد فوق المتاح', () => S().refundClientAdvance({ ...ok_, amountMinor: 11501 }), /أكبر من المتاح/)
throws('رد بلا تأكيد', () => S().refundClientAdvance({ ...ok_, confirmed: false }), /أكد وقوع رد الدفعة/)
throws('رد بلا دليل', () => S().refundClientAdvance({ ...ok_, evidenceReference: '' }), /مرجع مستند الرد وسببه/)
throws('رد بلا سبب', () => S().refundClientAdvance({ ...ok_, reason: ' ' }), /مرجع مستند الرد وسببه/)
throws('رد بتاريخ يسبق القبض', () => S().refundClientAdvance({ ...ok_, date: '2020-01-01' }), /يسبق تاريخ قبض الدفعة/)
throws('رد بتاريخ مستقبلي', () => S().refundClientAdvance({ ...ok_, date: '2999-01-01' }), /في المستقبل/)
throws('رد بقيمة غير صحيحة', () => S().refundClientAdvance({ ...ok_, amountMinor: 1.5 }), /قيمة رد الدفعة غير صالحة/)
throws('إشعار ضريبي لدفعة بلا ضريبة', () => S().refundClientAdvance({ ...ok_, advanceId: a3.id, taxNoticeReference: 'CN-9' }), /لا يحمل ضريبة/)
const fiscalBackup = useAppStore.getState().fiscalYears
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: 'سنة 2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'closed' }] })
throws('رد داخل سنة مالية مقفلة', () => S().refundClientAdvance({ ...ok_ }), /مقفلة/)
useAppStore.setState({ fiscalYears: fiscalBackup })
ok('لا مستندات رد إضافية بعد سلسلة الرفض', (S().clientAdvanceRefunds ?? []).length === 1)
const refund2 = S().refundClientAdvance({ ...ok_ })
ok('الرد الثاني على دفعة بلا استرداد: صافي 870 + ضريبة 130 = 1000', refund2.number === 'CAR-0002' && refund2.netMinor === 870 && refund2.vatMinor === 130 && refund2.journalEntryId > refund.journalEntryId)
const refund3 = S().refundClientAdvance({ ...ok_, advanceId: a3.id, amountMinor: 5000, taxNoticeReference: null, evidenceReference: 'TRF-11' })
ok('رد دفعة بلا ضريبة: 2109 مدين 5000 · 1101 دائن 5000 فقط، والإشعار فارغ', JSON.stringify(posted(refund3.journalEntryId)) === JSON.stringify([['2109', 5000, 0], ['1101', 0, 5000]]) && S().clientAdvanceRefunds[2].taxNoticeReference === null)

console.log('\n🔟 الدفعة القديمة (بلا واقعة ضريبية) لا تُعدَّل: قيدها واستردادها وردّها كما كانا')
const setupSa = useAppStore.getState().setup
useAppStore.setState({ setup: { ...setupSa, countryCode: 'EG' }, companySetup: { ...setupSa, countryCode: 'EG' } })
const legacyProject = project('مشروع قديم')
S().receiveClientAdvance({ projectId: legacyProject.id, amountMinor: 3000, treasury: '1101' })
const legacy = S().clientAdvances.at(-1)
ok('الدفعة القديمة بلا حقل ضريبة وقيد من سطرين', !('tax' in legacy) && JSON.stringify(posted(legacy.journalEntryId)) === JSON.stringify([['1101', 3000, 0], ['2109', 0, 3000]]))
const legacyExtract = S().addProjectExtract({ projectId: legacyProject.id, grossMinor: 4000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 1200 })
ok('استردادها بلا سطر 2102 مدين وبلا حصة في التوزيع', JSON.stringify(posted(legacyExtract.journalEntryId)) === JSON.stringify([['1101', 3400, 0], ['2109', 1200, 0], ['4107', 0, 4000], ['2102', 0, 600]]) && legacyExtract.advanceAllocations[0].vatMinor === undefined)
const legacyRefund = S().refundClientAdvance({ advanceId: legacy.id, amountMinor: 500, treasury: '1101', evidenceReference: 'TRF-12', reason: 'سبب', confirmed: true })
ok('ردها بلا ضريبة: 2109 مدين 500 · 1101 دائن 500', JSON.stringify(posted(legacyRefund.journalEntryId)) === JSON.stringify([['2109', 500, 0], ['1101', 0, 500]]) && legacyRefund.vatMinor === 0)
useAppStore.setState({ setup: setupSa, companySetup: setupSa })

console.log('\n1️⃣1️⃣ الحارس: حفظ اللقطة ودمجها يقبل الحركة الموثقة ويرفض المختلَق')
const safeSave = (previous, next) => { try { newJournalEntries(wrap(next), wrap(previous)); return true } catch (e) { console.log('     ', e.message); return false } }
ok('حفظ مباشر بعد استرداد خاضع بالحصة الضريبية لا يرمي', safeSave(preRecovery, afterRecovery))
ok('حفظ مباشر بعد رد الدفعة لا يرمي', safeSave(afterRecovery, afterRefund))
ok('حارس التاريخ المالي يقبل الاسترداد الموثق بحصته', accepts('استرداد', preRecovery, afterRecovery))
ok('حارس التاريخ المالي يقبل الرد بمستند وقيد مطابقين', accepts('رد', afterRecovery, afterRefund))
const tamperedVat = structuredClone(afterRecovery); tamperedVat.clientAdvances[0].recoveredVatMinor = 751
ok('ويرفض حصة مستردة لا تطابق توزيع المستخلص', !accepts('حصة غير مطابقة (مرفوضة كما يجب)', preRecovery, tamperedVat))
const vatOnly = structuredClone(preRecovery); vatOnly.clientAdvances[0].recoveredVatMinor = 750
ok('ويرفض حصة ضريبية تغيّرت دون استرداد', !accepts('حصة بلا استرداد (مرفوضة كما يجب)', preRecovery, vatOnly))
const noDoc = structuredClone(afterRefund); noDoc.clientAdvanceRefunds = []
ok('ويرفض مردوداً بلا مستندات (إسقاط المستند مع بقاء المردود)', !accepts('مردود بلا مستند (مرفوضة كما يجب)', afterRecovery, noDoc))
const noNotice = structuredClone(afterRefund); noNotice.clientAdvanceRefunds[0].taxNoticeReference = null
ok('ويرفض مستند رد ضريبة بلا إشعار دائن', !accepts('بلا إشعار (مرفوضة كما يجب)', afterRecovery, noNotice))
const excess = structuredClone(afterRefund); excess.clientAdvances[0].refundedVatMinor = 1400
ok('ويرفض حصة مردودة تتجاوز ضريبة الدفعة', !accepts('حصة زائدة (مرفوضة كما يجب)', afterRecovery, excess))
const concurrent = structuredClone(afterRecovery); concurrent.prefs = { theme: 'dark' }
const merged = JSON.parse(mergeConcurrentSnapshots(wrap(afterRecovery), wrap(afterRefund), wrap(concurrent)))
ok('دمج لقطة فيها رد مع تفضيلات جهاز آخر ينجح ويحفظ المستند', merged.state.clientAdvanceRefunds.length === 1 && merged.state.clientAdvances[0].refundedMinor === 5750 && merged.state.prefs.theme === 'dark')
const doubleRefund = structuredClone(afterRefund)
doubleRefund.clientAdvanceRefunds = [...doubleRefund.clientAdvanceRefunds, { ...doubleRefund.clientAdvanceRefunds[0], id: 99, number: 'CAR-0099', amountMinor: 1000, netMinor: 870, vatMinor: 130 }]
doubleRefund.clientAdvances = doubleRefund.clientAdvances.map(row => row.id === a1.id ? { ...row, refundedMinor: 6750, refundedVatMinor: 880 } : row)
ok('دمج لقطة تحمل مردوداً آخر للدفعة نفسها يُرفض بدل اختلاق توزيع', (() => { try { mergeConcurrentSnapshots(wrap(afterRecovery), wrap(afterRefund), wrap(doubleRefund)); return false } catch (e) { return /تعارض|قيد|لا يطابق|مردود/.test(String(e.message)) } })())
const plan = planProjectAdvanceTax({ enteredMinor: 9999, fact: { ...taxed, documentReference: 'X' }, receiptDate: today })
let rec = 0, recVat = 0, ref = 0, refVat = 0
for (const [side, amount] of [['recover', 1000], ['refund', 2000], ['recover', 3000], ['refund', 2000], ['recover', 1000], ['refund', 999]]) {
  const vat = advanceTaxPortion(plan.evidence, { recoveredMinor: rec, recoveredVatMinor: recVat, refundedMinor: ref, refundedVatMinor: refVat }, side, amount)
  if (side === 'recover') { rec += amount; recVat += vat } else { ref += amount; refVat += vat }
}
ok(`حصص الضريبة الجزئية بين الاسترداد والرد تتكامل لضريبة الدفعة كاملة (${recVat + refVat} = ${plan.evidence.vatMinor})`, rec + ref === 9999 && recVat + refVat === plan.evidence.vatMinor)

console.log('\n1️⃣2️⃣ الثوابت العشر على كل القيود')
const { errors, warnings, stats } = checkInvariants(S())
ok('لا خطأ في الثوابت العشر', errors.length === 0, errors.join(' | '))
ok('كل القيود متوازنة', S().journal.every((e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0))
console.log(`   القيود: ${stats.entries} · السطور: ${stats.lines} · المصادر: ${stats.sourceTypes.join(', ')}`)
if (warnings.length) console.log(`   تنبيات (غير حاجزة): ${warnings.join(' | ')}`)

console.log(`\n${fail === 0 ? '🎉' : '💥'} النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
if (fail) process.exit(1)
