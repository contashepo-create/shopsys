import { describe, expect, it, vi } from 'vitest'
import { moveDatabaseWithRecovery } from '../desktop/databaseMove.ts'

describe('تغيير مكان القاعدة', () => {
  it('يفرّغ الواجهة قبل النسخ ولا يستأنفها عند نجاح الانتقال', async () => {
    const calls: string[] = []
    await moveDatabaseWithRecovery({
      flush: async () => { calls.push('flush') }, close: () => { calls.push('close') },
      copy: () => { calls.push('copy') }, point: () => { calls.push('point') },
      reopenOriginal: async () => { calls.push('reopen') }, resume: () => { calls.push('resume') },
    })
    expect(calls).toEqual(['flush', 'close', 'copy', 'point'])
  })
  it.each(['flush', 'copy', 'point'] as const)('فشل %s لا يترك القاعدة الأصلية مغلقة أو الواجهة معلّقة', async (failed) => {
    const calls: string[] = []
    const step = (name: string) => { calls.push(name); if (name === failed) throw new Error(name) }
    await expect(moveDatabaseWithRecovery({
      flush: async () => step('flush'), close: () => step('close'), copy: () => step('copy'), point: () => step('point'),
      reopenOriginal: async () => step('reopen'), resume: () => step('resume'),
    })).rejects.toThrow(failed)
    expect(calls).toContain('resume')
    if (failed === 'flush') expect(calls).not.toContain('close')
    else expect(calls).toContain('reopen')
    if (failed === 'copy') expect(calls).not.toContain('point')
  })
  it('يعرض فشل إعادة الفتح ولا يخفي خطأ النقل', async () => {
    const resume = vi.fn()
    await expect(moveDatabaseWithRecovery({
      flush: async () => {}, close: () => {}, copy: () => { throw new Error('disk full') }, point: () => {},
      reopenOriginal: async () => { throw new Error('access denied') }, resume,
    })).rejects.toThrow(/access denied.*disk full/)
    expect(resume).not.toHaveBeenCalled()
  })
})

it('ينتظر انتهاء النسخة غير المتزامنة قبل تغيير مؤشر القاعدة', async () => {
  const calls: string[] = []
  await moveDatabaseWithRecovery({ flush: async () => {}, close: () => {}, copy: async () => { await Promise.resolve(); calls.push('copied') }, point: () => { calls.push('point') }, reopenOriginal: async () => {}, resume: () => {} })
  expect(calls).toEqual(['copied', 'point'])
})
