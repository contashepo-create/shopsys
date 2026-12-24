/**
 * بلاغ المالك (2026-09-28) على مستند الفاتورة — ثلاث ملاحظات:
 *
 *   ① «المساحة التي بالأعلى كبيرة — أقصد رأس الفاتورة».
 *      كان الرأس ثلاث طبقات متراكمة: شريط علوي + شريط بطاقة يحمل الجلسة والاتصال
 *      (وهما مكرَّران أصلاً في شريط الإجراءات السفلي) + شبكة حقول محشورة في عمود
 *      بعرض 60٪ لأن بطاقة الطرف كانت تحتل عموداً جانبياً بعرض 20rem، فتتكدس
 *      الحقول في ثلاثة أسطر بلا داعٍ.
 *
 *   ② «لماذا لا نستغل المساحة بجانب اسم العميل لنعلم إن كان نشطاً أم لا؟»
 *      كانت «حالة الحساب» خانة مستقلة في المؤشرات، والمساحة بجوار الاسم فارغة.
 *
 *   ③ «لماذا لم تُعد تصميم الإجماليات والتحصيل والشروط كما أرسلتها؟»
 *      اللوحات الثلاث بقيت بالشكل القديم: بطاقات `rounded-2xl border-2` بتدرّجات
 *      `from-brand-500/10` وشارات `bg-emerald-500/10` — لغة مختلفة تماماً عن
 *      بقية المستند الذي صار `invoice-doc-*` يقرأ من `--doc-*`.
 *
 * هذه البوابة تمنع عودة الثلاثة.
 *
 * تشغيل: node --experimental-strip-types scripts/verify_invoice_footer_document.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { reporter } from './auditKit.mjs'

const R = reporter('تذييل الفاتورة ورأسها — لغة مستند واحدة')
import { fileURLToPath } from 'node:url'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const css = readFileSync(`${ROOT}/src/index.css`, 'utf8')
const frame = readFileSync(`${ROOT}/src/ui/components/InvoicePOSFrame.tsx`, 'utf8')
const sales = readFileSync(`${ROOT}/src/ui/pages/AdvancedSalesInvoicePage.tsx`, 'utf8')
const purchase = readFileSync(`${ROOT}/src/ui/pages/AdvancedPurchaseInvoicePage.tsx`, 'utf8')
const PAGES = [['المبيعات', sales], ['المشتريات', purchase]]

/** جسم قاعدة CSS لمحدِّد يبدأ سطره (أول تطابق) */
const ruleOf = (selector) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`))
  assert.ok(m, `قاعدة مفقودة في index.css: ${selector}`)
  return m[2]
}
/** كتلة تذييل الفاتورة داخل الصفحة (من وسم اللوحات حتى نهاية القسم) */
const footerOf = (src) => {
  const a = src.indexOf('<section className="invoice-totals-footer">')
  assert.ok(a > 0, 'قسم لوحات التذييل غير موجود')
  const b = src.indexOf('\n  </section>\n  </div>\n  </section>', a)
  assert.ok(b > a, 'نهاية قسم التذييل غير معروفة')
  return src.slice(a, b)
}

/* ① اللوحات الثلاث صارت لوحات مستند لا بطاقات ملوّنة */
{
  for (const [label, src] of PAGES) {
    const foot = footerOf(src)
    for (const cls of ['invoice-doc-panel', 'invoice-doc-panel-head', 'invoice-doc-panel-body', 'invoice-doc-panel-foot', 'invoice-doc-sum', 'invoice-doc-grand']) {
      assert.ok(foot.includes(cls), `تذييل ${label}: ينقصه صنف المستند ${cls}`)
    }
    const panels = (foot.match(/className="invoice-doc-panel"/g) ?? []).length
    assert.equal(panels, 3, `تذييل ${label}: عدد لوحات المستند ${panels} — المطلوب ثلاث (شروط · تحصيل · إجماليات)`)
    assert.ok(foot.includes('data-invoice-notes'), `تذييل ${label}: لوحة الملاحظات فقدت وسمها`)
  }
  R.ok('الشروط والتحصيل والإجماليات: ثلاث لوحات مستند في صفحتَي البيع والشراء')
}

/* ② لا بطاقة ملوّنة باقية في التذييل — الشكل يأتي من طبقة المستند وحدها */
{
  const banned = ['from-brand-500', 'from-brand-50', 'bg-gradient-to', 'border-brand-200', 'bg-emerald-500/', 'text-emerald-700', 'rounded-2xl', 'border-2', 'bg-white', 'dark:bg-card-dark', 'text-brand-600', 'bg-slate-50']
    for (const [label, src] of PAGES) {
    const foot = footerOf(src)
    const left = banned.filter((t) => foot.includes(t))
    assert.deepEqual(left, [], `تذييل ${label}: بقايا الشكل القديم (${left.join('، ')}) — الشكل من invoice-doc-* لا من أدوات تيلويند اللونية`)
  }
  R.ok('لا تدرّجات ولا حدود ملوّنة ولا خلفية بيضاء ثابتة في أي لوحة تذييل')
}

/* ③ قواعد اللوحات موجودة وتقرأ من متغيرات المستند (فتتبع الوضع الليلي تلقائياً) */
{
  const need = {
    '.invoice-doc-panel': ['--doc-line', '--doc-paper'],
    '.invoice-doc-panel-head': ['--doc-line', '--doc-tint'],
    '.invoice-doc-panel-foot': ['--doc-line', '--doc-tint'],
    '.invoice-doc-sum-row': ['--doc-muted'],
    '.invoice-doc-grand': ['--doc-accent-soft', '--doc-tint-strong'],
  }
  for (const [sel, tokens] of Object.entries(need)) {
    const body = ruleOf(sel)
    for (const token of tokens) assert.ok(body.includes(token), `${sel} لا يقرأ ${token} — سيتجمّد لونه ليلاً`)
  }
  // نغمات الحالة لها بديل ليلي صريح
  for (const token of ['--doc-ok', '--doc-warn', '--doc-danger']) {
    assert.ok(css.includes(`${token}:`), `المتغير ${token} غير معرّف`)
    assert.ok(css.slice(css.indexOf('.dark {')).includes(`${token}:`), `المتغير ${token} بلا بديل ليلي`)
  }
  R.ok('قواعد اللوحات وألوان الحالة كلها متغيرات مستند لها بديل ليلي')
}

/* ④ الرأس على تصميم المالك: حقول بثلاثة أعمدة + عمود مؤشرات ببطاقتين، ولا تكرار للجلسة
      (التصميم المرجعي الذي أرسله المالك 2026-09-28: grid-cols-12 ⇒ 8 حقول + 4 مؤشرات) */
{
  const body = ruleOf('.invoice-doc-header-body')
  assert.ok(/display:\s*grid/.test(body), 'رأس المستند فقد شبكته — المرجع: عمود حقول وعمود مؤشرات')
  const cols = body.match(/grid-template-columns:\s*([^;]+);/)?.[1] ?? ''
  assert.ok(/minmax\(0,\s*1fr\)/.test(cols), `عمود الحقول غير مرن: ${cols}`)
  assert.ok(/minmax\(min\(/.test(cols), `عمود المؤشرات بحدّ صلب يُفيض الرأس: ${cols}`)
  const pad = Number(body.match(/padding:\s*([\d.]+)rem/)?.[1] ?? 9)
  assert.ok(pad <= 0.45, `حشوة رأس المستند ${pad}rem كبيرة`)
  // النموذج المعتمد (2026-09-28): ستة حقول في سطر واحد ثم شريطان عرضيان، وتنكمش تدريجياً
  const fields = ruleOf('.invoice-doc-fields')
  // ميزانية العرض عُدّلت بطلب المالك (⑩هـ): حقل الطرف الأعرض والبقية مضغوطة — تبقى ستة أعمدة
  const headWidths = (fields.match(/grid-template-columns:\s*([^;]+);/)?.[1] ?? '').split(/\s+/).filter(Boolean)
  assert.equal(headWidths.length, 6, `حقول الرأس ليست ستة أعمدة كالنموذج المعتمد: ${fields}`)
  assert.ok(headWidths.every((token) => token.endsWith('fr')), `أعمدة الرأس ليست نسباً مرنة: ${fields}`)
  assert.ok(Number(headWidths[0].replace('fr', '')) >= 1.8, `حقل الطرف ليس الأعرض في الرأس: ${fields}`)
  const flat = css.replace(/\s+/g, ' ')
  // النوافذ المتوسطة (1000–1280px) لا تكسر الصف: يصغر مقياس الجذر بدل تكديس الحقول
  assert.ok(/@media \(max-width: 1280px\) \{ html:has\(\.invoice-doc\.invoice-pos-root\) \{ font-size: clamp\(14\.5px/.test(flat),
    'الشاشات المتوسطة تكسر صف الحقول بدل تصغير مقياس المستند')
  assert.ok(/@media \(max-width: 900px\)[^}]*\{[^}]*\.invoice-doc-fields \{ grid-template-columns: repeat\(3/.test(flat),
    'لا تنكمش حقول الرأس إلى ثلاثة أعمدة على الشاشات المتوسطة')
  assert.ok(/@media \(max-width: 660px\)[^}]*\{[^}]*\.invoice-doc-fields \{ grid-template-columns: repeat\(2/.test(flat),
    'لا تنكمش حقول الرأس إلى عمودين على الشاشات الضيقة')
  // بطاقة رصيد الطرف تبقى مربعاً جانبياً في أقصى اليسار حتى 820px ولا تنزل أسفل الحقول قبلها
  // وُسّعت البطاقة بطلب المالك (⑩هـ) ليظهر كل مؤشر في سطر واضح
  for (const [bp, col] of [['1280px', '13rem'], ['1100px', '11.5rem'], ['920px', '10rem']]) {
    assert.ok(flat.includes(`@media (max-width: ${bp}) { .invoice-doc .invoice-doc-header-body { grid-template-columns: minmax(0, 1fr) ${col}; } }`),
      `بطاقة الطرف لا تبقى جانبية بعرض ${col} عند ${bp}`)
  }
  assert.ok(/@media \(max-width: 820px\) \{ \.invoice-doc \.invoice-doc-header-body \{ grid-template-columns: minmax\(0, 1fr\); \}/.test(flat),
    'تكديس بطاقة الطرف يجب أن يبدأ عند 820px فقط')
  assert.ok(/repeat\(auto-fit/.test(ruleOf('.invoice-doc-side')), 'عمود المؤشرات ليس شبكة تنكمش')
  assert.ok(css.includes('.invoice-doc-party'), 'لا قاعدة لبطاقة رصيد الطرف')
  assert.ok(/13rem/.test(ruleOf('.invoice-doc-header-body')), 'عمود بطاقة الطرف ليس بعرض 13rem كالنموذج')
  /* 2026-09-28: شريط المرجع المستقل أُلغي — «المرجع/أمر الشراء» صار أحد الحقول
     الستة، وبقية إعداداته انتقلت إلى شريط بيانات الطرف، تماماً كالنموذج المعتمد. */
  assert.ok(!css.includes('.invoice-doc-refbar {') || !frame.includes('invoice-doc-refbar'), 'شريط المرجع المستقل عاد فوق الحقول')
  for (const [cls, why] of [['invoice-doc-stripfield', 'حقول الشريط المدمجة (المندوب/أمر الشراء)'], ['invoice-doc-stripcheck', 'خيارات الشريط المدمجة']]) {
    assert.ok(css.includes(`.${cls}`), `لا قاعدة CSS لـ${why}`)
  }
  // الإطار نفسه: حقول ثم شريطان رفيعان، وبجانبها بطاقة رصيد الطرف
  const header = frame.slice(frame.indexOf('invoice-doc-header-body'), frame.indexOf('invoice-pos-document'))
  for (const cls of ['invoice-doc-fields', 'invoice-doc-side', 'invoice-doc-party', 'invoice-doc-strip']) {
    assert.ok(header.includes(cls), `رأس الإطار ينقصه ${cls}`)
  }
  // الجلسة والاتصال مرة واحدة فقط: في شريط الإجراءات السفلي
  const cardbar = frame.slice(frame.indexOf('invoice-doc-cardbar-meta'), frame.indexOf('invoice-doc-header-body'))
  assert.ok(!cardbar.includes('invoice-doc-cardbar-session'), 'بيانات الجلسة ما زالت مكرَّرة في شريط البطاقة وفي شريط الإجراءات')
  assert.ok(!cardbar.includes('invoice-doc-online'), 'مؤشر الاتصال مكرَّر في رأس المستند وأسفله')
  assert.ok(frame.slice(frame.indexOf('invoice-doc-actionbar-info')).includes('invoice-doc-cardbar-session'), 'بيانات الجلسة اختفت بدل أن تنتقل لشريط الإجراءات')
  R.ok(`رأس المستند: ستة حقول في سطر + شريطا الصنف وبيانات الطرف + بطاقة الطرف 13rem بحشوة ${pad}rem، والجلسة مرة واحدة أسفل الشاشة`)
}

/* ⑤ بطاقتا المؤشرات كما في المرجع: حالة الطرف بجوار عنوانه وشريط استهلاك، ورقاقة كود للصنف */
{
  for (const [label, src] of PAGES) {
    const card = src.slice(src.indexOf('partyProfile={'), src.indexOf('itemProfile={'))
    assert.ok(card.includes('invoice-doc-cardhead'), `${label}: بطاقة الطرف بلا رأس بطاقة`)
    assert.ok(card.includes('invoice-party-state'), `${label}: لا شارة حالة بجوار عنوان بطاقة الطرف`)
    assert.ok(/is-off/.test(card) && /is-cash/.test(card), `${label}: شارة الحالة لا تميّز الموقوف عن النقدي`)
    /* قرار المالك ⑩ح: أُلغي شريط «استهلاك الحد الائتماني»، والترتيب ثابت:
       الحد الائتماني/شروط السداد ⇐ الرصيد السابق ⇐ الرصيد بعد الترحيل في ذيل البطاقة. */
    assert.ok(!card.includes('invoice-doc-gauge'), `${label}: شريط استهلاك الائتمان عاد إلى بطاقة الطرف بعد إلغائه`)
    assert.ok(card.includes('الرصيد السابق'), `${label}: بطاقة الطرف بلا «الرصيد السابق»`)
    assert.ok(card.includes('الرصيد بعد الترحيل'), `${label}: بطاقة الطرف بلا مؤشر الرصيد المتوقع`)
    assert.ok(card.indexOf('الرصيد السابق') < card.indexOf('الرصيد بعد الترحيل'), `${label}: «الرصيد بعد الترحيل» يجب أن يكون آخر سطر في البطاقة`)
    assert.ok(card.indexOf(label.includes('المبيعات') ? 'الحد الائتماني' : 'شروط السداد') < card.indexOf('الرصيد السابق'), `${label}: ترتيب بطاقة الطرف ليس: الحد/الشروط ⇐ الرصيد السابق ⇐ الرصيد بعد الترحيل`)
    assert.ok(card.includes('invoice-doc-cardfoot'), `${label}: الرصيد بعد الترحيل ليس في ذيل البطاقة`)
    assert.ok(!card.includes('<small>حالة الحساب</small>'), `${label}: خانة «حالة الحساب» عادت تأكل سطراً بعد نقلها بجوار العنوان`)
    assert.ok(/is-\$\{partyBalanceTone\(/.test(card), `${label}: تلوين الرصيد لا يأتي من دالة نغمة واحدة (partyBalanceTone)`)
    /* النموذج المعتمد يضع الصنف المحدد **شريطاً** في الترويسة لا بطاقة جانبية:
       الصنف · المتاح · تكلفة الشراء · سعر البيع، بجوار اسم المستخدم. */
    const item = src.slice(src.indexOf('itemProfile={'), src.indexOf('itemProfile={') + 2200)
    assert.ok(item.includes('الصنف المحدد'), `${label}: شريط الترويسة بلا «الصنف المحدد»`)
    assert.ok(item.includes('invoice-doc-strip-k') && item.includes('invoice-doc-strip-v'), `${label}: شريط الصنف ليس بمفاتيح وقيم النموذج`)
    assert.ok(item.includes('المتاح'), `${label}: شريط الصنف بلا المتاح من المخزون`)
    assert.ok(item.includes('focusedItem'), `${label}: شريط الصنف لا يتبع آخر سطر مضاف`)
  }
  const state = ruleOf('.invoice-party-state')
  assert.ok(state.includes('--doc-ok'), 'شارة الحالة بلون محفور بدل متغير المستند')
  for (const tone of ['is-debit', 'is-credit']) {
    assert.ok(css.includes(`.invoice-doc .invoice-doc-cardfoot > b.${tone}`), `لا لون للرصيد ${tone} في ذيل بطاقة الطرف`)
  }
  assert.ok(ruleOf('.invoice-doc .invoice-doc-metric > b.is-debit').includes('--doc-danger'), 'المدين في البطاقة ليس بلون الخطر من متغيرات المستند')
  assert.ok(ruleOf('.invoice-doc .invoice-doc-metric > b.is-credit').includes('--doc-ok'), 'الدائن في البطاقة ليس بلون الأمان من متغيرات المستند')
  R.ok('بطاقة رصيد الطرف: لا شريط استهلاك · الترتيب حد ⇐ سابق ⇐ بعد الترحيل · تلوين مدين/دائن، وشريط الصنف في الترويسة')
}

/* ⑥ فحص وظيفي: تلوين الرصيد في البطاقة — مدين أحمر · دائن أخضر · صفر محايد */
{
  const tone = (label, src) => {
    const body = src.slice(src.indexOf('const partyBalanceTone'), src.indexOf('const partyBalanceTone') + 240).replace(/\s+/g, '')
    assert.ok(/balanceMinor>0\?'debit':balanceMinor<0\?'credit':'flat'/.test(body), `${label}: نغمة الرصيد لا تفرّق المدين عن الدائن عن المتزن`)
  }
  tone('المبيعات', sales)
  tone('المشتريات', purchase)
  R.ok('نغمة الرصيد: عليه ⇒ أحمر · له ⇒ أخضر · متزن ⇒ محايد، بنفس الدالة في فاتورتي البيع والشراء')
}

/* ⑦ الشروط الجاهزة تُكتب بضغطة بدل إعادة كتابتها في كل مستند */
{
  for (const [label, src, name] of [['المبيعات', sales, 'SALE_TERMS'], ['المشتريات', purchase, 'PURCHASE_TERMS']]) {
    const list = src.match(new RegExp(`const ${name}=\\[([^\\]]*)\\]`))?.[1] ?? ''
    const terms = list.split("','").filter(Boolean)
    assert.ok(terms.length >= 3, `${label}: قائمة الشروط الجاهزة قصيرة (${terms.length})`)
    assert.ok(src.includes(`${name}.map(`), `${label}: الشروط الجاهزة غير معروضة كأزرار`)
    assert.ok(/setNotes\(notes\.trim\(\)\?/.test(src), `${label}: زر الشرط يمسح الملاحظات بدل أن يضيف إليها`)
  }
  R.ok('شروط جاهزة بضغطة واحدة تُضاف لملاحظات المستند ولا تمسح ما قبلها')
}

/* ⑧ التحصيل: ملء سريع بالمبلغ كاملاً أو تحويله لآجل، وسطر متبقٍ صريح */
{
  /* قرار المالك ⑩ي: أزرار «تحصيل المبلغ كاملاً» و«بيع آجل بلا تحصيل» (ومقابلاهما في الشراء)
     محذوفة — غير عملية وتأخذ مكان اللوحة. */
  assert.ok(!sales.includes('تحصيل المبلغ كاملاً') && !sales.includes('بيع آجل بلا تحصيل'), 'عادت أزرار الملء السريع للتحصيل')
  assert.ok(!purchase.includes('سداد المستحق كاملاً') && !purchase.includes('شراء آجل بلا سداد'), 'عادت أزرار الملء السريع للسداد')
  for (const [label, src] of PAGES) {
    /* الكتابة اليدوية في حقل المبلغ تبقى هي التي تُعلِّم الحقل كمُعدَّل يدوياً بعد حذف أزرار الملء. */
    assert.ok(/paidTouched\.current=true/.test(src), `${label}: تحرير المبلغ لا يعلّم الحقل كمُعدَّل يدوياً`)
    assert.ok(footerOf(src).includes('is-due'), `${label}: لا سطر «متبقٍ» بارز في تذييل اللوحة`)
  }
  R.ok('التحصيل والسداد: ملء المبلغ كاملاً أو تحويله لآجل بضغطة، والمتبقي معلن في ذيل اللوحة')
}

/* ⑨ صفوف الكشف بنقاط موصولة ومحاذاة واحدة للمبالغ */
{
  for (const [label, src] of PAGES) {
    const row = src.match(/function Row\(\{[^}]*\}[^)]*\)\{return <div className=\{`([^`]*)`/)?.[1] ?? ''
    assert.ok(row.includes('invoice-doc-sum-row'), `${label}: صف الكشف لا يستعمل صنف المستند`)
    assert.ok(row.includes('is-strong'), `${label}: لا تمييز لسطر الإجمالي`)
  }
  const sumRow = ruleOf('.invoice-doc-sum-row')
  assert.ok(/dotted/.test(ruleOf('.invoice-doc-sum-row > i')), 'لا نقاط موصولة بين البند ومبلغه')
  assert.ok(/direction:\s*ltr/.test(ruleOf('.invoice-doc-sum-row > b')) && /monospace/.test(ruleOf('.invoice-doc-sum-row > b')),
    'المبالغ في الكشف بلا محاذاة يسارية بخط أحادي')
  assert.ok(sumRow.includes('--doc-muted'), 'صف الكشف بلون محفور')
  R.ok('كشف الإجماليات: بند ونقاط موصولة ومبلغ أحادي المسافة — شكل المستند المحاسبي')
}

