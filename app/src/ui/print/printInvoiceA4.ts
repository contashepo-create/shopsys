/**
 * فاتورة A4 احترافية — ShopSys (المرحلة 5)
 * ─────────────────────────────────────────
 * أربعة أنماط منقولة ومكيّفة من قوالب logistics-web (عصري/كلاسيكي/مدمج/فاخر)
 * مع تحكم كامل من الإعدادات: شعار، علامة مائية، لون رئيسي، وإظهار/إخفاء كل عنصر.
 * دوال خالصة بالكامل — تُفحص في verify_receipt.
 */
import { invoiceHeaderLines, resolvePrintBackground, type ReceiptModel, type ReceiptSettings, type A4Style } from '../../core/receipt.ts'
import { safeLogoUrl } from '../../core/reportPrint.ts'
import type { CurrencyConfig } from '../../core/money.ts'
import { formatMinor } from '../../core/money.ts'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/* ─── تفقيط عربي (المبلغ كتابةً) ─── */

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة',
  'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر']
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون']
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة']

function below1000(n: number): string {
  const parts: string[] = []
  const h = Math.floor(n / 100)
  const r = n % 100
  if (h) parts.push(HUNDREDS[h])
  if (r) {
    if (r < 20) parts.push(ONES[r])
    else {
      const o = r % 10
      const t = Math.floor(r / 10)
      parts.push(o ? `${ONES[o]} و${TENS[t]}` : TENS[t])
    }
  }
  return parts.join(' و')
}

/** تفقيط عدد صحيح حتى مليارات — يكفي أي فاتورة */
export function numberToArabicWords(n: number): string {
  if (n === 0) return 'صفر'
  if (n < 0) return `سالب ${numberToArabicWords(-n)}`
  const scales: [number, string, string, string][] = [
    [1_000_000_000_000_000, 'كوادريليون', 'كوادريليونان', 'كوادريليونات'],
    [1_000_000_000_000, 'تريليون', 'تريليونان', 'تريليونات'],
    [1_000_000_000, 'مليار', 'ملياران', 'مليارات'],
    [1_000_000, 'مليون', 'مليونان', 'ملايين'],
    [1_000, 'ألف', 'ألفان', 'آلاف'],
  ]
  const parts: string[] = []
  let rest = Math.floor(n)
  for (const [scale, one, two, many] of scales) {
    const count = Math.floor(rest / scale)
    rest %= scale
    if (!count) continue
    if (count === 1) parts.push(one)
    else if (count === 2) parts.push(two)
    else if (count <= 10) parts.push(`${below1000(count)} ${many}`)
    else parts.push(`${below1000(count)} ${one}`)
  }
  if (rest) parts.push(below1000(rest))
  return parts.join(' و')
}

/** «مائة وثلاثون جنيهاً وخمسون من المائة فقط لا غير» */
export function amountInWords(minor: number, cur: CurrencyConfig): string {
  const major = Math.floor(Math.abs(minor) / 10 ** cur.decimals)
  const frac = Math.abs(minor) % 10 ** cur.decimals
  let s = `${minor < 0 ? 'سالب ' : ''}${numberToArabicWords(major)} ${cur.name || cur.symbol}`
  if (frac > 0) s += ` و${numberToArabicWords(frac)} من ${cur.decimals === 3 ? 'الألف' : 'المائة'}`
  return `${s} فقط لا غير`
}

/* ─── لبنات مشتركة بين الأنماط ─── */

const safeColor = (c: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fallback)

/** الترويسة المصوَّرة تحمل بيانات المنشأة (الاسم/السطور/الشعار) فتُخفى كلها — طلب المالك 2026-12-06 */
function identityHidden(s: ReceiptSettings): boolean {
  return resolvePrintBackground(s).headerImageHidesIdentity
}
function companyHidden(s: ReceiptSettings): boolean {
  return s.showCompanyName === false || identityHidden(s)
}

function logoImg(s: ReceiptSettings, size: number, radius: number): string {
  if (!s.showLogo || !s.logoDataUrl || identityHidden(s)) return ''
  // تحكم كامل بالحجم والشفافية (طلب المالك) — الحجم بالمليمتر أدق للطباعة من البكسل
  const h = Math.min(60, Math.max(10, s.logoSizeMm || Math.round(size / 3.78)))
  const op = Math.min(100, Math.max(10, s.logoOpacity || 100)) / 100
  return `<img class="logo" src="${esc(s.logoDataUrl)}" alt="شعار" style="height:${h}mm;width:auto;max-width:70mm;object-fit:contain;border-radius:${radius}px;background:#fff;opacity:${op};"/>`
}

function watermark(s: ReceiptSettings): string {
  if (!s.watermarkEnabled || !s.watermarkText.trim()) return ''
  // إصلاح بلاغ المالك: كانت تُرسم تحت جدول الأصناف فتختفي خلف خلفياته —
  // الآن فوق كل المحتوى (z-index أعلى) بشفافية منخفضة + تحكم كامل بالميل/الحجم/اللون
  const rot = Math.min(90, Math.max(-90, s.watermarkRotation ?? -30))
  const size = Math.min(140, Math.max(24, s.watermarkSizePt || 72))
  const op = Math.min(30, Math.max(3, s.watermarkOpacity || 8)) / 100
  const color = safeColor(s.watermarkColor, '#64748b')
  return `<div class="wm" style="font-size:${size}pt;color:${color};opacity:${op};transform:rotate(${rot}deg);">${esc(s.watermarkText)}</div>`
}

