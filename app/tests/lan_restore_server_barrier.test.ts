import { expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({ handles: new Map<string, (...args: any[]) => any>(), created: 0 }))
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, handler: (...args: any[]) => any) => fake.handles.set(name, handler) } }))
vi.mock('ws', () => ({ WebSocketServer: class {
  constructor() { fake.created++ }
  on() { return this }
  address() { return { port: 9222 } }
  close() {}
} }))

it('لا يفتح خادم الشبكة أثناء حجز الاستعادة ويعمل مجدداً بعد تحريره', async () => {
  const { initLanHostIpc, lanHostIsRunning } = await import('../desktop/hostServerMain.ts')
  let ready = false
  initLanHostIpc(() => ({ webContents: { send: () => {} } }) as never, () => ready)
  const start = fake.handles.get('lan-host:start')!, stop = fake.handles.get('lan-host:stop')!
  expect(() => start({}, { port: 9222 })).toThrow(/استعادة/)
  expect(fake.created).toBe(0); expect(lanHostIsRunning()).toBe(false)
  ready = true
  expect(start({}, { port: 9222 }).running).toBe(true); expect(lanHostIsRunning()).toBe(true)
  ready = false
  expect(() => start({}, { port: 9222 })).toThrow(/استعادة/)
  expect(lanHostIsRunning()).toBe(true)
  stop(); expect(lanHostIsRunning()).toBe(false)
})
