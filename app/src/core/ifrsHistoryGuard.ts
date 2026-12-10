/**
 * 1.0.83 (د4): حارس تاريخ حركات IFRS 15/9 عند الدمج والاستعادة.
 *
 * كل حركة هنا مستند موثق بقيد واحد (تعديل المخصص · تخفيض دين معدوم · تقدير عقد
 * ضعيف · رأسمالة تكلفة عقد) — لا تُسقط ولا تُغيَّر أصولها بالنسخ. أصل تكلفة العقد
 * يتحرك فقط بالزيادة: طفو وإعدام يُضافان ولا يُحذفان ولا يُحرَّف تاريخهما.
 *
 * قواعد مستمدة من IFRS 15/9 قيد المراجعة — لا تُعلن «مطابقة IFRS» إلا بتوقيع مختص محاسبي.
 */

type Row = Record<string, unknown>

const IMMUTABLE_COLLECTIONS = ['eclAdjustments', 'badDebtWriteOffs', 'onerousEstimates'] as const
const COLLECTION_LABELS: Record<(typeof IMMUTABLE_COLLECTIONS)[number] | 'contractCostAssets', string> = {
  eclAdjustments: 'تعديلات المخصص الائتماني',
  badDebtWriteOffs: 'تخفيضات الديون المعدومة',
  onerousEstimates: 'تقديرات العقود الضعيفة',
  contractCostAssets: 'أصول تكاليف العقود',
}

/** حقول أصل تكلفة العقد التي لا تتغير بعد الرأسمالة. */
const ASSET_ORIGIN_KEYS = ['id', 'number', 'kind', 'projectId', 'date', 'sourceEntryId', 'expenseAccountCode', 'amountMinor', 'amortization', 'startDate', 'endDate', 'journalEntryId', 'approvedBy', 'requestedBy', 'createdAt'] as const

function rows(value: unknown, label: string): Row[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error(`سجل ${label} غير صالح — راجع الأدلة`)
  return value as Row[]
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => same(value, b[i]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const x = a as Row, y = b as Row
  const keys = Object.keys(x).filter(key => x[key] !== undefined), other = Object.keys(y).filter(key => y[key] !== undefined)
  return keys.length === other.length && keys.every(key => Object.prototype.hasOwnProperty.call(y, key) && same(x[key], y[key]))
}

function nonNegative(row: Row, key: string, label: string): number {
  const value = row[key] === undefined ? 0 : row[key]
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${label}: مبلغ غير صالح — راجع الأدلة`)
  return value as number
}

function assertImmutablePreserved(name: (typeof IMMUTABLE_COLLECTIONS)[number], current: Row, incoming: Row): void {
  const label = COLLECTION_LABELS[name]
  const previous = rows(current[name], label), next = rows(incoming[name], label)
  if (previous.length === 0) return
  const indexed = new Map(next.map(row => [row?.id, row]))
  for (const old of previous) {
    if (!old || typeof old !== 'object' || !Number.isSafeInteger(old.id)) throw new Error(`${label}: سجل محلي بلا معرف — راجع الأدلة`)
    const candidate = indexed.get(old.id)
    // الملاحظة وصف حر قد يُحرَّف من جهاز آخر؛ الأرقام والأدلة والاعتماد لا تتغير
    const origin = (row: Row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'note'))
    if (!candidate || !same(origin(old), origin(candidate))) throw new Error(`النسخة تسقط أو تغيّر ${label.slice(0, -1)} #${String(old.id)} — راجع الأدلة`)
  }
}

/**
 * أصل تكلفة العقد: الأصل ثابت، والحركة تتراكم فقط — الطفو والإعدام لا ينقصان
 * ولا يُحذف أحدهما، وحركة محفوظة لا تُعدَّل، والحالة تتبع المبالغ لا تخالفها.
 */
function assertAssetsPreserved(current: Row, incoming: Row): void {
  const label = COLLECTION_LABELS.contractCostAssets
  const previous = rows(current.contractCostAssets, label), next = rows(incoming.contractCostAssets, label)
  if (previous.length === 0) return
  const indexed = new Map(next.map(row => [row?.id, row]))
  for (const old of previous) {
    if (!old || typeof old !== 'object' || !Number.isSafeInteger(old.id)) throw new Error(`${label}: سجل محلي بلا معرف — راجع الأدلة`)
    const candidate = indexed.get(old.id)
    if (!candidate) throw new Error(`النسخة تسقط أصل تكلفة عقد #${String(old.id)} — راجع الأدلة`)
    for (const key of ASSET_ORIGIN_KEYS) {
      if (!same(old[key], candidate[key])) throw new Error(`النسخة تغيّر أصل تكلفة عقد #${String(old.id)} (${key}) — راجع الأدلة`)
    }
    for (const key of ['amortizedMinor', 'writtenOffMinor'] as const) {
      const before = nonNegative(old, key, label), after = nonNegative(candidate, key, label)
      if (after < before) throw new Error(`النسخة تُنقص ${key === 'amortizedMinor' ? 'المطفأ' : 'المعدَم'} من أصل تكلفة عقد #${String(old.id)} — راجع الأدلة`)
    }
    const amount = nonNegative(old, 'amountMinor', label), amortized = nonNegative(candidate, 'amortizedMinor', label), writtenOff = nonNegative(candidate, 'writtenOffMinor', label)
    if (amortized + writtenOff > amount) throw new Error(`أصل تكلفة عقد #${String(old.id)}: الطفو والإعدام يتجاوزان الأصل — راجع الأدلة`)
    const oldMoves = rows(old.amortizations, `${label} · حركات`), newMoves = rows(candidate.amortizations, `${label} · حركات`)
    if (newMoves.length < oldMoves.length) throw new Error(`النسخة تحذف حركة طفو من أصل تكلفة عقد #${String(old.id)} — راجع الأدلة`)
    for (let i = 0; i < oldMoves.length; i++) {
      if (!same(oldMoves[i], newMoves[i])) throw new Error(`النسخة تغيّر حركة طفو محفوظة في أصل تكلفة عقد #${String(old.id)} — راجع الأدلة`)
    }
    const sum = newMoves.reduce((total, row) => total + nonNegative(row, 'amountMinor', `${label} · حركات`), 0)
    if (sum !== amortized) throw new Error(`أصل تكلفة عقد #${String(old.id)}: مجموع حركات الطفو لا يطابق المطفأ — راجع الأدلة`)
    // الحالة تتبع المبالغ: نشط ما دام الباقي موجبًا، وإلا «مطفأ بالكامل» أو «مُعدَم» حسب آخر حركة؛
    // و«أُلغيت رأسمالته» لا يكون إلا قبل أي طفو أو إعدام (قيد الرأسمالة معكوس من سجله)
    const status = candidate.status
    const consistent = status === 'reversed'
      ? amortized === 0 && writtenOff === 0
      : writtenOff + amortized >= amount ? (status === 'fully_amortized' || status === 'written_off') : status === 'active'
    if (!consistent) throw new Error(`أصل تكلفة عقد #${String(old.id)}: الحالة لا تتبع مبالغه — راجع الأدلة`)
  }
}

/**
 * يفحص حفظ أصول حركات IFRS المحفوظة محليًا في اللقطة الواردة. لا يثبت صحة
 * القيود أو الأرصدة — ذلك في مستنداتها وأدلتها عند الإنشاء.
 */
export function assertIfrsHistoryPreserved(current: Row, incoming: Row): void {
  for (const name of IMMUTABLE_COLLECTIONS) assertImmutablePreserved(name, current, incoming)
  assertAssetsPreserved(current, incoming)
}