function headerLinesHtml(m: ReceiptModel, s: ReceiptSettings, cls = 'hl'): string {
  if (!s.showHeaderLines || identityHidden(s)) return ''
  return m.headerLines.map((l) => `<div class="${cls}">${esc(l)}</div>`).join('')
}

/**
 * كتلة «الشعار + اسم المحل» بموضع شعار قابل للتحكم (طلب المالك):
 * side = بجانب الاسم · above = فوق الاسم في المنتصف · center = منتصف عرض الرأس كاملاً
 */
function whoBlock(m: ReceiptModel, s: ReceiptSettings, accent: string, size: number, radius: number): string {
  if (identityHidden(s)) return ''
  const name = `${companyHidden(s) ? '' : `<div class="shop" style="color:${accent}">${esc(m.shopName)}</div>`}${headerLinesHtml(m, s)}`
  const pos = s.logoPosition || 'side'
  if (pos === 'above') {
    return `<div class="who" style="display:block;text-align:center;">${logoImg(s, size, radius)}${name}</div>`
  }
  if (pos === 'center') {
    return `<div class="who" style="display:block;text-align:center;flex:1;">${logoImg(s, size, radius)}${name}</div>`
  }
  return `<div class="who">${logoImg(s, size, radius)}<div>${name}</div></div>`
}

/** اسم العميل + سطور بياناته التفصيلية الممتلئة فقط (جوال/رقم ضريبي/عنوان…) تحت الاسم — أو الاسم وحده كما كان */
function customerHtml(m: ReceiptModel): string {
  return `${esc(m.customerName)}${(m.customerLines ?? []).map((line) => `<div class="cl">${esc(line)}</div>`).join('')}`
}

function metaRows(m: ReceiptModel, s: ReceiptSettings): string {
  const rows: string[] = [`<tr><td class="k">${m.documentary ? 'رقم المستند' : 'رقم الفاتورة'}</td><td class="v">${esc(m.invoiceNumber)}</td></tr>`]
  if (m.refCode) rows.push(`<tr><td class="k">مرجع التتبع</td><td class="v" dir="ltr">${esc(m.refCode)}</td></tr>`)
  if (s.showDate) rows.push(`<tr><td class="k">التاريخ</td><td class="v">${esc(m.dateLabel)}</td></tr>`)
  if (s.showCustomer) rows.push(`<tr><td class="k">العميل</td><td class="v">${customerHtml(m)}</td></tr>`)
  // مستند بلا دفع (عرض سعر) يمرر تسمية فارغة فلا يُطبع صف «طريقة الدفع» أصلاً — لا حقل فارغ
  if (s.showPayment && m.paymentLabel.trim()) rows.push(`<tr><td class="k">طريقة الدفع</td><td class="v">${esc(m.paymentLabel)}</td></tr>`)
  for (const row of m.meta ?? []) if (row.value.trim()) rows.push(`<tr><td class="k">${esc(row.label)}</td><td class="v">${esc(row.value)}</td></tr>`)
  if (m.operatorName?.trim()) rows.push(`<tr><td class="k">طبع بواسطة</td><td class="v">${esc(m.operatorName)}</td></tr>`)
  return `<table class="meta">${rows.join('')}</table>`
}

/** بطاقات بيانات المستند الخاصة (عرض السعر: عنوان الأعمال/سريانه) — للأنماط البطاقية التي لا تعرض metaRows */
function metaCards(m: ReceiptModel, accent: string): string {
  return (m.meta ?? []).filter((row) => row.value.trim()).map((row) => `<div class="card" style="background:${accent}0a;border:1px solid ${accent}20"><div class="ct" style="color:${accent}">${esc(row.label)}</div><b>${esc(row.value)}</b></div>`).join('')
}

function itemsTable(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, opts: { dense?: boolean; classic?: boolean; elegant?: boolean }): string {
  const fmt = (v: number) => formatMinor(v, cur, false)
  const showDisc = !s.hidePrices && s.showDiscount && m.rows.some((r) => r.discountPercent > 0)
  const showVat = !s.hidePrices && m.rows.some((r) => r.vatPercent != null)
  const cols = (s.hidePrices ? 3 : 5) + (showDisc ? 1 : 0) + (showVat ? 1 : 0)
  const rows = m.rows
    .map(
      (r, i) => `<tr class="${i % 2 && !opts.elegant ? 'alt' : ''}">
      <td class="c mut">${i + 1}</td>
      <td class="name">${esc(r.nameAr)}${r.notes ? `<div style="font-size:9px;color:#64748b">${esc(r.notes)}</div>` : ''}${r.serials.length ? `<div style="font-size:9px;color:#64748b;direction:ltr;text-align:right">${r.serials.map(esc).join(' · ')}</div>` : ''}</td>
      <td class="c">${esc(r.qtyLabel)}</td>
      ${s.hidePrices ? '' : `<td class="c">${fmt(r.unitPriceMinor)}</td>`}
      ${showVat ? `<td class="c">${r.vatPercent != null && r.vatPercent > 0 ? `${r.vatPercent}٪` : ''}</td>` : ''}
      ${showDisc ? `<td class="c">${r.discountPercent ? `${r.discountPercent}٪` : '—'}</td>` : ''}
      ${s.hidePrices ? '' : `<td class="c b">${fmt(r.totalMinor)}</td>`}
    </tr>`,
    )
    .join('')
  return `<table class="items" data-cols="${cols}">
    <thead><tr>
      <th style="width:28px">#</th><th class="r">الصنف</th><th>الكمية</th>${s.hidePrices ? '' : '<th>سعر الوحدة</th>'}
      ${showVat ? '<th>الضريبة</th>' : ''}${showDisc ? '<th>الخصم</th>' : ''}${s.hidePrices ? '' : '<th>الإجمالي</th>'}
    </tr></thead><tbody>${rows}</tbody>
  </table>`
}

