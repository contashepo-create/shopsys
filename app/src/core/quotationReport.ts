/**
 * تقرير عروض الأسعار/المناقصات + تصدير Excel/CSV (طلب المالك 2026-12-06 — سد فجوة «لا تقارير عروض»).
 * نموذج خالص يُعرض بمكوّن «التقرير الرسمي» (شاشة + معاينة طباعة + CSV)، ومصنف Excel (SpreadsheetML)
 * بثلاث أوراق: الملخص · العروض · البنود — يفتح في Excel/LibreOffice مباشرة.
 *
 * المؤشرات: عدد العروض وقيمتها · الفوز/الخسارة/قيد البت · نسبة الفوز (فائز ÷ (فائز+خاسر)) ·
 * متوسط أيام البت · القيمة المتوقعة للمقدَّمة · تنتهي قريباً/منتهية · بالحالة/بالشهر/بالعميل/بالمندوب/بأسباب الخسارة.
 */
import type { FormalReportCell, FormalReportModel, FormalReportSection } from './formalReport.ts'
import {
  QUOTATION_LOST_REASON_LABELS, QUOTATION_STATUS_LABELS, quotationExpired, quotationExpiringWithin, quotationTotals,
  type Quotation, type QuotationLostReason, type QuotationStatus,
} from './contracting.ts'

export interface QuotationReportEmployee { id: number; nameAr: string }

export interface QuotationReportArgs {
  quotes: readonly Quotation[]
  employees?: readonly QuotationReportEmployee[]
  /** تنسيق مبلغ نصي بلا عملة (مثل 1,234.56) */
  fmt: (minor: number) => string
  today: string
  companyName: string
  printedBy?: string
  /** فترة اختيارية YYYY-MM-DD..YYYY-MM-DD على تاريخ العرض */
  from?: string
  to?: string
}

const STATUS_ORDER: QuotationStatus[] = ['draft', 'submitted', 'won', 'lost']
const num = (value: string, tone?: FormalReportCell['tone']): FormalReportCell => ({ value, tone })
const daysBetween = (from: string, to: string): number => Math.max(0, Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86_400_000))

export function quotationStatusCounts(quotes: readonly Quotation[]): Record<QuotationStatus, number> {
  const counts: Record<QuotationStatus, number> = { draft: 0, submitted: 0, won: 0, lost: 0 }
  for (const q of quotes) counts[q.status]++
  return counts
}
/** نسبة الفوز = فائز ÷ (فائز + خاسر) — 0 إن لم يُبتّ في شيء بعد */
export function quotationWinRate(closed: { won: number; lost: number }): number {
  const decided = closed.won + closed.lost
  return decided ? Math.round((closed.won / decided) * 1000) / 10 : 0
}

