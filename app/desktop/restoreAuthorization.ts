/** تخويل تجريبي للاستعادة يراجع هوية صاحب رقم الاعتماد وصلاحياته المحفوظة في Main. */
import { authorizeDesktopIdentity, hasConfiguredDesktopAuth, persistedAuthState } from './sessionAuthorization.ts'
import { effectivePermissionsFor, rolesWithOverrides, type CustomRoleDef } from '../src/core/permissions.ts'

type RecordValue = Record<string, unknown>
const record = (value: unknown): RecordValue | null => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : null
function rows(value: unknown): RecordValue[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some(item => !record(item))) throw new Error('بيانات صلاحية الاستعادة غير صالحة')
  return value as RecordValue[]
}
function permissions(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('قائمة الصلاحيات غير صالحة')
  return value as string[]
}
function overrides(value: unknown): Record<string, string[]> {
  if (value === undefined) return {}
  const input = record(value)
  if (!input) throw new Error('تعديلات الصلاحيات غير صالحة')
  return Object.fromEntries(Object.entries(input).map(([id, items]) => [id, permissions(items)]))
}

/**
 * يجب ربط الاستدعاء بجلسة Electron موثوقة وقيد محاولات مستقل، ثم إعادته
 * بعد كل انتظار وقبل الكتابة. هوية الاعتماد تختارها الواجهة لكنها لا تُقبل
 * إلا بتحقق الرقم السري من اللقطة المحلية؛ لا يعتمد على currentUserId الوارد.
 */
export function authorizeRestorePermission(input: { dataPayload: string | null; appPayload: string | null; userId: unknown; pin: unknown; now?: number }): boolean {
  try {
    const data = persistedAuthState(input.dataPayload)
    const app = persistedAuthState(input.appPayload)
    if (!data || !hasConfiguredDesktopAuth(data) || !authorizeDesktopIdentity(data, input.userId, input.pin, input.now)) return false
    // لا نستنتج هوية المالك من قيمة مفقودة: تُقبل null الصريحة فقط.
    if (input.userId === null) return true
    if (!Number.isSafeInteger(input.userId) || (input.userId as number) <= 0) return false
    const dataState = data as RecordValue, users = rows(dataState.appUsers)
    const matches = users.filter(user => user.id === input.userId)
    if (matches.length !== 1 || matches[0].active !== true || typeof matches[0].roleId !== 'string') return false
    const user = matches[0]
    const extraPerms = permissions(user.extraPerms), deniedPerms = permissions(user.deniedPerms)
    if (user.roleId === 'owner') return true
    if (!app) return false
    const branches = rows(dataState.branches), employees = rows(dataState.employees)
    const linked = user.employeeId == null ? null : employees.filter(employee => employee.id === user.employeeId)
    if (linked && linked.length !== 1) return false
    const assigned = user.branchId ?? linked?.[0]?.branchId ?? null
    const active = branches.filter(branch => branch.active === true && (assigned === null ? branch.isMain === true : branch.id === assigned))
    // بيانات قديمة بلا فروع تستخدم الصلاحيات العامة؛ لا نخمن فرعاً مفقوداً.
    if (active.length !== 1 && (branches.length !== 0 || assigned !== null)) return false
    const branch = active[0]
    const global = overrides(dataState.roleOverrides), allBranch = record(dataState.branchRoleOverrides)
    if (dataState.branchRoleOverrides !== undefined && !allBranch) return false
    const branchSpecific = branch ? overrides(allBranch?.[String(branch.id)]) : {}
    const custom = rows(dataState.customRoles).map(role => {
      if (typeof role.id !== 'string' || typeof role.nameAr !== 'string') throw new Error('دور مخصص غير صالح')
      return { id: role.id, nameAr: role.nameAr } as CustomRoleDef
    })
    const setup = record((app as RecordValue | null)?.companySetup) ?? record((app as RecordValue | null)?.setup)
    const activity = typeof branch?.activityId === 'string' && branch.activityId ? branch.activityId : typeof setup?.activityId === 'string' ? setup.activityId : null
    const roles = rolesWithOverrides({ ...global, ...branchSpecific }, custom, activity)
    return effectivePermissionsFor({ roleId: user.roleId as string, extraPerms, deniedPerms }, roles).has('set.backup')
  } catch { return false }
}