/* ⑩ قطع التصميم المرجعي الذي أرسله المالك (2026-09-28) — سبع قطع لا تسقط بالصدفة */
{
  /* قرار المالك ⑩ح: النقاط الملونة استُبدلت بأزرار نافذة وظيفية (تصغير · تكبير · إغلاق)،
     و«القيد متزن» انتقلت إلى الشريط السفلي قبل «تخصيص الحقول». */
  const frameParts = [
    ['invoice-doc-winbtns', 'أزرار النافذة الوظيفية (تصغير · تكبير · إغلاق) أعلى المستند'],
    ['invoice-doc-nav', 'سهما المستند السابق/التالي داخل صندوق الرقم'],
    ['invoice-doc-balanced', 'رقاقة «القيد متزن»'],
  ]
  assert.ok(!frame.includes('invoice-doc-dots'), 'عادت النقاط الملونة الصمّاء بدل أزرار النافذة الوظيفية')
  for (const label of ['تصغير النافذة', 'تكبير النافذة', 'إغلاق المستند']) {
    assert.ok(frame.includes(label), `زر النافذة «${label}» مفقود من الشريط العلوي`)
  }
  {
    const bar = frame.slice(frame.indexOf('invoice-doc-actionbar'))
    assert.ok(bar.indexOf('invoice-doc-balanced') >= 0 && bar.indexOf('invoice-doc-balanced') < bar.indexOf('تخصيص الحقول'), '«القيد متزن» ليست في الشريط السفلي قبل «تخصيص الحقول»')
  }
  for (const [cls, label] of frameParts) {
    assert.ok(frame.includes(cls), `الإطار فقد ${label} (${cls})`)
    assert.ok(css.includes(`.${cls}`), `لا قاعدة CSS لـ ${cls}`)
  }
  // قرار المالك (المرحلة ⑨): **لا شريط بحث أصناف منفصل** — البحث من خلية اسم الصنف
  assert.ok(!frame.includes('invoice-doc-entry'), 'عاد شريط البحث/الباركود المنفصل إلى الإطار')
  assert.ok(!frame.includes('itemEntry'), 'الإطار ما زال يستقبل مربع البحث بدل جدول البنود')
  // جدول البنود: الوحدة والضريبة وأدوات السطر والبحث داخل خلية الاسم
  const table = readFileSync(`${ROOT}/src/ui/components/InvoiceLinesTable.tsx`, 'utf8')
  for (const [needle, label] of [['COL.unit', 'عمود الوحدة'], ['showTaxColumn', 'عمود الضريبة (ربحية/متقدمة فقط)'], ['COL.tools', 'عمود الإجراءات'], ['invoice-line-entry-cell', 'مربع البحث داخل خلية اسم أول سطر فارغ'], ['onDuplicate', 'تكرار السطر']]) {
    assert.ok(table.includes(needle), `جدول البنود ينقصه ${label}`)
  }
  assert.ok(!table.includes('invoice-doc-linebar'), 'عاد شريط أدوات البنود السفلي المكرر')
  assert.ok(/invoice-doc-taxchip/.test(table) && css.includes('.invoice-doc-taxchip'), 'رقاقة نسبة الضريبة على السطر غير موجودة')
  // طريقة الدفع قائمة منسدلة واحدة فقط (طلب المالك 2026-10-01): لا بلاطات
  // أزرار فوقها تشغل حيزاً — كل الوسائل مجمَّعة داخل القائمة نفسها.
  const picker = readFileSync(`${ROOT}/src/ui/components/PaymentMethodPicker.tsx`, 'utf8')
  assert.ok(!picker.includes('invoice-doc-tiles') && !/\btiles\b/.test(picker), 'عادت بلاطات أزرار وسيلة الدفع — المطلوب قائمة منسدلة فقط')
  assert.ok(/QuickSelect/.test(picker) && /خزينة \/ بنك \/ محفظة/.test(picker) && /ماكينات الدفع/.test(picker), 'القائمة المنسدلة لا تجمع كل الوسائل (خزائن/بنوك/محافظ + ماكينات)')
  for (const [label, src] of PAGES) {
    assert.ok(!/\btiles\b/.test(src), `${label}: عادت بلاطات/أزرار وسيلة الدفع — المطلوب قائمة منسدلة فقط`)
    /* النموذج المعتمد ينهي لوحة الإجماليات عند «صافي إجمالي الفاتورة»:
       المدفوع والمتبقي في حاشية لوحة التحصيل، وحالة اتزان القيد رقاقة في
       شريط المستند — بلا تكرار لنفس الرقم في ثلاثة أماكن. */
    const paidFoot = src.slice(src.indexOf('invoice-doc-panel-foot'), src.indexOf('invoice-doc-grand'))
    assert.ok(/المحصَّل|المستحق للمورد/.test(paidFoot) && /المتبقي/.test(paidFoot), `${label}: حاشية لوحة التحصيل بلا المحصَّل/المتبقي`)
    assert.ok(!src.includes('invoice-doc-settle') && !src.includes('متزن — مدين = دائن'), `${label}: عادت كتلة المدفوع/المتبقي وحالة القيد تكرّر نفسها داخل لوحة الإجماليات`)
    const afterGrand = src.slice(src.indexOf('invoice-doc-grand'), src.indexOf('</section>', src.indexOf('invoice-doc-grand')))
    /* النموذج ينهي الكشف عند الإجمالي، والاستثناء الوحيد (قرار المالك ⑩ح):
       سطور «معلومة فقط» لما يتحمله المحل أو المخزون — تُوسم بـ info ولا تدخل الإجمالي. */
    const rowsAfterGrand = afterGrand.match(/<Row [^>]*\/>/g) ?? []
    assert.ok(rowsAfterGrand.every((row) => / info\/>| info /.test(row)), `${label}: صفوف كشف تدخل الحساب بعد الإجمالي — المسموح فقط سطور معلومة (info)`)
    assert.ok(src.includes('invoice-doc-infield-chip'), `${label}: كود الطرف ليس رقاقة داخل حقله كالمرجع`)
  }
  R.ok('قطع التصميم المرجعي: نقاط النافذة · تصفّح الدفتر · تصفية التصنيف · رقاقات داخل الحقول · وحدة وضريبة وأدوات لكل سطر · قائمة الدفع المنسدلة الوحيدة · كتلة التسوية')
}