export function quotationReportModel(args: QuotationReportArgs): FormalReportModel {
  const { quotes, employees = [], fmt, today, companyName, printedBy, from, to } = args
  const inPeriod = quotes.filter((q) => (!from || q.date >= from) && (!to || q.date <= to))
  const total = (list: readonly Quotation[]) => list.reduce((sum, q) => sum + quotationTotals(q.lines, q.discountPercent).grossMinor, 0)
  const counts = quotationStatusCounts(inPeriod)
  const decided = inPeriod.filter((q) => q.status === 'won' || q.status === 'lost')
  const winRate = quotationWinRate({ won: counts.won, lost: counts.lost })
  const avgDays = decided.length
    ? Math.round(decided.reduce((sum, q) => sum + daysBetween(q.submittedAt?.slice(0, 10) ?? q.date, (q.wonAt ?? q.lostAt)?.slice(0, 10) ?? q.date), 0) / decided.length)
    : 0
  const expected = inPeriod.filter((q) => q.status === 'submitted').reduce((sum, q) => sum + Math.round(quotationTotals(q.lines, q.discountPercent).grossMinor * q.winProbability / 100), 0)
  const expiring = inPeriod.filter((q) => quotationExpiringWithin(q, today, 7) && !quotationExpired(q, today))
  const expired = inPeriod.filter((q) => quotationExpired(q, today))
  const repName = (q: Quotation) => (q.salesRepEmployeeId == null ? 'غير مسند' : employees.find((e) => e.id === q.salesRepEmployeeId)?.nameAr ?? `موظف #${q.salesRepEmployeeId}`)

  const indicators = [
    { label: 'عدد العروض', value: String(inPeriod.length), emphasis: true },
    { label: 'قيمتها شاملة الضريبة', value: fmt(total(inPeriod)), emphasis: true },
    { label: 'فائز / خاسر / قيد البت / مسودة', value: `${counts.won} / ${counts.lost} / ${counts.submitted} / ${counts.draft}` },
    { label: 'نسبة الفوز (فائز ÷ المبتوتة)', value: `${winRate}٪` },
    { label: 'قيمة الفائز', value: fmt(total(inPeriod.filter((q) => q.status === 'won'))), emphasis: true },
    { label: 'قيمة الخاسر', value: fmt(total(inPeriod.filter((q) => q.status === 'lost'))) },
    { label: 'القيمة المتوقعة للمقدَّمة (× الاحتمالية)', value: fmt(expected) },
    { label: 'متوسط أيام البت', value: `${avgDays} يوم` },
    { label: 'تنتهي صلاحيته خلال 7 أيام', value: String(expiring.length) },
    { label: 'منتهي الصلاحية (مسودة/مقدَّم)', value: String(expired.length) },
  ]

  const statusRows = STATUS_ORDER.map((status) => {
    const list = inPeriod.filter((q) => q.status === status)
    return { cells: [`${QUOTATION_STATUS_LABELS[status].icon} ${QUOTATION_STATUS_LABELS[status].nameAr}`, String(list.length), fmt(total(list)), list.length ? `${Math.round((list.length / Math.max(1, inPeriod.length)) * 100)}٪` : '—'], emphasis: 'highlight' as const }
  })

  const byMonth = new Map<string, Quotation[]>()
  for (const q of inPeriod) {
    const key = q.date.slice(0, 7)
    byMonth.set(key, [...(byMonth.get(key) ?? []), q])
  }
  const monthRows = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => {
    const c = quotationStatusCounts(list)
    return { cells: [month, String(list.length), fmt(total(list)), `${quotationWinRate({ won: c.won, lost: c.lost })}٪`, String(list.filter((q) => quotationExpired(q, today)).length)] }
  })

  const byClient = new Map<string, Quotation[]>()
  for (const q of inPeriod) byClient.set(q.clientName, [...(byClient.get(q.clientName) ?? []), q])
  const clientRows = [...byClient.entries()].sort((a, b) => total(b[1]) - total(a[1])).map(([client, list]) => {
    const c = quotationStatusCounts(list)
    return { cells: [client, String(list.length), fmt(total(list)), String(c.won), String(c.lost), `${quotationWinRate({ won: c.won, lost: c.lost })}٪`] }
  })

  const byRep = new Map<string, Quotation[]>()
  for (const q of inPeriod) byRep.set(repName(q), [...(byRep.get(repName(q)) ?? []), q])
  const repRows = [...byRep.entries()].sort((a, b) => total(b[1]) - total(a[1])).map(([rep, list]) => {
    const c = quotationStatusCounts(list)
    return { cells: [rep, String(list.length), fmt(total(list)), String(c.won), fmt(total(list.filter((q) => q.status === 'won'))), `${quotationWinRate({ won: c.won, lost: c.lost })}٪`] }
  })

  const lostCounts = new Map<QuotationLostReason, { count: number; minor: number }>()
  for (const q of inPeriod.filter((x) => x.status === 'lost')) {
    const reason = q.lostReason ?? 'other'
    const entry = lostCounts.get(reason) ?? { count: 0, minor: 0 }
    entry.count++
    entry.minor += quotationTotals(q.lines, q.discountPercent).grossMinor
    lostCounts.set(reason, entry)
  }
  const lostRows = [...lostCounts.entries()].sort((a, b) => b[1].minor - a[1].minor).map(([reason, v]) => ({ cells: [QUOTATION_LOST_REASON_LABELS[reason], String(v.count), fmt(v.minor)] }))

  const listRows = [...inPeriod].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map((q) => ({
    cells: [q.quoteNumber, q.date, q.clientName, q.titleAr, num(fmt(quotationTotals(q.lines, q.discountPercent).grossMinor)), `${QUOTATION_STATUS_LABELS[q.status].icon} ${QUOTATION_STATUS_LABELS[q.status].nameAr}${q.lostReason ? ` — ${QUOTATION_LOST_REASON_LABELS[q.lostReason]}` : ''}${quotationExpired(q, today) ? ' — منتهي' : ''}`, q.projectId != null ? `مشروع #${q.projectId}` : '—', repName(q)],
  }))

  const sections: FormalReportSection[] = [
    { title: 'ملخص بالحالة', note: `${inPeriod.length} عرض`, headers: ['الحالة', 'العدد', 'القيمة شاملة الضريبة', 'النسبة'], numCols: [1, 2, 3], rows: statusRows, totalRow: ['الإجمالي', String(inPeriod.length), fmt(total(inPeriod)), '100٪'] },
    { title: 'بالشهر (تاريخ العرض)', headers: ['الشهر', 'العروض', 'القيمة', 'نسبة الفوز', 'منتهية الصلاحية'], numCols: [1, 2, 3, 4], rows: monthRows },
    { title: 'بالعميل', headers: ['العميل', 'العروض', 'القيمة', 'فائز', 'خاسر', 'نسبة الفوز'], numCols: [1, 2, 3, 4, 5], rows: clientRows },
    { title: 'بالمندوب المسؤول', headers: ['المندوب', 'العروض', 'القيمة', 'فائز', 'قيمة الفائز', 'نسبة الفوز'], numCols: [1, 2, 3, 4, 5], rows: repRows },
    { title: 'أسباب الخسارة', headers: ['السبب', 'العروض', 'القيمة'], numCols: [1, 2], rows: lostRows },
    { title: 'قائمة العروض', note: `${inPeriod.length} عرض`, headers: ['الرقم', 'التاريخ', 'العميل', 'العنوان', 'القيمة', 'الحالة', 'المشروع', 'المندوب'], numCols: [4], rows: listRows },
  ]

  return {
    title: 'تقرير عروض الأسعار والمناقصات',
    subtitle: 'الفوز والخسارة ونسبة التحول — بالحالة والشهر والعميل والمندوب',
    meta: [
      { label: 'الفترة', value: from || to ? `${from ?? 'البداية'} ← ${to ?? today}` : 'كل الفترات' },
      { label: 'تاريخ التقرير', value: today },
    ],
    indicators,
    sections,
    notes: [
      'نسبة الفوز = العروض الفائزة ÷ (الفائزة + الخاسرة)؛ المسودات والمقدَّمة قيد البت لا تدخل في النسبة.',
      'القيم شاملة الضريبة بعد خصومات البنود والمستند؛ القيمة المتوقعة = قيمة المقدَّم × احتمالية الفوز.',
      '«منتهي الصلاحية» = مسودة أو مقدَّم تجاوز تاريخ «ساري حتى».',
    ],
    companyName,
    printedBy,
  }
}