function totalsBlock(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, dark = false): string {
  const fmt = (v: number) => formatMinor(v, cur, false)
  const rows: string[] = []
  if (s.hidePrices) return s.showItemCounts ? `<div class="totals ${dark ? 'dark' : ''}"><div class="tr"><span>عدد الأصناف / القطع</span><b>${m.itemCount} / ${m.totalQty}</b></div></div>` : ''
  if (s.showItemCounts) rows.push(`<div class="tr"><span>عدد الأصناف / القطع</span><b>${m.itemCount} / ${m.totalQty}</b></div>`)
  if (s.showDiscount && m.discountMinor > 0) {
    rows.push(`<div class="tr"><span>الإجمالي قبل الخصم</span><b>${fmt(m.grossMinor)}</b></div>`)
    rows.push(`<div class="tr"><span>إجمالي الخصم</span><b>-${fmt(m.discountMinor)}</b></div>`)
  }
  if (m.taxLabel) {
    rows.push(`<div class="tr"><span>${esc(m.taxBaseLabel ?? 'الوعاء الضريبي')}</span><b>${fmt(m.taxBaseMinor)}</b></div>`)
    rows.push(`<div class="tr"><span>${esc(m.taxLabel)}</span><b>${fmt(m.taxMinor)}</b></div>`)
    /* مستندات فيها مبالغ على حساب العميل بلا ضريبة (مصاريف نقلات مستقلة):
       الأساس + الضريبة لا يساوي الإجمالي، فيُظهر الفارق صراحةً بدل رقم لا يُجمع. */
    const nonTaxableMinor = m.totalMinor - m.taxBaseMinor - m.taxMinor
    if (nonTaxableMinor > 0) rows.push(`<div class="tr"><span>مبالغ غير خاضعة للضريبة (على حساب العميل)</span><b>${fmt(nonTaxableMinor)}</b></div>`)
  }
  // الدفع المجزأ (بلاغ المالك): المدفوع والمتبقي يظهران على المطبوعة
  const paidRows = !m.documentary && m.remainingMinor > 0
    ? `<div class="tr"><span>المدفوع</span><b>${fmt(m.paidMinor)}</b></div>
       <div class="tr" style="color:#b45309"><span>المتبقي (آجل)</span><b>${fmt(m.remainingMinor)} ${esc(cur.symbol)}</b></div>`
    : ''
  return `<div class="totals ${dark ? 'dark' : ''}">
    ${rows.join('')}
    <div class="grand"><span>${m.documentary ? 'قيمة البضاعة المُسلَّمة' : 'الإجمالي المستحق'}</span><span class="g">${fmt(m.totalMinor)} ${esc(cur.symbol)}</span></div>
    ${paidRows}
  </div>`
}

function wordsBlock(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings): string {
  if (!s.showWords || s.hidePrices || m.documentary) return ''
  return `<div class="words"><div class="wt">المبلغ كتابةً</div><div class="wv">${esc(amountInWords(m.totalMinor, cur))}</div></div>`
}

function signatures(m: ReceiptModel, s: ReceiptSettings): string {
  if (!s.showSignatures) return ''
  // خانات توقيع خاصة بالمستند (سند التسليم: المستلم باسمه وهويته وتوقيعه المرسوم)
  if (m.signatureBlocks?.length) {
    /* خانات التوقيع الخاصة (سند التسليم) — صف واحد، خليتا ارتفاع واحد: التسمية فوق صندوق
       التوقيع ثابت الارتفاع (يُرسَم فيه التوقيع أو يُوقَّع يدويًا)، والاسم/الهوية تحته.
       بلاغ المالك 2026-12-07: «التوقيعات أسفل بعضها ومكان التوقيع غير متناسق» — كان كل div
       داخل .sig يرث خطًا متقطعًا علويًا فتتكدس الخطوط وتختلف ارتفاعات الخانة المرسومة عن الفارغة. */
    const cells = m.signatureBlocks.map((block) => {
      const image = safeLogoUrl(block.dataUrl)
      return `<div class="sigcell"><div class="sigrole">${esc(block.role)}</div><div class="sigbox" data-signature-box>${image ? `<img class="sigimg" src="${image}" alt="توقيع" />` : ''}</div><div class="sigcap">${block.caption ? esc(block.caption) : '&nbsp;'}</div></div>`
    }).join('')
    return `<div class="siggrid" data-signature-blocks style="grid-template-columns:repeat(${m.signatureBlocks.length},minmax(0,1fr))">${cells}</div>`
  }
  return `<div class="sig"><div>توقيع البائع</div><div>توقيع المستلم</div></div>`
}

