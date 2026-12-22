/**
 * مراجعة أمنية شاملة (2026-10-11) — مضيف الشبكة المحلية:
 *  ① رمز الاقتران يُغلق بعد محاولات خاطئة متتالية (لا تخمين بالقوة الغاشمة).
 *  ② المقارنة بزمن ثابت، والرمز غير النصي مرفوض.
 *  ③ الدوال الإدارية (المستخدمون/الصلاحيات/PIN/الفروع) لا تُنفَّذ عبر الشبكة.
 *  ④ الدوال العادية (البيع...) تبقى متاحة لجهاز مقترن ومسجّل دخوله.
 */
import { describe, it, expect, vi } from 'vitest'
import { LanHostCore, LAN_FORBIDDEN_FNS, PAIR_MAX_FAILURES, PAIR_LOCK_MS, pairingCodesMatch } from '../src/data/lan/hostCore.ts'

const CODE = '482913'

function fakeStore() {
  const state: Record<string, unknown> = {
    currentUserId: null,
    login: vi.fn(async () => ({ usedTempPin: false, mustChangePin: false })),
    addAppUser: vi.fn(() => 99),
    postSale: vi.fn(() => 'sale-ok'),
  }
  return {
    state,
    getState: () => state,
    setState: (partial: Record<string, unknown>) => { Object.assign(state, partial) },
    subscribe: () => () => undefined,
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 15))

function harness(now: { t: number }) {
  const store = fakeStore()
  const host = new LanHostCore(store as never, CODE, 'المضيف', {}, () => 'token-1', { now: () => now.t })
  const sent: { op: string; [k: string]: unknown }[] = []
  const id = host.attach({ send: (m) => sent.push(m as never), deviceName: 'جهاز-1' })
  const last = () => sent[sent.length - 1]
  return { store, host, id, sent, last }
}

describe('① قفل الاقتران بعد المحاولات الخاطئة', () => {
  it('بعد 5 محاولات خاطئة يُرفض حتى الرمز الصحيح، ثم يُفتح بعد انقضاء المدة', () => {
    const now = { t: 1_000_000 }
    const { host, id, last } = harness(now)
    for (let i = 0; i < PAIR_MAX_FAILURES; i++) host.handle(id, { op: 'pair', code: '000000', deviceName: 'جهاز-1' } as never)
    expect(last().op).toBe('error')

    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز-1' } as never)
    expect(last().message).toMatch(/مغلق مؤقتاً/)

    now.t += PAIR_LOCK_MS + 1
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز-1' } as never)
    expect(last().op).toBe('paired')
  })

  it('محاولة صحيحة قبل بلوغ الحد تُصفّر العداد', () => {
    const now = { t: 5 }
    const { host, id, last } = harness(now)
    for (let i = 0; i < PAIR_MAX_FAILURES - 1; i++) host.handle(id, { op: 'pair', code: '111111', deviceName: 'x' } as never)
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'x' } as never)
    expect(last().op).toBe('paired')
    // بعد الاقتران الناجح تبدأ العدادات من جديد: أربع محاولات خاطئة لا تقفل
    for (let i = 0; i < PAIR_MAX_FAILURES - 1; i++) host.handle(id, { op: 'pair', code: '111111', deviceName: 'x' } as never)
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'x' } as never)
    expect(last().op).toBe('paired')
  })

  it('الحد الافتراضي للقفل معقول: 5 محاولات و10 دقائق', () => {
    expect(PAIR_MAX_FAILURES).toBe(5)
    expect(PAIR_LOCK_MS).toBe(600_000)
  })
})

describe('② مقارنة الرمز', () => {
  it('تقبل الرمز المطابق وترفض غير المطابق والطول المختلف وغير النصي', () => {
    expect(pairingCodesMatch(CODE, CODE)).toBe(true)
    expect(pairingCodesMatch('482912', CODE)).toBe(false)
    expect(pairingCodesMatch('4829', CODE)).toBe(false)
    expect(pairingCodesMatch(482913, CODE)).toBe(false)
    expect(pairingCodesMatch(undefined, CODE)).toBe(false)
    expect(pairingCodesMatch('', CODE)).toBe(false)
  })
})