/** صفوف تصدير العروض — رأس واحد لكل صف (Excel/CSV) */
export function quotationExportRows(quotes: readonly Quotation[], employees: readonly QuotationReportEmployee[] = [], today = ''): { headers: string[]; rows: (string | number)[][] } {
  const headers = ['الرقم', 'النوع', 'التاريخ', 'ساري حتى', 'العميل', 'العنوان', 'الحالة', 'سبب الخسارة', 'القيمة قبل الخصم', 'الخصم', 'الصافي', 'الضريبة', 'الإجمالي شامل الضريبة', 'خصم المستند ٪', 'الاحتمالية ٪', 'المنتهي', 'المندوب', 'المشروع', 'عدد البنود', 'آخر إرسال', 'قبول العميل']
  const rows = quotes.map((q) => {
    const t = quotationTotals(q.lines, q.discountPercent)
    const lastSend = [...(q.events ?? [])].reverse().find((e) => e.kind === 'send')
    return [
      q.quoteNumber, q.kind === 'tender' ? 'مناقصة' : 'عرض سعر', q.date, q.validUntil, q.clientName, q.titleAr,
      QUOTATION_STATUS_LABELS[q.status].nameAr, q.lostReason ? QUOTATION_LOST_REASON_LABELS[q.lostReason] : '',
      t.listMinor / 100, t.discountMinor / 100, t.netMinor / 100, t.taxMinor / 100, t.grossMinor / 100,
      q.discountPercent ?? 0, q.winProbability, today && quotationExpired(q, today) ? 'نعم' : 'لا',
      q.salesRepEmployeeId == null ? '' : employees.find((e) => e.id === q.salesRepEmployeeId)?.nameAr ?? String(q.salesRepEmployeeId),
      q.projectId == null ? '' : String(q.projectId), q.lines.length,
      lastSend ? `${lastSend.at.slice(0, 10)} ${lastSend.channel ?? ''}`.trim() : '',
      q.acceptance ? `${q.acceptance.at.slice(0, 10)} — ${q.acceptance.by}` : '',
    ]
  })
  return { headers, rows }
}