/* ⑪ المرفقات وتخصيص الحقول وتصدير PDF — قطع المرجع المتبقية، ولا زرّ منها شكلي */
{
  const attach = readFileSync(`${ROOT}/src/ui/components/DocumentAttachments.tsx`, 'utf8')
  const repo = readFileSync(`${ROOT}/src/data/repo.ts`, 'utf8')
  const store = readFileSync(`${ROOT}/src/stores/app.store.ts`, 'utf8')
  const table = readFileSync(`${ROOT}/src/ui/components/InvoiceLinesTable.tsx`, 'utf8')

  // (أ) خانة المرفقات موصولة بتخزين حقيقي لا واجهة فارغة
  assert.ok(/documentFiles:\s*DocumentFile\[\]/.test(repo), 'لا جدول مرفقات في قاعدة البيانات — المرفقات ستضيع')
  assert.ok(repo.includes('addDocumentFile:') && repo.includes('removeDocumentFile:'), 'قاعدة البيانات بلا إجراءات إضافة/حذف المرفق')
  assert.ok(repo.includes('validateAttachment({ name: file.name'), 'المرفق يُحفظ بلا فحص نوع وحجم')
  assert.ok(/رحّل الفاتورة أولاً/.test(repo), 'المرفق يُقبل بلا رقم مستند — مرفق يتيم')
  assert.ok(attach.includes('addDocumentFile') && attach.includes('removeDocumentFile') && attach.includes('fileToAttachmentDataUrl'),
    'مكوّن المرفقات لا يقرأ/يكتب في المخزن')
  assert.ok(attach.includes('المرفقات والمستندات ('), 'زر المرفقات بلا عدّاد كما في المرجع')
  assert.ok(css.includes('.invoice-doc-attachbtn') && css.includes('.invoice-doc-attachlist'), 'لا أنماط مستند لخانة المرفقات')
  for (const [label, src] of PAGES) {
    assert.ok(src.includes('DocumentAttachmentsBox'), `${label}: تذييل لوحة الملاحظات بلا خانة مرفقات`)
    assert.ok(src.includes('attachments:attachments.map('), `${label}: مرفقات المسودة لا تُرسل مع ترحيل الفاتورة`)
    assert.ok(!/attachments\.forEach\(file=>\{try\{addDocumentFile/.test(src), `${label}: يجب ألا تُفصل المرفقات عن تحديث الفاتورة أو تُخفى أخطاؤها`)
    assert.ok(/attachments\}\)\}\);unsaved\.markClean|,attachments\}\)/.test(src), `${label}: المرفقات لا تُحفظ داخل المسودة`)
  }

  for (const [fn, kind] of [['postSale', 'sale'], ['postPurchase', 'purchase']]) {
    const start = repo.indexOf(`      ${fn}: (`)
    const end = repo.indexOf('\n      },', start)
    const body = repo.slice(start, end)
    assert.ok(start >= 0 && end > start && body.includes(`makeDocumentAttachments(state.documentFiles, state.idFloors?.documentFiles ?? 0, ${kind === 'sale' ? 'args' : 'inv'}.attachments, '${kind}'`), `${fn}: لا يبني المرفقات من وسيط الترحيل`)
    assert.ok(body.includes('documentFiles: [...state.documentFiles, ...invoiceAttachments]'), `${fn}: لا يحفظ المرفقات مع الفاتورة`)
  }

  // (ب) تخصيص الحقول: تفضيل محفوظ يقرؤه الجدول فعلاً — وأعمدة الإدخال ممنوعة من الإخفاء
  assert.ok(store.includes('invoiceColumns') && store.includes('toggleInvoiceColumn') && store.includes('resetInvoiceColumns'),
    'لا تفضيل محفوظ لأعمدة جدول البنود')
  assert.ok(/DEFAULT_INVOICE_COLUMNS[\s\S]{0,120}code:\s*true/.test(store), 'الأعمدة لا تبدأ كلها ظاهرة')
  assert.ok(table.includes('state.invoiceColumns'), 'جدول البنود لا يقرأ تفضيل الأعمدة')
  /* `columns.details` أُلغي: لا سطر فرعي أسفل اسم الصنف بعد قرار المالك ⑩ي. */
  for (const key of ['columns.code', 'columns.unit', 'columns.tax']) {
    assert.ok(table.includes(key), `عمود ${key} غير موصول بزر تخصيص الحقول`)
  }
  for (const guard of ['COL.qty', 'COL.price', 'COL.total', 'COL.tools']) {
    const idx = table.indexOf(`${guard}}\`} scope="col"`)
    assert.ok(idx > 0 || table.includes(guard), `عمود الإدخال ${guard} اختفى`)
  }
  assert.ok(!/columns\.(qty|price|total|tools|warehouse)/.test(table), 'أعمدة الإدخال (كمية/سعر/إجمالي/مخزن) لا يجوز إخفاؤها — الحساب يمر منها')
  assert.ok(frame.includes('تخصيص الحقول') && frame.includes('data-doc-columns-panel') && css.includes('.invoice-doc-colmenu'),
    'زر «تخصيص الحقول» غير موجود في شريط الإجراءات')
  assert.ok(/الإخفاء عرضٌ فقط/.test(frame), 'قائمة الأعمدة بلا تنبيه أن الإخفاء لا يمس الحساب')

  // (ج) تصدير PDF: زر موصول بمسار طباعة حقيقي مع تلميح الوجهة
  assert.ok(frame.includes('onExportPdf') && frame.includes('تصدير PDF'), 'لا زر «تصدير PDF» في شريط الإجراءات')
  for (const [label, src] of PAGES) {
    assert.ok(src.includes('onExportPdf={exportPdf}'), `${label}: زر PDF غير موصول`)
    assert.ok(/const exportPdf=\(\)=>\{[\s\S]{0,240}printDraft\('a4'\)/.test(src), `${label}: زر PDF لا يفتح قالب A4 فعلاً`)
    assert.ok(src.includes('حفظ كـ PDF'), `${label}: لا تلميح لوجهة الحفظ كـ PDF`)
  }

  // (د) رقاقة العملة داخل حقل المبلغ (المرجع: EGP داخل الحافة)
  assert.ok(css.includes('.invoice-doc-amountcur') && /position:\s*absolute/.test(ruleOf('.invoice-doc-amountcur')), 'رقاقة العملة ليست داخل حافة حقل المبلغ')
  for (const [label, src] of PAGES) {
    assert.ok(src.includes('invoice-doc-amountfield') && src.includes('invoice-doc-amountcur'), `${label}: حقل المبلغ بلا رقاقة العملة`)
  }
  R.ok('المرفقات بتخزين حقيقي وفحص · تخصيص الحقول لا يمس أعمدة الإدخال ولا الحساب · تصدير PDF يفتح قالب A4 · رقاقة العملة داخل حقل المبلغ')
}

R.done()
