/**
 * خلفيات طباعة **جاهزة في النظام** — طلب المالك 2026-12-06: «طباعة التقارير خلفية
 * جاهزة مسبقاً في النظام». لا رفع ولا تصميم: نقرة واحدة تختار واحدة فتُطبَّع خلف كل
 * تقرير بشفافية الخلفية المضبوطة.
 *
 * الصور نفسها خلفيات الخطابات المسبقة (إطارات A4 ملوّنة مركزها فاتح فلا تحجب النص)
 * وتُدرج كـ data URL في خانة «خلفية الصفحة»، فتمرّ في مسار الطباعة نفسه
 * (`resolvePrintBackground` ← الطابعة) بلا استثناء ولا حقل جديد — وصورة مرفوعة
 * من الجهاز تحلّها تلقائياً لأن الخانة واحدة.
 */
import { LETTER_BACKGROUNDS, LETTER_BACKGROUND_IMAGES } from './letterBackgrounds.ts'

const PRESET_ORDER = ['formal', 'corporate', 'heritage', 'minimal', 'geometry', 'navy', 'ribbon', 'arch', 'diagonal', 'laurel'] as const

export type PrintBackgroundPresetId = (typeof PRESET_ORDER)[number]

export interface PrintBackgroundPreset { id: PrintBackgroundPresetId; name: string; url: string }

export const PRINT_BACKGROUND_PRESETS: readonly PrintBackgroundPreset[] = PRESET_ORDER.map((id) => ({ id, name: LETTER_BACKGROUNDS[id], url: LETTER_BACKGROUND_IMAGES[id] }))

/** معرّف الخلفية الجاهزة المطابقة لصورة في الإعدادات — '' لصورة مرفوعة من الجهاز أو خانة فارغة */
export function printBackgroundPresetId(dataUrl: unknown): PrintBackgroundPresetId | '' {
  if (typeof dataUrl !== 'string' || dataUrl === '') return ''
  return PRINT_BACKGROUND_PRESETS.find((preset) => preset.url === dataUrl)?.id ?? ''
}
