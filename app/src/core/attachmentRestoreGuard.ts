/** حراسة المرفقات المضمّنة أثناء استبدال اللقطة؛ ليست تخزين ملفات أو فحص صحة طبية. */
type State = Record<string, unknown>
type Attachment = Record<string, unknown>
const groups = {
  patientAttachments: ['patientId', 'mime', 'dataUrl'],
  documentFiles: ['documentKind', 'documentId', 'mime', 'dataUrl'],
} as const

function index(state: State, group: keyof typeof groups): Map<number, Attachment> {
  const value = state[group]
  if (value === undefined) return new Map() // إصدار أقدم لم يحتو المجموعة
  if (!Array.isArray(value)) throw new Error(`مجموعة المرفقات ${group} غير صالحة — لم تُستعد البيانات`)
  const found = new Map<number, Attachment>()
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`سجل المرفق ${group} غير صالح — لم تُستعد البيانات`)
    const attachment = row as Attachment, id = attachment.id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || found.has(id)) throw new Error(`معرف المرفق ${group} غير صالح أو مكرر — لم تُستعد البيانات`)
    found.set(id, attachment)
  }
  return found
}

/** لا تُظهر اسم الملف أو محتواه؛ تسمح بإضافة مرفقات ولا تغيّر التاريخ. */
export function assertAttachmentRestorePreserved(current: State, incoming: State): void {
  for (const group of Object.keys(groups) as (keyof typeof groups)[]) {
    const previous = index(current, group), next = index(incoming, group)
    for (const [id, old] of previous) {
      const restored = next.get(id)
      if (!restored) throw new Error(`النسخة تسقط مرفقاً محلياً من ${group} #${id} — لم تُستعد البيانات`)
      for (const key of groups[group]) {
        if (old[key] !== restored[key]) throw new Error(`النسخة تغيّر محتوى مرفق أو مرجعه من ${group} #${id} — لم تُستعد البيانات`)
      }
    }
  }
}