function footer(m: ReceiptModel, s: ReceiptSettings): string {
  if (resolvePrintBackground(s).footerImageHidesFooterText && !m.qrDataUrl) return ''
  const qr = m.qrDataUrl
    ? `<div style="text-align:center;margin-top:4mm"><img src="${esc(m.qrDataUrl)}" alt="الرمز الضريبي" style="width:28mm;height:auto"/><div style="font-size:9px;color:#64748b">رمز الفاتورة الضريبية</div></div>`
    : ''
  if (!s.showFooter || !m.footerText.trim()) return qr
  return `${qr}<div class="foot">${esc(m.footerText)}</div>`
}

/* ─── الأنماط الأربعة ─── */

function renderModern(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `
  <div class="sheet modern">
    <div class="topbar"></div>
    <div class="head">
      ${whoBlock(m, s, accent, 64, 12)}
      <div class="title-box">
        <div class="tb" style="background:${accent}">${esc(m.docTitle ?? 'فاتورة مبيعات')}</div>
        ${metaRows(m, s)}
      </div>
    </div>
    ${itemsTable(m, cur, s, {})}
    <div class="bottom">
      ${wordsBlock(m, cur, s)}
      ${totalsBlock(m, cur, s)}
    </div>
    ${signatures(m, s)}${footer(m, s)}
  </div>`
}

function renderClassic(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `
  <div class="sheet classic">
    <div class="head" style="border:1.5pt solid ${accent};padding:12px 16px;">
      ${whoBlock(m, s, accent, 58, 6)}
      <div class="title-box">
        <div class="tb outlined" style="border:2px solid ${accent};color:${accent}">${esc(m.docTitle ?? 'فاتورة مبيعات')}</div>
        ${metaRows(m, s)}
      </div>
    </div>
    ${itemsTable(m, cur, s, { classic: true })}
    <div class="bottom" style="border:1pt solid ${accent};padding:12px;">
      ${wordsBlock(m, cur, s)}
      ${totalsBlock(m, cur, s)}
    </div>
    ${signatures(m, s)}${footer(m, s)}
  </div>`
}

function renderCompact(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `
  <div class="sheet compact">
    <div class="head slim">
      <div class="who">${logoImg(s, 40, 7)}<div>
        ${companyHidden(s) ? '' : `<span class="shop sm" style="color:${accent}">${esc(m.shopName)}</span>`}
        ${s.showHeaderLines && !identityHidden(s) && m.headerLines.length ? `<span class="hl inline">${m.headerLines.map(esc).join(' — ')}</span>` : ''}
      </div></div>
      <div class="mini"><b style="color:${accent}">${esc(m.docTitle ?? 'فاتورة مبيعات')}</b>
        <span>${esc(m.invoiceNumber)}${m.refCode ? ` | <span dir="ltr">${esc(m.refCode)}</span>` : ''}${s.showDate ? ` | ${esc(m.dateLabel)}` : ''}</span>
      </div>
    </div>
    ${s.showCustomer || s.showPayment || m.operatorName || m.meta?.length ? `<div class="strip">${s.showCustomer ? `العميل: <b>${esc(m.customerName)}</b>` : ''}${s.showCustomer && s.showPayment && m.paymentLabel.trim() ? ' — ' : ''}${s.showPayment && m.paymentLabel.trim() ? `الدفع: <b>${esc(m.paymentLabel)}</b>` : ''}${(s.showCustomer || (s.showPayment && m.paymentLabel.trim())) && m.operatorName ? ' — ' : ''}${m.operatorName ? `طبع بواسطة: <b>${esc(m.operatorName)}</b>` : ''}${m.meta?.length ? ` — ${m.meta.filter((r) => r.value.trim()).map((r) => `${esc(r.label)}: <b>${esc(r.value)}</b>`).join(' — ')}` : ''}${m.customerLines?.length ? `<div class="cl">${m.customerLines.map(esc).join(' · ')}</div>` : ''}</div>` : ''}
    ${itemsTable(m, cur, s, { dense: true })}
    <div class="bottom">
      ${wordsBlock(m, cur, s)}
      ${totalsBlock(m, cur, s)}
    </div>
    ${signatures(m, s)}${footer(m, s)}
  </div>`
}

