import { describe, expect, it } from 'vitest'
import { randomBytes, createCipheriv } from 'node:crypto'
import { MaintenanceActivity, maintenanceQuitDecision } from '../desktop/maintenanceActivity.ts'
import { assertLanClientStopped } from '../desktop/maintenanceLanClient.ts'

describe('حماية الصيانة من العمليات والشبكة', () => {
  it('يحسب العمليات الجارية والمنتظرة ويرفض قبول عمليات جديدة أثناء الصيانة', () => {
    const activity = new MaintenanceActivity()
    expect(activity.isBusy()).toBe(false)
    const running = activity.enter(true)!, waiting = activity.enter(true)!
    expect(activity.isBusy()).toBe(true)
    running(); running()
    expect(activity.isBusy()).toBe(true)
    expect(activity.enter(false)).toBeNull()
    waiting(); waiting()
    expect(activity.isBusy()).toBe(false)
  })
  it('يمنع إغلاق الاتصال أثناء الصيانة ويعيد التشغيل بعد استعادة مختومة', () => {
    expect(maintenanceQuitDecision('idle', false)).toBe('normal')
    expect(maintenanceQuitDecision('draining', false)).toBe('wait')
    expect(maintenanceQuitDecision('writing', false)).toBe('wait')
    expect(maintenanceQuitDecision('writing', true)).toBe('restart')
  })
  it('يتحقق من إعداد الشبكة بما فيه اللقطات المشفرة القديمة', () => {
    const key = randomBytes(32), iv = randomBytes(12)
    const wrap = (enabled: unknown) => JSON.stringify({ state: { lanClient: { enabled } } })
    const encrypted = (raw: string) => {
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      return `enc:v1:${iv.toString('base64url')}:${Buffer.concat([cipher.update(raw), cipher.final(), cipher.getAuthTag()]).toString('base64url')}`
    }
    expect(() => assertLanClientStopped(wrap(false), key)).not.toThrow()
    expect(() => assertLanClientStopped('{}', key)).not.toThrow()
    expect(() => assertLanClientStopped(encrypted(wrap(true)), key)).toThrow(/عميل الشبكة/)
    expect(() => assertLanClientStopped(encrypted(wrap(false)), randomBytes(32))).toThrow()
    expect(() => assertLanClientStopped(wrap('false'), key)).toThrow(/غير صالح/)
    expect(() => assertLanClientStopped(null, key)).toThrow(/غير متاحة/)
  })
})
