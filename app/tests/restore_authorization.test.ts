import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { authorizeRestorePermission } from '../desktop/restoreAuthorization.ts'

const hash = (pin: string) => createHash('sha256').update(`tahakam:${pin}`).digest('hex')
const payload = (state: object) => JSON.stringify({ state })
const ownerPin = '123456', userPin = '654321'
const user = { id: 4, active: true, roleId: 'accountant', pinHash: hash(userPin) }
const data = (patch: Record<string, unknown> = {}) => payload({ ownerPinHash: hash(ownerPin), appUsers: [user], branches: [{ id: 1, active: true, isMain: true }], roleOverrides: {}, branchRoleOverrides: {}, customRoles: [], ...patch })
const run = (body: { dataPayload?: string | null; appPayload?: string | null; userId?: unknown; pin?: unknown; now?: number }) => authorizeRestorePermission({ dataPayload: data(), appPayload: payload({ setup: {} }), userId: 4, pin: userPin, ...body })

describe('تخويل الاستعادة من البيانات المحلية ورقم الاعتماد', () => {
  it('يقبل المالك برقم صحيح فقط، لا هوية ناقصة أو مخزناً تالفاً أو غير معدّ', () => {
    expect(run({ userId: null, pin: ownerPin })).toBe(true)
    expect(run({ userId: null, pin: '000000' })).toBe(false)
    expect(run({ userId: undefined, pin: ownerPin })).toBe(false)
    expect(run({ userId: null, pin: ownerPin, dataPayload: '{bad' })).toBe(false)
    expect(run({ userId: null, pin: ownerPin, dataPayload: payload({}) })).toBe(false)
  })
  it('يرفض من لا يملك الصلاحية أو الرقم الخاطئ ويقبل المنح الشخصية', () => {
    expect(run({})).toBe(false)
    const granted = { ...user, extraPerms: ['set.backup'] }
    expect(run({ dataPayload: data({ appUsers: [granted] }) })).toBe(true)
    expect(run({ dataPayload: data({ appUsers: [granted] }), pin: '000000' })).toBe(false)
    expect(run({ dataPayload: data({ appUsers: [{ ...granted, deniedPerms: ['set.backup'] }] }) })).toBe(false)
  })
  it('يتحقق من دور الفرع الفعلي والمستخدم النشط ولا يثق بالهوية المحفوظة', () => {
    const granted = { accountant: ['set.backup'] }
    const state = data({ currentUserId: null, branchRoleOverrides: { 1: granted } })
    expect(run({ dataPayload: state })).toBe(true)
    expect(run({ dataPayload: data({ appUsers: [{ ...user, active: false }], branchRoleOverrides: { 1: granted } }) })).toBe(false)
    expect(run({ dataPayload: data({ appUsers: [{ ...user, branchId: 99 }], branchRoleOverrides: { 1: granted } }) })).toBe(false)
    expect(run({ dataPayload: data({ appUsers: [user, user], branchRoleOverrides: { 1: granted } }) })).toBe(false)
  })
  it('يعتمد تاريخ انتهاء رقم المالك المؤقت ويرفض صلاحيات معطوبة', () => {
    const temp = { pinHash: hash('777777'), expiresAt: '2026-01-02T00:00:00Z' }
    const state = data({ ownerTempPin: temp })
    expect(run({ userId: null, pin: '777777', dataPayload: state, now: Date.parse('2026-01-01') })).toBe(true)
    expect(run({ userId: null, pin: '777777', dataPayload: state, now: Date.parse('2026-01-03') })).toBe(false)
    expect(run({ dataPayload: data({ roleOverrides: { accountant: 'set.backup' } }) })).toBe(false)
    expect(run({ dataPayload: data({ roleOverrides: { accountant: ['set.backup'] } }), appPayload: '{bad' })).toBe(false)
  })
})