function renderElegant(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `
  <div class="sheet elegant" style="border:1px solid ${accent}26;">
    <div class="head center" style="border-bottom:1px solid ${accent}26;">
      ${logoImg(s, 62, 16)}
      ${companyHidden(s) ? '' : `<div class="shop" style="color:${accent}">${esc(m.shopName)}</div>`}
      ${headerLinesHtml(m, s)}
      <div class="pill" style="background:${accent}12;color:${accent}">${esc(m.docTitle ?? 'فاتورة مبيعات')} ${esc(m.invoiceNumber)}${m.refCode ? ` • <span dir="ltr">${esc(m.refCode)}</span>` : ''}${s.showDate ? ` • ${esc(m.dateLabel)}` : ''}</div>
    </div>
    ${s.showCustomer || s.showPayment || m.operatorName ? `<div class="cards">
      ${s.showCustomer ? `<div class="card" style="background:${accent}0a;border:1px solid ${accent}20"><div class="ct" style="color:${accent}">العميل</div><b>${customerHtml(m)}</b></div>` : ''}
      ${s.showPayment && m.paymentLabel.trim() ? `<div class="card" style="background:${accent}0a;border:1px solid ${accent}20"><div class="ct" style="color:${accent}">طريقة الدفع</div><b>${esc(m.paymentLabel)}</b></div>` : ''}
      ${m.operatorName ? `<div class="card" style="background:${accent}0a;border:1px solid ${accent}20"><div class="ct" style="color:${accent}">طبع بواسطة</div><b>${esc(m.operatorName)}</b></div>` : ''}
      ${metaCards(m, accent)}
    </div>` : ''}
    <div class="tbl-wrap" style="border:1px solid ${accent}26;">${itemsTable(m, cur, s, { elegant: true })}</div>
    <div class="bottom dark" style="background:${accent};">
      ${s.showWords && !s.hidePrices && !m.documentary ? `<div class="words dark"><div class="wt">المبلغ كتابةً</div><div class="wv">${esc(amountInWords(m.totalMinor, cur))}</div></div>` : '<div></div>'}
      ${totalsBlock(m, cur, s, true)}
    </div>
    ${signatures(m, s)}${footer(m, s)}
  </div>`
}

/** القالب الملكي (طلب المالك — «قالب احترافي بألوان أجمل»):
 * ترويسة داكنة بتدرج ليلي وخط ذهبي، بطاقات معلومات فاتحة، جدول بإطار ذهبي رقيق */
function renderRoyal(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  const night = '#1c1917'
  return `
  <div class="sheet royal">
    <div class="head" style="background:linear-gradient(135deg, ${night}, #292524);border-radius:12px;padding:16px 18px;color:#fff;border-bottom:3px solid ${accent}">
      ${whoBlock(m, s, '#fff', 60, 12)}
      <div class="title-box">
        <div class="tb" style="background:${accent};box-shadow:0 2px 8px ${accent}66">${esc(m.docTitle ?? 'فاتورة مبيعات')}</div>
        <div style="color:#e7e5e4">${metaRows(m, s)}</div>
      </div>
    </div>
    ${s.showCustomer || s.showPayment || m.operatorName ? `<div class="cards" style="margin-top:10px">
      ${s.showCustomer ? `<div class="card" style="background:${accent}0d;border:1px solid ${accent}33"><div class="ct" style="color:${accent}">العميل</div><b>${customerHtml(m)}</b></div>` : ''}
      ${s.showPayment && m.paymentLabel.trim() ? `<div class="card" style="background:${accent}0d;border:1px solid ${accent}33"><div class="ct" style="color:${accent}">طريقة الدفع</div><b>${esc(m.paymentLabel)}</b></div>` : ''}
      ${m.operatorName ? `<div class="card" style="background:${accent}0d;border:1px solid ${accent}33"><div class="ct" style="color:${accent}">طبع بواسطة</div><b>${esc(m.operatorName)}</b></div>` : ''}
    </div>` : ''}
    <div class="tbl-wrap" style="border:1.5px solid ${accent}44;border-radius:10px;overflow:hidden;margin-top:10px">${itemsTable(m, cur, s, { elegant: true })}</div>
    <div class="bottom dark" style="background:linear-gradient(135deg, ${night}, #292524);border-radius:10px;border-inline-start:4px solid ${accent}">
      ${s.showWords && !s.hidePrices && !m.documentary ? `<div class="words dark"><div class="wt" style="color:${accent}">المبلغ كتابةً</div><div class="wv">${esc(amountInWords(m.totalMinor, cur))}</div></div>` : '<div></div>'}
      ${totalsBlock(m, cur, s, true)}
    </div>
    ${signatures(m, s)}${footer(m, s)}
  </div>`
}