describe('③ الدوال الإدارية ممنوعة عبر الشبكة', () => {
  it('كل الدوال الإدارية المعروفة مدرجة في قائمة المنع', () => {
    for (const fn of ['addAppUser', 'updateAppUser', 'removeAppUser', 'setOwnerPin', 'setRolePermissions', 'setUserPermExceptions', 'setCurrentUser', 'resolvePinReset', 'addBranch', 'migrate']) {
      expect(LAN_FORBIDDEN_FNS.has(fn)).toBe(true)
    }
  })

  it('اعتماد المدير بالـPIN متاح عن بُعد عمداً (قرار المالك)', () => {
    expect(LAN_FORBIDDEN_FNS.has('approveByPin')).toBe(false)
  })

  it('جهاز مقترن ومسجّل دخوله لا ينفّذ addAppUser، والمتجر لا يُستدعى', async () => {
    const now = { t: 10 }
    const { host, id, store, last } = harness(now)
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز-1' } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز-1' } as never)
    host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
    await tick()
    host.handle(id, { op: 'call', id: 2, fn: 'addAppUser', args: [{ nameAr: 'مدير خفي', role: 'owner' }] } as never)
    await tick()
    expect(last().op).toBe('result')
    expect(last().ok).toBe(false)
    expect(last().error).toMatch(/جهاز المالك مباشرة/)
    expect(store.state.addAppUser).not.toHaveBeenCalled()
  })

  it('الدوال العادية (البيع) تبقى متاحة بعد تسجيل الدخول', async () => {
    const now = { t: 20 }
    const { host, id, store, last } = harness(now)
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز-1' } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز-1' } as never)
    host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
    await tick()
    host.handle(id, { op: 'call', id: 2, fn: 'postSale', args: [{ total: 10 }] } as never)
    await tick()
    expect(last().ok).toBe(true)
    expect(store.state.postSale).toHaveBeenCalledTimes(1)
  })
})

describe('⑤ رسالة غير كائن لا تُسقط المضيف (مراجعة 2026-12-15 — W-9)', () => {
  it('null / رقم / مصفوفة ⇒ رسالة خطأ للمعدّن ولا يرمي الاستثناء', () => {
    const { host, id, last } = harness({ t: 1 })
    for (const bad of [null, 5, 'text', []]) {
      expect(() => host.handle(id, bad as never)).not.toThrow()
      expect(last().op).toBe('error')
      expect(last().message).toMatch(/غير صالحة/)
    }
  })
})

