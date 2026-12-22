/**
 * توكن اعتماد المشرف — D-3 (مراجعة شاملة §6-6، منفَّذ 2026-12-16)
 *
 * المشكلة: `useSupervisorApproval` يتحقق من رقم المشرف في الواجهة ثم يمرّر **اسمًا مجرَّدًا** للمخزن،
 * وكان المخزن يثق به. أي استدعاء للمخزن يتجاوز الواجهة (شبكة المحل، طبقة تطوير) كان يستطيع تمرير
 * `approvedBy: 'المالك'` بلا اعتماد حقيقي.
 *
 * الحل: `approveByPin` — بعد نجاح الرقم — يُسجّل **اعتمادًا حيًّا** في سجل عملية-محلي (لا يُقروء من
 * خارج العملية): { اسم المعتمد، طالب الاعتماد، الصلاحية، انتهاء 120 ثانية، استخدام واحد }.
 * الغلاف المركزي للأفعال (`guardFinancialState` في repo.ts) يمرّر أسماء المعتمدين على
 * `resolveApprovalArgs` قبل تنفيذ الفعل:
 *   • جلسة المالك (بلا مستخدم فعال): الاسم المجرد مقبول — المالك الجذر.
 *   • اسم مجرد لغير المالك: مقبول فقط إن كان المستخدم الحالي يملك صلاحية الحقل نفسه (ختم نفسه)،
 *     وإلا يجب أن يطابق اعتمادًا حيًّا (الاسم + الطالب + صلاحية الحقل) فيُستهلك.
 * لا تغيير في الواجهة أو في الرحلة الشبكية: `approveByPin` متاح عن بُعد عمدًا، والسجل يُنشأ في
 * عملية المضيف وهي العملية نفسها التي تنفّذ الفعل لاحقًا.
 */

import { ACTION_APPROVAL_FIELDS, SELF_STAMP } from './actionPermissions.ts'

export const SUPERVISOR_APPROVAL_TTL_MS = 120_000

export interface LiveSupervisorApproval {
  approvedBy: string
  byUserId: number | null
  requesterId: number | null
  permId: string | null
  expiresAt: number
}

const live = new Map<string, LiveSupervisorApproval[]>()
const keyOf = (name: string, requesterId: number | null) => `${requesterId ?? 'owner'}\u0000${name.trim()}`

/** يُستدعى من approveByPin فقط بعد تحقق الرقم. يعيد الاسم نفسه لتسهيل الاندماج. */
export function registerSupervisorApproval(record: Omit<LiveSupervisorApproval, 'expiresAt'>, now = Date.now()): string {
  const list = live.get(keyOf(record.approvedBy, record.requesterId)) ?? []
  list.push({ ...record, expiresAt: now + SUPERVISOR_APPROVAL_TTL_MS })
  live.set(keyOf(record.approvedBy, record.requesterId), list)
  return record.approvedBy
}

export type ApprovalResolution =
  | { ok: true; source: 'self-permission' | 'live-approval'; permId?: string | null }
  | { ok: false; reason: 'no-live-approval' | 'expired' | 'perm-mismatch' }

/**
 * يتحقق من اسم معتمد في جلسة غير المالك: إن كان المستخدم الحالي يملك إحدى صلاحيات الحقل فالختم باسمه
 * مشروع؛ وإلا يستهلك أقرب اعتماد حيّ يطابق الاسم والطالب وإحدى الصلاحيات (استخدام واحد).
 */
export function resolveSupervisorApproval(input: {
  name: string
  requesterId: number | null
  requesterPerms: ReadonlySet<string>
  requesterName: string | null
  fieldPerms: readonly string[]
  now?: number
}): ApprovalResolution {
  const now = input.now ?? Date.now()
  /* ختم النفس: من يملك صلاحية الحقل يختم باسمه هو فقط — نسب الاعتماد لغيره (حتى «المالك») يلزم له اعتماد حيّ. */
  if (input.name.trim() === (input.requesterName ?? '').trim() && input.fieldPerms.some((p) => input.requesterPerms.has(p))) return { ok: true, source: 'self-permission', permId: null }
  const k = keyOf(input.name, input.requesterId)
  const all = live.get(k) ?? []
  const list = all.filter((a) => a.expiresAt > now)
  if (list.length === 0) {
    live.delete(k)
    return { ok: false, reason: all.length > 0 ? 'expired' : 'no-live-approval' }
  }
  const idx = list.findIndex((a) => a.permId == null || input.fieldPerms.includes(a.permId))
  if (idx < 0) return { ok: false, reason: 'perm-mismatch' }
  const permId = list[idx]!.permId
  list.splice(idx, 1)
  if (list.length === 0) live.delete(k); else live.set(k, list)
  return { ok: true, source: 'live-approval', permId }
}