/** تخطيطات مستقلة: تختلف ترتيب البيانات والبنود والإجماليات لا اللون وحده. */
function renderLedger(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `<div class="sheet ledger">
    <div class="ledger-heading">${whoBlock(m, s, accent, 54, 0)}<h1>${esc(m.docTitle ?? 'فاتورة مبيعات')}</h1></div>
    <div class="ledger-meta">${metaRows(m, s)}</div>
    <div class="section-title">بيان البنود</div>${itemsTable(m, cur, s, { classic: true })}
    <div class="ledger-summary">${totalsBlock(m, cur, s)}${wordsBlock(m, cur, s)}</div>
    ${signatures(m, s)}${footer(m, s)}
  </div>`
}
function renderSplit(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `<div class="sheet split"><div class="split-heading"><h1>${esc(m.docTitle ?? 'فاتورة مبيعات')}</h1></div>
    <div class="split-columns"><div class="split-company">${whoBlock(m, s, accent, 56, 0)}</div><div class="split-document">${metaRows(m, s)}</div></div>
    ${itemsTable(m, cur, s, {})}<div class="split-summary">${wordsBlock(m, cur, s)}${totalsBlock(m, cur, s)}</div>
    ${signatures(m, s)}${footer(m, s)}</div>`
}
function renderLetter(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `<div class="sheet letter"><div class="letter-head">${whoBlock(m, s, accent, 56, 0)}</div>
    <div class="letter-title"><h1>${esc(m.docTitle ?? 'فاتورة مبيعات')}</h1><span dir="ltr">${esc(m.invoiceNumber)}</span></div>
    ${metaRows(m, s)}<div class="letter-body">${itemsTable(m, cur, s, {})}</div>
    <div class="letter-totals">${totalsBlock(m, cur, s)}</div>${wordsBlock(m, cur, s)}${signatures(m, s)}${footer(m, s)}</div>`
}
function renderRegister(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `<div class="sheet register"><div class="register-heading">${whoBlock(m, s, accent, 50, 0)}<div><h1>${esc(m.docTitle ?? 'فاتورة مبيعات')}</h1><b dir="ltr">${esc(m.invoiceNumber)}</b></div></div>
    <div class="register-info">${metaRows(m, s)}</div><div class="section-title">تفاصيل المستند</div>
    ${itemsTable(m, cur, s, { dense: true, classic: true })}<div class="register-totals">${totalsBlock(m, cur, s)}</div>
    ${wordsBlock(m, cur, s)}${footer(m, s)}${signatures(m, s)}</div>`
}
function renderProject(m: ReceiptModel, cur: CurrencyConfig, s: ReceiptSettings, accent: string): string {
  return `<div class="sheet project"><div class="project-head">${whoBlock(m, s, accent, 56, 0)}<div class="project-ref">${metaRows(m, s)}</div></div>
    <div class="project-title"><small>بيان الأعمال والخدمات</small><h1>${esc(m.docTitle ?? 'فاتورة مبيعات')}</h1></div>
    ${itemsTable(m, cur, s, {})}<div class="project-summary">${totalsBlock(m, cur, s)}${wordsBlock(m, cur, s)}</div>
    ${footer(m, s)}${signatures(m, s)}</div>`
}

/* ─── خلفية الطباعة: خلفية الصفحة · ترويسة مصوَّرة · تذييل مصوَّر (طلب المالك 2026-12-06) ─── */
function pageBackground(s: ReceiptSettings): string {
  const layer = resolvePrintBackground(s)
  if (!layer.backgroundDataUrl) return ''
  return `<div class="pbg" data-print-background style="opacity:${layer.backgroundOpacity / 100}"><img src="${safeLogoUrl(layer.backgroundDataUrl)}" alt="" /></div>`
}
function headerImageBlock(s: ReceiptSettings): string {
  const layer = resolvePrintBackground(s)
  if (!layer.headerImageDataUrl) return ''
  return `<div class="phead" data-print-header-image><img src="${safeLogoUrl(layer.headerImageDataUrl)}" alt="ترويسة" style="max-height:${layer.headerImageHeightMm}mm" /></div>`
}
function footerImageBlock(s: ReceiptSettings): string {
  const layer = resolvePrintBackground(s)
  if (!layer.footerImageDataUrl) return ''
  return `<div class="pfoot" data-print-footer-image><img src="${safeLogoUrl(layer.footerImageDataUrl)}" alt="تذييل" style="max-height:${layer.footerImageHeightMm}mm" /></div>`
}

/* ─── التجميع النهائي ─── */

const STYLE_ACCENTS: Record<A4Style, string> = {
  modern: '#2563eb', classic: '#1e293b', compact: '#0d9488', elegant: '#7c3aed', royal: '#b45309',
  ledger: '#24364b', split: '#285a68', letter: '#344054', register: '#4a3a2a', project: '#24575a',
}

/**
 * HTML فاتورة A4/A5 كاملة — دالة خالصة (تُفحص في verify).
 * paper='a5' يطبع نفس الأنماط الخمسة على نصف ورقة (148×210مم) بهوامش وخط أصغر — طلب المالك.
 */