/** صفوف البنود لكل عرض — ورقة ثانية في التصدير */
export function quotationExportLineRows(quotes: readonly Quotation[]): { headers: string[]; rows: (string | number)[][] } {
  const headers = ['رقم العرض', 'العميل', '#', 'البند', 'الوصف', 'الكمية', 'الوحدة', 'سعر الوحدة', 'خصم البند ٪', 'إجمالي البند', 'نسبة الضريبة ٪', 'شامل الضريبة؟', 'التكلفة التقديرية']
  const rows: (string | number)[][] = []
  for (const q of quotes) q.lines.forEach((line, index) => {
    const gross = Math.round(line.qty * line.unitPriceMinor)
    const net = gross - Math.round(gross * (line.discountPercent ?? 0) / 100)
    rows.push([q.quoteNumber, q.clientName, index + 1, line.nameAr, line.descriptionAr, line.qty, line.unitAr, line.unitPriceMinor / 100, line.discountPercent ?? 0, net / 100, line.vatPercent ?? 0, line.taxIncluded ? 'نعم' : 'لا', Math.round(line.qty * line.estCostMinor) / 100])
  })
  return { headers, rows }
}

/** مصنف Excel (SpreadsheetML 2003) بثلاث أوراق: الملخص · العروض · البنود — يفتح في Excel وLibreOffice */
export function quotationExcelXml(args: { companyName: string; today: string; summary: { label: string; value: string }[]; quotes: readonly Quotation[]; employees?: readonly QuotationReportEmployee[] }): string {
  const esc = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const cellXml = (value: string | number) => typeof value === 'number' && Number.isFinite(value)
    ? `<Cell ss:StyleID="n"><Data ss:Type="Number">${value}</Data></Cell>`
    : `<Cell><Data ss:Type="String">${esc(value)}</Data></Cell>`
  const sheet = (name: string, headers: string[], rows: (string | number)[][]) => `   <Worksheet ss:Name="${esc(name)}">
    <Table>
     <Row>${headers.map((h) => `<Cell ss:StyleID="h"><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('')}</Row>
${rows.map((row) => `     <Row>${row.map(cellXml).join('')}</Row>`).join('\n')}
    </Table>
   </Worksheet>`
  const exportRows = quotationExportRows(args.quotes, args.employees ?? [], args.today)
  const lineRows = quotationExportLineRows(args.quotes)
  const summaryHeaders = ['المؤشر', 'القيمة']
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#EEF2FF" ss:Pattern="Solid"/></Style>
  <Style ss:ID="n"><NumberFormat ss:Format="#,##0.00"/></Style>
 </Styles>
${sheet('الملخص', summaryHeaders, [[args.companyName, args.today], ...args.summary.map((i) => [i.label, i.value])])}
${sheet('العروض', exportRows.headers, exportRows.rows)}
${sheet('البنود', lineRows.headers, lineRows.rows)}
</Workbook>
`
}