/** يُستدعى من الخروج وتصفير بيانات الفرع: الاعتمادات الحيّة تخصّ جلسة أو بيانات انتهت فلا تُورَّث. */
export function clearSupervisorApprovals(): void { live.clear() }

export interface ApprovalArgsContext {
  requesterId: number | null
  requesterPerms: ReadonlySet<string>
  requesterName: string | null
}

export class SupervisorApprovalError extends Error {}

/**
 * يمرّ على وسائط الفعل ويُتحقق من كل حقل اسم معتمد (موضوعي في كائن أو موضعي برقم الوسيط) وفق
 * ACTION_APPROVAL_FIELDS. يعيد وسائط جديدة (لا يُعدّل كائنات المستدعي) أو يرمي SupervisorApprovalError.
 */
export interface ApprovalArgsResult { args: unknown[]; consumedPerms: string[] }

export function resolveApprovalArgs(action: string, args: readonly unknown[], ctx: ApprovalArgsContext, now = Date.now()): ApprovalArgsResult {
  const cfg = ACTION_APPROVAL_FIELDS[action]
  if (!cfg) return { args: [...args], consumedPerms: [] }
  const ownerSession = ctx.requesterId == null
  const consumedPerms: string[] = []
  const check = (value: unknown, perms: readonly string[], where: string): unknown => {
    if (typeof value !== 'string' || !value.trim()) return value
    if (ownerSession) return value
    if (perms.includes(SELF_STAMP)) {
      if (value.trim() !== (ctx.requesterName ?? '').trim()) throw new SupervisorApprovalError(`لا يمكن نسب «${where}» لغير المستخدم الحالي — الهوية تُؤخذ من جلسة الدخول`)
      return value
    }
    const r = resolveSupervisorApproval({ name: value, requesterId: ctx.requesterId, requesterPerms: ctx.requesterPerms, requesterName: ctx.requesterName, fieldPerms: perms, now })
    if (r.ok) { if (r.permId) consumedPerms.push(r.permId); return value }
    if (r.reason === 'expired') throw new SupervisorApprovalError(`اعتماد «${value}» لـ«${where}» انتهت صلاحيته (أكثر من ${Math.round(SUPERVISOR_APPROVAL_TTL_MS / 1000)} ثانية) — اطلب الاعتماد مجددًا`)
    if (r.reason === 'perm-mismatch') throw new SupervisorApprovalError(`اعتماد «${value}» لا يغطي صلاحية «${where}» — اطلب اعتمادًا لهذه العملية تحديدًا`)
    throw new SupervisorApprovalError(`اسم المعتمد «${value}» غير موثوق — يلزم اعتماد مشرف برقم سري لهذه العملية (${where})`)
  }
  const next = [...args]
  for (const [key, perms] of Object.entries(cfg.keys ?? {})) {
    for (let i = 0; i < next.length; i++) {
      const a = next[i]
      if (a && typeof a === 'object' && !Array.isArray(a) && typeof (a as Record<string, unknown>)[key] === 'string') {
        next[i] = { ...(a as Record<string, unknown>), [key]: check((a as Record<string, unknown>)[key], perms!, key) }
      }
    }
  }
  for (const [idx, perms] of Object.entries(cfg.positions ?? {})) {
    const i = Number(idx)
    if (i < next.length && typeof next[i] === 'string') next[i] = check(next[i], perms!, `الوسيط ${i + 1}`)
  }
  return { args: next, consumedPerms }
}
