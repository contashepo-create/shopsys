/** نفس النسبة تطبق على HTML المعاينة والطباعة، بلا قص أو إخفاء المحتوى. */
export function applyPreviewScale(html: string, percent: number): string {
  const safe = Math.min(120, Math.max(40, Number.isFinite(percent) ? Math.round(percent) : 100))
  if (safe === 100) return html
  const style = `<style data-preview-print-scale>html { zoom: ${safe}% !important; }</style>`
  return /<\/head\s*>/i.test(html) ? html.replace(/<\/head\s*>/i, `${style}</head>`) : `${style}${html}`
}

/** تقدير محافظ لاحتواء مستند قصير داخل A4 دون فرض تصغير غير مقروء على التقارير الطويلة. */
export function estimateA4Scale(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 100
  // نسبة المساحة القابلة للطباعة بعد هوامش اعتيادية، أقل من 297/210 احتياطياً.
  const estimate = Math.floor((width * 1.35 / height) * 20) * 5
  // المستندات الطويلة تُترك متعددة الصفحات بدلاً من ضغطها إلى حجم غير مقروء.
  return estimate >= 70 ? Math.max(70, Math.min(100, estimate)) : 100
}
