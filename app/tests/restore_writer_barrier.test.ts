import { describe, expect, it, vi } from 'vitest'
import { acquireRestoreWriterBarrier, enterRestoreSensitiveWriter, restoreWriterBarrierActive, trackRestoreSensitiveHydration } from '../src/data/restoreWriterBarrier.ts'
import { LanHostCore } from '../src/data/lan/hostCore.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('حاجز كتّاب هذا المُصيّر قبل استعادة JSON', () => {
 it('يمنع القادمين فوراً وينتظر كل كاتب مقبول، والتحرير المتكرر آمن', async () => {
  const first = enterRestoreSensitiveWriter()!, second = enterRestoreSensitiveWriter()!
  let acquired = false
  const pending = acquireRestoreWriterBarrier().then(release => { acquired = true; return release })
  expect(restoreWriterBarrierActive()).toBe(true)
  expect(enterRestoreSensitiveWriter()).toBeNull()
  await expect(acquireRestoreWriterBarrier()).rejects.toThrow(/استعادة أخرى/)
  first(); first(); await tick(); expect(acquired).toBe(false)
  second(); const release = await pending; expect(acquired).toBe(true)
  expect(enterRestoreSensitiveWriter()).toBeNull()
  release(); release(); expect(restoreWriterBarrierActive()).toBe(false)
  const next = enterRestoreSensitiveWriter(); expect(next).not.toBeNull(); next!()
 })
 it('ينتظر إعادة الترطيب المقبولة ويمنع إعادة ترطيب جديدة حتى تحرير الاستعادة', async () => {
  let finish!: () => void
  const hydration = trackRestoreSensitiveHydration(() => new Promise<void>(resolve => { finish = resolve }))
  let acquired = false
  const waiting = acquireRestoreWriterBarrier().then(release => { acquired = true; return release })
  expect(() => trackRestoreSensitiveHydration(() => {})).toThrow(/استعادة البيانات جارية/)
  await tick(); expect(acquired).toBe(false)
  finish(); await hydration
  const release = await waiting
  expect(acquired).toBe(true); release()
  expect(() => trackRestoreSensitiveHydration(() => {})).not.toThrow()
 })
 it('يرفع خطأ الترطيب ويحرر عداد الكاتب في النجاح والفشل المتزامن وغير المتزامن', async () => {
  expect(() => trackRestoreSensitiveHydration(() => { throw new Error('sync failure') })).toThrow('sync failure')
  await expect(trackRestoreSensitiveHydration(() => Promise.reject(new Error('async failure')))).rejects.toThrow('async failure')
  const release = await acquireRestoreWriterBarrier(100); release()
 })
 it('عند تعذر تصريف كاتب في المهلة تفشل الاستعادة ويُفتح الحاجز دون ادعاء إلغاء الكاتب', async () => {
  const writer = enterRestoreSensitiveWriter()!
  await expect(acquireRestoreWriterBarrier(10)).rejects.toThrow(/لم تنتهِ العمليات/)
  expect(restoreWriterBarrierActive()).toBe(false)
  const another = enterRestoreSensitiveWriter(); expect(another).not.toBeNull()
  another!(); writer()
 })
 it('ينتظر عمليتي LAN مقبولتين، ويرفض الجديدة حتى تحرير الاستعادة', async () => {
  let finish!: () => void
  const delayed = new Promise<void>(resolve => { finish = resolve })
  const action = vi.fn(async () => { if (action.mock.calls.length === 1) await delayed; return 'ok' })
  const state: Record<string, unknown> = { currentUserId: null, login: () => true, postSale: action }
  const store = { getState: () => state, setState: (partial: object) => Object.assign(state, partial), subscribe: () => () => undefined }
  const messages: { op: string; id?: number; ok?: boolean; error?: string }[] = []
  const host = new LanHostCore(store as never, '123456', 'host', {}, () => 'token')
  const id = host.attach({ deviceName: 'client', send: message => messages.push(message as never) })
  host.handle(id, { op: 'pair', code: '123456', deviceName: 'client' } as never)
  host.handle(id, { op: 'hello', token: 'token', deviceName: 'client' } as never)
  host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
  await tick()
  host.handle(id, { op: 'call', id: 2, fn: 'postSale', args: [] } as never)
  host.handle(id, { op: 'call', id: 3, fn: 'postSale', args: [] } as never)
  await tick(); expect(action).toHaveBeenCalledTimes(1)
  let acquired = false
  const waiting = acquireRestoreWriterBarrier().then(release => { acquired = true; return release })
  host.handle(id, { op: 'call', id: 4, fn: 'postSale', args: [] } as never)
  expect(messages.find(m => m.id === 4)).toMatchObject({ ok: false, error: expect.stringContaining('لم تُنفّذ') })
  expect(acquired).toBe(false)
  finish(); const release = await waiting
  try {
   expect(action).toHaveBeenCalledTimes(2)
   expect(messages.filter(m => m.id === 2 || m.id === 3).map(m => m.ok)).toEqual([true, true])
   expect(enterRestoreSensitiveWriter()).toBeNull()
  } finally { release() }
  host.handle(id, { op: 'call', id: 5, fn: 'postSale', args: [] } as never)
  await tick(); expect(messages.find(m => m.id === 5)?.ok).toBe(true)
 })
})
