import { validUserSignature } from '../../core/userPreferences.ts'

/** طبقة صور مؤقتة على الصفحة الأولى فقط؛ لا تعدّل المستند أو تفضيلات الطباعة المحفوظة. */
export interface PreviewMark { dataUrl: string; x: number; y: number; width: number }
const clamp = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback

export function applyPreviewMarks(html: string, marks: readonly PreviewMark[]): string {
  const safe = marks.filter(mark => validUserSignature(mark.dataUrl)).map(mark => ({
    dataUrl: mark.dataUrl, x: clamp(mark.x, 0, 90, 0), y: clamp(mark.y, 0, 260, 0), width: clamp(mark.width, 10, 60, 30),
  }))
  if (!safe.length || !/<\/body\s*>/i.test(html)) return html
  const images = safe.map(({ dataUrl, x, y, width }) =>
    `<img alt="" src="${dataUrl}" style="position:absolute;left:${x}%;top:${y}mm;width:${width}mm;max-width:calc(100% - ${x}%);max-height:30mm;object-fit:contain" />`).join('')
  // صندوق موضعه أول صفحة المستند، وليس fixed كي لا يتكرر على كل الصفحات.
  const layer = `<div data-preview-mark-layer aria-hidden="true" style="position:absolute;inset:0 auto auto 0;width:100%;height:0;z-index:2147483000;pointer-events:none">${images}</div>`
  const positioned = /<\/head\s*>/i.test(html) ? html.replace(/<\/head\s*>/i, '<style data-preview-mark-style>body{position:relative!important}</style></head>') : html
  return positioned.replace(/<\/body\s*>/i, `${layer}</body>`)
}
