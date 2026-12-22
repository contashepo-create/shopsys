/**
 * قراءة صورة عنصر طباعة (خلفية/ترويسة/تذييل) من ملف — طلب المالك 2026-12-06.
 *
 * PNG/JPEG/WebP فقط، حتى 1.5 ميغابايت، وتُصغَّر تلقائياً إن تجاوزت 1600بكسل
 * كي لا يتضخم التخزين بترويسة مصوَّرة ضخمة تُنسخ في كل قسم. الشفافية تُحفظ
 * للصور PNG (ترويسة بلا خلفية)، والباقي يُخرج JPEG بجودة طباعة كافية.
 * بلا canvas (متصفح قديم/اختبار) تُعاد الصورة كما قُرئت إن كانت ضمن الحد.
 */
import { PRINT_ASSET_MAX_BYTES } from '../../core/receipt.ts'

/** أنواع MIME المقبولة — معلنة اتحاداً كي تُقارَن بها أنواع الملفات بأمان */
const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const
const ACCEPTED: readonly string[] = Object.values(MIME)
const MAX_EDGE = 1600

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('تعذرت قراءة الصورة'))
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('تعذرت قراءة الصورة')))
    reader.readAsDataURL(file)
  })
}

function decode(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onerror = () => reject(new Error('تعذر فتح الصورة؛ اختر ملف صورة صالحاً'))
    image.onload = () => resolve(image)
    image.src = dataUrl
  })
}

export async function readPrintAssetFile(file: File | undefined | null): Promise<string> {
  if (!file) throw new Error('اختر ملف صورة')
  if (!ACCEPTED.includes(file.type)) throw new Error('اختر صورة PNG أو JPEG أو WebP')
  if (file.size === 0 || file.size > PRINT_ASSET_MAX_BYTES) throw new Error('حجم الصورة كبير — الحد 1.5 ميغابايت')
  const data = await readAsDataUrl(file)
  const image = await decode(data)
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('أبعاد الصورة غير صالحة')
  const longest = Math.max(image.naturalWidth, image.naturalHeight)
  if (longest <= MAX_EDGE) return data
  const canvas = document.createElement('canvas')
  const scale = MAX_EDGE / longest
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) return data
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const output = file.type === MIME.png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88)
  if (output.length > PRINT_ASSET_MAX_BYTES) throw new Error('الصورة كبيرة حتى بعد تصغيرها — اختر صورة أبسط')
  return output
}

/** اسم مقترح للعنصر من اسم الملف بلا امتداد — «ترويسة-الشركة.png» ⇒ «ترويسة-الشركة» */
export function printAssetNameFromFile(file: File | undefined | null, fallback: string): string {
  const base = (file?.name ?? '').replace(/\.[^.]+$/, '').trim()
  return (base || fallback).slice(0, 60)
}