export function renderInvoiceA4Html(model: ReceiptModel, cur: CurrencyConfig, settings: ReceiptSettings, paper: 'a4' | 'a5' = 'a4'): string {
  const style: A4Style = settings.a4Style ?? 'modern'
  const accent = safeColor(settings.accentColor, STYLE_ACCENTS[style] ?? '#6366f1')
  const a5 = paper === 'a5'
  // إخفاء المستخدم يسري على كل الأنماط، كما في الإيصال الحراري.
  const visibleModel = { ...model, headerLines: invoiceHeaderLines(model, settings), ...(settings.showOperator === false ? { operatorName: undefined } : {}) }
  const body =
    style === 'ledger' ? renderLedger(visibleModel, cur, settings, accent)
    : style === 'split' ? renderSplit(visibleModel, cur, settings, accent)
    : style === 'letter' ? renderLetter(visibleModel, cur, settings, accent)
    : style === 'register' ? renderRegister(visibleModel, cur, settings, accent)
    : style === 'project' ? renderProject(visibleModel, cur, settings, accent)
    : style === 'classic' ? renderClassic(visibleModel, cur, settings, accent)
    : style === 'compact' ? renderCompact(visibleModel, cur, settings, accent)
    : style === 'elegant' ? renderElegant(visibleModel, cur, settings, accent)
    : style === 'royal' ? renderRoyal(visibleModel, cur, settings, accent)
    : renderModern(visibleModel, cur, settings, accent)

  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<style>
  @page { size: ${a5 ? 'A5' : 'A4'}; margin: ${a5 ? '7mm' : '12mm'}; }
  * { margin: 0; padding: 0; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: #0f172a; font-size: ${a5 ? '10px' : '12px'}; background: #fff; }
  ${a5 ? `/* تكييف A5: خطوط وفراغات أصغر لتتسع نصف الورقة */
  .shop { font-size: 15px !important; }
  .tb { font-size: 12px !important; padding: 5px 10px !important; }
  table.items { font-size: 9.5px !important; }
  .items thead th { padding: 5px 5px !important; }
  .items td { padding: 4px 5px !important; }
  .cards { gap: 8px !important; margin: 8px 0 !important; }
  .card { padding: 7px 9px !important; font-size: 10px !important; }
  .totals { min-width: 200px !important; font-size: 10px !important; }
  .totals .grand { font-size: 12.5px !important; }
  .words .wv { font-size: 10px !important; }
  .sig { gap: 40px !important; margin-top: 18px !important; font-size: 9.5px !important; }
  .siggrid { gap: 6mm !important; margin-top: 5mm !important; font-size: 9.5px !important; }
  .siggrid .sigbox { height: 18mm !important; }
  .siggrid .sigrole { font-size: 10px !important; }
  .siggrid .sigcap { font-size: 9px !important; }
  .head { padding-bottom: 8px !important; margin-bottom: 8px !important; }
  .bottom { margin-top: 8px !important; }
  .foot { margin-top: 9px !important; }` : ''}
  .sheet { position: relative; overflow: hidden; }
  /* خلفية الصفحة خلف كل المحتوى (z-index سالب: فوق بياض الورقة وتحت كل العناصر) */
  .pbg { position: fixed; inset: 0; z-index: -1; pointer-events: none; }
  .pbg img { width: 100%; height: 100%; object-fit: cover; }
  .phead { position: relative; z-index: 1; text-align: center; margin: 0 0 5mm; }
  .phead img { max-width: 100%; object-fit: contain; }
  .pfoot { position: relative; z-index: 1; text-align: center; margin-top: 6mm; }
  .pfoot img { max-width: 100%; object-fit: contain; }
  /* خانات التوقيع الخاصة (سند التسليم): صف واحد، صندوق ثابت الارتفاع لكل خانة — لا خطوط متقطعة متداخلة */
  .siggrid { display: grid; gap: 10mm; margin-top: 8mm; text-align: center; color: #334155; font-size: 11px; break-inside: avoid; page-break-inside: avoid; }
  .sigcell { display: flex; flex-direction: column; gap: 2mm; min-width: 0; }
  .siggrid .sigrole { font-weight: 800; font-size: 11.5px; }
  .siggrid .sigbox { height: 24mm; border: 1px solid #94a3b8; border-radius: 3mm; background: #f8fafc; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .siggrid .sigimg { max-width: 92%; max-height: 88%; object-fit: contain; }
  .siggrid .sigcap { font-size: 10.5px; color: #475569; min-height: 1.5em; }
  /* العلامة المائية فوق كل المحتوى (z-index:5) — الشفافية المنخفضة تمنعها من إعاقة القراءة
     (إصلاح: كانت z-index:0 فتختفي خلف خلفيات جدول الأصناف) */
  .wm { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
        font-weight: 800; pointer-events: none; z-index: 5; white-space: nowrap; }
  .sheet > * { position: relative; z-index: 1; }
  .topbar { height: 8px; border-radius: 99px; background: linear-gradient(90deg, ${accent}, #4f46e5, ${accent}); margin-bottom: 14px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; padding-bottom: 14px; margin-bottom: 14px; }
  .modern .head { border-bottom: 1px solid #e2e8f0; }
  .head.center { display: block; text-align: center; }
  .head.slim { align-items: center; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 8px; }
  .who { display: flex; gap: 12px; align-items: flex-start; min-width: 0; }
  .logo { border: 1px solid #e2e8f0; padding: 4px; }
  .head.center .logo { margin-bottom: 6px; }
  .shop { font-size: 20px; font-weight: 900; line-height: 1.3; }
  .shop.sm { font-size: 15px; }
  .hl { font-size: 10.5px; color: #64748b; line-height: 1.7; }
  .hl.inline { display: inline; margin-inline-start: 8px; }
  .pill { display: inline-block; margin-top: 8px; padding: 5px 16px; border-radius: 999px; font-size: 11px; font-weight: 800; }
  .title-box { min-width: 230px; text-align: center; }
  .tb { color: #fff; border-radius: 10px; padding: 8px 14px; font-size: 16px; font-weight: 900; }
  .tb.outlined { background: transparent; }
  .mini { text-align: left; font-size: 12px; display: flex; flex-direction: column; gap: 2px; }
  .meta { width: 100%; margin-top: 7px; font-size: 11px; border-collapse: collapse; }
  .meta .k { padding: 2px; color: #64748b; text-align: right; }
  .meta .v { padding: 2px; text-align: left; font-weight: 800; }
  .cl { font-size: 8.5pt; font-weight: 600; color: #475569; line-height: 1.4; margin-top: 1px; }
  .strip { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 7px; padding: 6px 10px; margin-bottom: 8px; font-size: 11px; }
  .cards { display: flex; gap: 12px; margin: 14px 0; }
  .card { flex: 1; border-radius: 14px; padding: 10px 13px; font-size: 12px; }
  .card .ct { font-size: 10px; font-weight: 800; margin-bottom: 2px; }
  .tbl-wrap { border-radius: 13px; overflow: hidden; }
  table.items { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  .compact table.items { font-size: 10.5px; }
  .items thead th { background: ${accent}; color: #fff; padding: 8px 7px; font-weight: 800; }
  .classic .items thead th { border: 1px solid #475569; }
  .items td { padding: 7px; border-bottom: 1px solid #eef1f6; }
  .classic .items td { border: 1px solid #94a3b8; }
  .elegant .items td { border-bottom: 1px solid #e9e4f5; }
  .compact .items td { padding: 4px 6px; }
  .items .alt td { background: #f8fafc; }
  .items .c { text-align: center; }
  .items .r { text-align: right; }
  .items .b { font-weight: 900; }
  .items .mut { color: #94a3b8; }
  .items .name { font-weight: 800; text-align: right; }
  .bottom { display: flex; gap: 14px; align-items: stretch; margin-top: 14px; }
  .modern .bottom { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px; }
  .bottom.dark { border-radius: 16px; padding: 14px; color: #fff; }
  .words { flex: 1; border: 1px dashed #c7d2fe; background: #f5f7ff; border-radius: 10px; padding: 9px 12px; min-width: 0; }
  .words.dark { border-color: rgba(255,255,255,.35); background: transparent; color: #fff; }
  .words .wt { font-size: 10px; font-weight: 800; color: ${accent}; margin-bottom: 3px; }
  .words.dark .wt { color: rgba(255,255,255,.8); }
  .words .wv { font-size: 11.5px; font-weight: 700; line-height: 1.8; overflow-wrap: anywhere; }
  .totals { min-width: 290px; font-size: 12px; }
  .totals .tr { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; color: #64748b; }
  .totals.dark .tr { color: rgba(255,255,255,.8); }
  .totals .grand { display: flex; justify-content: space-between; gap: 12px; margin-top: 6px; padding-top: 8px;
                   border-top: 2px solid ${accent}; font-size: 15px; font-weight: 900; }
  .totals.dark .grand { border-top-color: rgba(255,255,255,.4); }
  .totals .g { color: ${accent}; white-space: nowrap; }
  .totals.dark .g { color: #fde047; }
  .sig { display: grid; grid-template-columns: 1fr 1fr; gap: 70px; margin-top: 30px; text-align: center; color: #475569; font-size: 11px; }
  .sig div { border-top: 1px dashed #94a3b8; padding-top: 6px; }
  .foot { margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 8px; text-align: center; font-size: 10px; color: #64748b; }
  /* خمسة تخطيطات إضافية رسمية — اختلاف في ترتيب المكونات والبنية. */
  .sheet.ledger, .sheet.split, .sheet.letter, .sheet.register, .sheet.project { overflow:visible; }
  .ledger-heading { text-align:center; border-bottom:3px double ${accent}; padding-bottom:12px; }
  .ledger-heading .who { justify-content:center; } .ledger-heading h1 { margin-top:10px; font-size:17px; }
  .ledger-meta { margin:10px 0; border:1px solid #94a3b8; padding:4px 12px; }
  .section-title { font-weight:800; padding:7px 0; border-bottom:1px solid ${accent}; }
  .ledger .items td, .register .items td { border:1px solid #94a3b8; }
  .ledger-summary { display:flex; flex-direction:column; align-items:flex-end; gap:8px; margin-top:12px; }
  .ledger-summary .words { width:100%; }
  .split-heading { border-bottom:3px solid ${accent}; padding-bottom:8px; } .split-heading h1 { font-size:18px; }
  .split-columns { display:grid; grid-template-columns:1fr 1fr; gap:14px; padding:12px 0; }
  .split-document { border-inline-start:1px solid #94a3b8; padding-inline-start:12px; }
  .split-summary { display:flex; gap:12px; margin-top:12px; }
  .letter-head { border-bottom:2px solid ${accent}; padding-bottom:14px; }
  .letter-title { display:flex; justify-content:space-between; align-items:center; margin-top:20px; }
  .letter-title h1 { font-size:20px; } .letter-body { margin-top:18px; }
  .letter-totals { display:flex; justify-content:flex-end; margin:10px 0; }
  .register-heading { display:flex; align-items:center; justify-content:space-between; border-bottom:2px solid ${accent}; padding-bottom:10px; }
  .register-heading h1 { font-size:16px; } .register-info { border-bottom:1px solid #94a3b8; margin-bottom:8px; }
  .register-totals { display:flex; justify-content:flex-end; margin:10px 0; }
  .project-head { display:grid; grid-template-columns:1fr 1fr; gap:16px; align-items:start; }
  .project-title { border-block:2px solid ${accent}; text-align:center; margin:14px 0; padding:8px; }
  .project-title h1 { font-size:20px; } .project-title small { color:#475569; }
  .project-summary { display:flex; flex-direction:column; gap:8px; align-items:flex-end; margin-top:12px; }
  .project-summary .words { width:100%; }
  @media print {
    /* لا تجعل حاوية الشكل تقص الصفوف عند انتقال الفاتورة إلى صفحة أخرى. */
    .sheet, .tbl-wrap { overflow: visible !important; }
    .items thead { display:table-header-group; }
    .items tr { break-inside:avoid; }
  }

</style></head><body>
${pageBackground(settings)}
${watermark(settings)}
${headerImageBlock(settings)}
${body}
${footerImageBlock(settings)}
</body></html>`
}