describe('صلاحية جلسة LAN عند خروج أو قطع اتصال أثناء الانتظار', () => {
  it('يرفض عملية اصطفّت بعد الخروج ولا ينفذها بهوية المضيف', async () => {
    const { host, id, store, sent } = harness({ t: 30 })
    store.state.logout = vi.fn(async () => undefined)
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
    await tick()
    host.handle(id, { op: 'call', id: 2, fn: 'logout', args: [] } as never)
    host.handle(id, { op: 'call', id: 3, fn: 'postSale', args: [] } as never)
    await tick()
    expect(store.state.postSale).not.toHaveBeenCalled()
    expect(sent.find(message => message.op === 'result' && message.id === 3)).toMatchObject({ ok: false, error: expect.stringContaining('سجّل الدخول') })
  })

  it('لا ينفذ نداءً عالقاً بعد فصل الجهاز', async () => {
    const { host, id, store } = harness({ t: 30 })
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
    await tick()
    host.handle(id, { op: 'call', id: 2, fn: 'postSale', args: [] } as never)
    host.detach(id)
    await tick()
    expect(store.state.postSale).not.toHaveBeenCalled()
  })

  it('نتيجة دخول متأخرة لا تعتمد جلسة أُعيد تسليمها أثناء التحقق', async () => {
    const { host, id, store, sent } = harness({ t: 30 })
    let finish!: (value: { usedTempPin: boolean; mustChangePin: boolean }) => void
    store.state.login = vi.fn(() => new Promise(resolve => { finish = resolve }))
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
    await tick()
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز' } as never)
    finish({ usedTempPin: false, mustChangePin: false })
    await tick()
    expect(host.listSessions()[0].loggedIn).toBe(false)
    expect(sent.find(message => message.op === 'result' && message.id === 1)).toMatchObject({ ok: false, error: expect.stringContaining('قد تكون اكتملت') })
    host.handle(id, { op: 'call', id: 2, fn: 'postSale', args: [] } as never)
    expect(store.state.postSale).not.toHaveBeenCalled()
    expect(sent.find(message => message.op === 'result' && message.id === 2)).toMatchObject({ ok: false })
  })

  it('إعادة التسليم تبطل الدخول السابق والنداءات التي لم تبدأ', async () => {
    const { host, id, store, sent } = harness({ t: 30 })
    host.handle(id, { op: 'pair', code: CODE, deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'call', id: 1, fn: 'login', args: [1, '1234'] } as never)
    await tick()
    host.handle(id, { op: 'call', id: 2, fn: 'postSale', args: [] } as never)
    host.handle(id, { op: 'hello', token: 'token-1', deviceName: 'جهاز' } as never)
    host.handle(id, { op: 'call', id: 3, fn: 'postSale', args: [] } as never)
    await tick()
    expect(store.state.postSale).not.toHaveBeenCalled()
    expect(sent.find(message => message.op === 'result' && message.id === 2)).toMatchObject({ ok: false, error: expect.stringContaining('لم تُنفّذ') })
    expect(sent.find(message => message.op === 'result' && message.id === 3)).toMatchObject({ ok: false })
    expect(host.listSessions()[0].loggedIn).toBe(false)
  })
})

it('يبث أثراً اكتمل بعد قطع صاحبه إلى الأجهزة الأخرى دون ادعاء إلغاء العملية', async () => {
  let state: Record<string, unknown> = { currentUserId: null, sales: [], login: async () => ({}) }
  const listeners = new Set<(next: Record<string, unknown>, prev: Record<string, unknown>) => void>()
  const store = {
    getState: () => state,
    setState: (patch: Record<string, unknown>) => { const prev = state; state = { ...state, ...patch }; for (const listener of listeners) listener(state, prev) },
    subscribe: (listener: (next: Record<string, unknown>, prev: Record<string, unknown>) => void) => { listeners.add(listener); return () => listeners.delete(listener) },
  }
  let finish!: () => void
  state.postSale = async () => { await new Promise<void>(resolve => { finish = resolve }); store.setState({ sales: [{ id: 1 }] }) }
  const host = new LanHostCore(store, CODE, 'المضيف', {}, () => 'token')
  const received: { op: string; [key: string]: unknown }[] = []
  const a = host.attach({ send: () => undefined, deviceName: 'a' })
  const b = host.attach({ send: msg => received.push(msg as never), deviceName: 'b' })
  host.handle(a, { op: 'pair', code: CODE, deviceName: 'a' })
  host.handle(a, { op: 'hello', token: 'token', deviceName: 'a' })
  host.handle(b, { op: 'hello', token: 'token', deviceName: 'b' })
  host.handle(a, { op: 'call', id: 1, fn: 'login', args: [1, 'pin'] })
  await tick()
  host.handle(a, { op: 'call', id: 2, fn: 'postSale', args: [] })
  await tick()
  host.detach(a)
  finish()
  await tick()
  expect(received.find(msg => msg.op === 'patch')).toMatchObject({ patch: { sales: [{ id: 1 }] } })
})
