/**
 * نواة مضيف المحل — مرحلة §102 (وثيقة §4).
 *
 * تدير جلسات الأجهزة وتنفذ نداءات RPC على متجر المضيف **بالتسلسل** (كاتب
 * واحد — لا تعارضات أصلاً)، مع سياق مستخدم الجهاز أثناء التنفيذ (سجل
 * التدقيق وسياسة الوردية والخزائن باسم صاحب النداء)، وتجمع الرقع أثناء
 * العملية فتبث رقعة واحدة حتمية بعد انتهائها (لا وميض ولا رقع عابرة).
 *
 * نقية تماماً: تُوصل بأي قناة (WebSocket في التطبيق، قناة ذاكرة في البوابات)
 * وتُغرس فوق أي متجر يشبه عقد LanStoreLike — لا تعتمد على Electron إطلاقاً.
 */
import { enterRestoreSensitiveWriter, restoreWriterBarrierActive } from '../restoreWriterBarrier.ts'
import {
  LAN_SESSION_FNS,
  LAN_SESSION_KEYS,
  lanPatchBetween,
  lanSnapshotOf,
  type LanHostMsg,
  type LanMsg,
  type LanStoreLike,
} from './protocol.ts'

export interface LanSessionHandle {
  /** إرسال رسالة إلى هذا الجهاز. */
  send: (msg: LanHostMsg) => void
  /** اسم الجهاز (للعرض في شاشة المضيف). */
  deviceName: string
}

interface Session extends LanSessionHandle {
  token: string | null
  userId: number | null
  ready: boolean
  /** هل سجّل هذا الجهاز دخوله؟ لا تنفذ أي عملية قبل ذلك — كل عملية باسم صاحبها. */
  loggedIn: boolean
  /** يبطل النداءات القديمة عند إعادة تسليم الاتصال. */
  generation: number
}

/** عدد محاولات الاقتران الخاطئة قبل إغلاق الاقتران مؤقتاً (مراجعة 2026-10-11) */
export const PAIR_MAX_FAILURES = 5
/** مدة إغلاق الاقتران بعد تجاوز المحاولات (10 دقائق) */
export const PAIR_LOCK_MS = 10 * 60_000

/** UUID عشوائي آمن باستخدام Web Crypto حتى يعمل المضيف في المتصفح دون اعتماد على node:crypto. */
function secureRandomUUID(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * عمليات إدارية لا تُنفَّذ عبر الشبكة أبداً: إدارة المستخدمين والأدوار والصلاحيات
 * ورموز PIN والفروع والترحيل. لو وُجد جهاز مقترن ومسجّل دخوله بحساب عادي لا يصل
 * إليها، وتبقى على جهاز المالك مباشرة. (قبل المراجعة كانت كل دوال المتجر متاحة.)
 */
export const LAN_FORBIDDEN_FNS: ReadonlySet<string> = new Set([
  'addAppUser', 'updateAppUser', 'removeAppUser',
  'setOwnerPin', 'setOwnerTempPin',
  'addCustomRole', 'removeCustomRole', 'renameCustomRole',
  'setRolePermissions', 'setUserPermExceptions',
  /* approveByPin متاح عن بُعد عمداً: اعتماد المدير من جهاز الكاشير بـPIN المدير (قرار المالك 2026-10-11) */
  'setCurrentUser', 'resolvePinReset',
  'addBranch', 'updateBranch', 'removeBranch',
  'migrate',
])

/** مقارنة رمز الاقتران بزمن ثابت (لا تسرّب من توقيت المقارنة) */
export function pairingCodesMatch(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false
  const encoder = new TextEncoder()
  const a = encoder.encode(given)
  const b = encoder.encode(expected)
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i]
  return mismatch === 0
}

export interface LanHostEvents {
  /** استُخدمت محاولة اقتران خاطئة — للعرض والتسجيل عند المضيف. */
  onBadPairing?: (deviceName: string) => void
  /** تغيّرت هوية مستخدم اتصال (دخول/خروج). */
  onSessionUser?: (deviceName: string, userId: number | null) => void
  /** جهاز قطع اتصاله. */
  onDisconnect?: (deviceName: string) => void
}

export class LanHostCore {
  private sessions = new Map<number, Session>()
  private pairedTokens = new Set<string>()
  private nextSessionId = 1
  private rev = 0
  private chain: Promise<void> = Promise.resolve()
  /** كتم البث المحلي أثناء تنفيذ عملية RPC — رقعة العملية المجمعة تغطي كل
      ما تغيّر (وثيقة §4.4: رقعة واحدة حتمية لكل عملية، لا رقعة لكل set). */
  private localBroadcastMuted = false
  private readonly store: LanStoreLike
  private readonly pairingCode: string
  private readonly hostName: string
  private readonly events: LanHostEvents
  private readonly generateToken: () => string
  private readonly now: () => number
  /** محاولات اقتران خاطئة متتالية منذ آخر اقتران ناجح أو آخر قفل */
  private failedPairings = 0
  /** الاقتران مغلق حتى هذا الوقت (ms) بعد تجاوز المحاولات */
  private pairingLockedUntil = 0

  constructor(
    store: LanStoreLike,
    pairingCode: string,
    hostName: string,
    events: LanHostEvents = {},
    generateToken: () => string = secureRandomUUID,
    options: { now?: () => number } = {},
  ) {
    this.store = store
    this.pairingCode = pairingCode
    this.hostName = hostName
    this.events = events
    this.generateToken = generateToken
    this.now = options.now ?? (() => Date.now())
  }

  /** رقم المراجعة الحالي (تشخيص). */
  get currentRev(): number {
    return this.rev
  }

  /** الأجهزة المتصلة الآن (لشاشة المضيف). */
  connectedDevices(): { deviceName: string; userId: number | null; ready: boolean }[] {
    return [...this.sessions.values()].map((s) => ({ deviceName: s.deviceName, userId: s.userId, ready: s.ready }))
  }

  /** تسجيل اتصال جهاز جديد — يُرد بمعرفه لتمرير رسائله اللاحقة وقطعه. */
  attach(handle: LanSessionHandle): number {
    const id = this.nextSessionId++
    this.sessions.set(id, { ...handle, token: null, userId: null, ready: false, loggedIn: false, generation: 0 })
    return id
  }

  /** قطع اتصال جهاز. */
  detach(id: number): void {
    const session = this.sessions.get(id)
    if (!session) return
    this.sessions.delete(id)
    this.events.onDisconnect?.(session.deviceName)
  }

  /** معالجة رسالة واردة من جهاز. */
  handle(id: number, msg: LanMsg): void {
    const session = this.sessions.get(id)
    if (!session) return
    // مراجعة 2026-12-15 (W-9): رسالة ليست كائنًا (null/رقم/نص JSON) كانت ترمي TypeError
    // داخل مستمع IPC في المضيف — تُرفض برسالة ولا تصل المحوّل
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      session.send({ op: 'error', message: 'رسالة غير صالحة من جهاز العميل' })
      return
    }
    if (restoreWriterBarrierActive()) {
      if (msg.op === 'call') session.send({ op: 'result', id: msg.id, ok: false, error: 'الاستعادة جارية على المضيف — لم تُنفّذ العملية' })
      else session.send({ op: 'error', message: 'الاستعادة جارية على المضيف — أعد الاتصال بعد انتهائها' })
      return
    }
    switch (msg.op) {
      case 'pair':
        this.handlePair(session, msg.code, msg.deviceName)
        return
      case 'hello':
        this.handleHello(session, msg.token, msg.deviceName)
        return
      case 'call':
        this.handleCall(session, id, msg.id, msg.fn, msg.args)
        return
      default:
        session.send({ op: 'error', message: 'رسالة غير متوقعة من جهاز العميل' })
    }
  }

  private handlePair(session: Session, code: string, deviceName: string): void {
    const now = this.now()
    if (now < this.pairingLockedUntil) {
      session.send({ op: 'error', message: 'الاقتران مغلق مؤقتاً بعد محاولات خاطئة — انتظر بضع دقائق ثم أعد المحاولة' })
      return
    }
    if (!pairingCodesMatch(code, this.pairingCode)) {
      this.failedPairings++
      if (this.failedPairings >= PAIR_MAX_FAILURES) {
        this.pairingLockedUntil = now + PAIR_LOCK_MS
        this.failedPairings = 0
      }
      this.events.onBadPairing?.(deviceName)
      session.send({ op: 'error', message: 'رمز الاقتران غير صحيح — اطلبه من جهاز المضيف' })
      return
    }
    this.failedPairings = 0
    const token = this.generateToken()
    this.pairedTokens.add(token)
    session.token = token
    session.deviceName = deviceName
    session.send({ op: 'paired', token })
  }

  private handleHello(session: Session, token: string, deviceName: string): void {
    if (!this.pairedTokens.has(token)) {
      session.send({ op: 'error', message: 'توكن الجهاز غير معروف — أعد الاقتران برمز المضيف' })
      return
    }
    session.token = token
    session.deviceName = deviceName
    // لا ترث إعادة تسليم الاتصال هوية أو صلاحية الجلسة السابقة.
    session.generation += 1
    session.userId = null
    session.loggedIn = false
    session.ready = true
    session.send({ op: 'welcome', snapshot: lanSnapshotOf(this.store.getState()), rev: this.rev, hostName: this.hostName })
  }

  /**
   * تنفيذ نداء — **متسلسل دائماً**: كل نداء ينتظر سابقه، فلا يتقاطع تنفيذان
   * على المتجر أبداً (كاتب واحد متسلسل — أساس «لا تعارضات» في الوثيقة).
   */
  private handleCall(session: Session, sessionId: number, callId: number, fn: string, args: unknown[]): void {
    if (!session.ready) {
      session.send({ op: 'result', id: callId, ok: false, error: 'لم تُسلّم جلسة الجهاز بعد — اتصل بالمضيف أولاً' })
      return
    }
    if (!session.loggedIn && fn !== 'login') {
      session.send({ op: 'result', id: callId, ok: false, error: 'سجّل الدخول من هذا الجهاز أولاً — كل عملية تُنفّذ وتُسجَّل باسم صاحبها' })
      return
    }
    if (typeof fn !== 'string' || LAN_FORBIDDEN_FNS.has(fn)) {
      session.send({ op: 'result', id: callId, ok: false, error: 'هذه العملية الإدارية تُنفَّذ من جهاز المالك مباشرة ولا تُتاح عبر الشبكة' })
      return
    }
    const leaveWriter = enterRestoreSensitiveWriter()
    if (!leaveWriter) {
      session.send({ op: 'result', id: callId, ok: false, error: 'الاستعادة جارية على المضيف — لم تُنفّذ العملية' })
      return
    }
    const generation = session.generation
    this.chain = this.chain.then(async () => {
      // التحقق وقت الاستلام لا يكفي: قد يقع خروج أو قطع أو تسليم جديد أثناء الانتظار.
      if (this.sessions.get(sessionId) !== session || !session.ready) return
      if (session.generation !== generation) {
        session.send({ op: 'result', id: callId, ok: false, error: 'تغير اتصال الجهاز قبل بدء العملية — لم تُنفّذ' })
        return
      }
      if (!session.loggedIn && fn !== 'login') {
        session.send({ op: 'result', id: callId, ok: false, error: 'سجّل الدخول من هذا الجهاز أولاً — كل عملية تُنفّذ وتُسجَّل باسم صاحبها' })
        return
      }
      let before = this.store.getState()
      if (typeof (before as Record<string, unknown>)[fn] !== 'function') {
        session.send({ op: 'result', id: callId, ok: false, error: `دالة غير معروفة: ${fn}` })
        return
      }
      /* تجميع المفاتيح المتغيرة أثناء العملية — رقعة واحدة بعد الانتهاء */
      const changed = new Set<string>()
      const stopCollecting = this.store.subscribe((_next, prev) => {
        for (const key of Object.keys(_next)) if (_next[key] !== prev[key]) changed.add(key)
      })
      /* سياق مستخدم الجهاز: الحراس المرتبطة بالمستخدم تعمل باسمه —
         نعتمد loggedIn لا القيمة: null ملتبسة بين «لم يسجل» و«المالك» */
      const hostUser = before.currentUserId as number | null
      const wantUser = session.loggedIn ? session.userId : hostUser
      if (wantUser !== hostUser) this.store.setState({ currentUserId: wantUser })
      /* يُلتقط الغلاف المحروس **بعد** ضبط الهوية: حارس الصلاحيات في المتجر يقرأ
         currentUserId من الحالة المُلتقَطة وقت الالتقاط. التقاطها قبل التبديل كان
         يُقيِّم كل نداء عبر الشبكة كمستخدم المضيف (المالك غالباً) فيتجاوز الحارس
         كاملاً — مراجعة الويب/المزامنة 2026-12-15 (W-6). */
      const state = this.store.getState()
      const target = (state as Record<string, unknown>)[fn]
      if (typeof target !== 'function') {
        stopCollecting()
        session.send({ op: 'result', id: callId, ok: false, error: `دالة غير معروفة: ${fn}` })
        return
      }
      let ok = true
      let value: unknown
      let error = ''
      const wasMuted = this.localBroadcastMuted
      this.localBroadcastMuted = true
      try {
        const result = (target as (...a: unknown[]) => unknown | Promise<unknown>)(...args)
        value = result instanceof Promise ? await result : result
      } catch (e) {
        ok = false
        error = e instanceof Error ? e.message : String(e)
      } finally {
        try {
          /* استعادة هوية المضيف دائماً — حتى لو غيّرت العملية المستخدمَ نفسه
             (login ناجح يضبط currentUserId لصاحب الجهاز الطالب) */
          const nowUser = this.store.getState().currentUserId as number | null
          if (nowUser !== hostUser) this.store.setState({ currentUserId: hostUser })
        } finally {
          this.localBroadcastMuted = wasMuted
          stopCollecting()
        }
      }
      // النتيجة المتأخرة لا تعتمد جلسة تبدلت، لكن العملية التي بدأت قد تكون
      // كتبت فعلاً: يجب بث رقعتها لبقية الأجهزة حتى لا تختلف مراياها.
      const sameSession = this.sessions.get(sessionId) === session && session.ready && session.generation === generation
      if (ok && sameSession) {
        const sessionFn = LAN_SESSION_FNS[fn]
        if (sessionFn) {
          const nextUser = sessionFn(args)
          if (nextUser !== undefined && session.userId !== nextUser) {
            session.userId = nextUser
            this.events.onSessionUser?.(session.deviceName, nextUser)
          }
        }
        /* دخول/خروج الجهاز يغيّر صلاحية الجلسة نفسها */
        if (fn === 'login') session.loggedIn = true
        if (fn === 'logout') {
          session.loggedIn = false
          session.userId = null
        }
      }
      if (sameSession) session.send(ok ? { op: 'result', id: callId, ok: true, value: normalized(value) } : { op: 'result', id: callId, ok: false, error })
      else if (this.sessions.get(sessionId) === session && session.ready) session.send({ op: 'result', id: callId, ok: false, error: 'تغير اتصال الجهاز أثناء العملية؛ قد تكون اكتملت على المضيف — راجع نتيجتها قبل إعادة المحاولة' })
      /* رقعة واحدة حتمية بعد اكتمال العملية — للجميع بلا استثناء */
      const after = this.store.getState()
      const patch = lanPatchBetween(before, after, changed)
      before = after
      if (Object.keys(patch).length) {
        this.rev += 1
        this.broadcast({ op: 'patch', rev: this.rev, patch })
      }
    }).finally(leaveWriter)
  }

  /** بث رسالة لكل الجلسات المسلّمة. */
  broadcast(msg: LanHostMsg): void {
    for (const session of this.sessions.values()) {
      if (session.ready) session.send(msg)
    }
  }

  /**
   * بث تعديل محلي نفذه المضيف من واجهته (استخدامه كجهاز عادي): تُدار عبر
   * نفس آلية الرقع — الاشتراك الدائم يلتقط كل كتابة مضيف خارج نطاق RPC
   * فيبثها برقعة موحدة.
   */
  startLocalBroadcast(): () => void {
    return this.store.subscribe((next, prev) => {
      if (this.localBroadcastMuted) return
      const changed: string[] = []
      for (const key of Object.keys(next)) if (next[key] !== prev[key]) changed.push(key)
      const patch = lanPatchBetween(prev, next, changed)
      if (!Object.keys(patch).length) return
      this.rev += 1
      this.broadcast({ op: 'patch', rev: this.rev, patch })
    })
  }

  /** مفاتيح الجلسة المستبعدة من البث (تكشفها البوابات لضمان الثبات). */
  static readonly SESSION_KEYS: readonly string[] = LAN_SESSION_KEYS

  /** أجهزة الجلسات الحالية — لواجهة المضيف (اسم الجهاز ومستخدمه). */
  listSessions(): { deviceName: string; userId: number | null; ready: boolean; loggedIn: boolean }[] {
    return [...this.sessions.values()].map((s) => ({ deviceName: s.deviceName, userId: s.userId, ready: s.ready, loggedIn: s.loggedIn }))
  }
}

/** القيم المرجعة قد تحمل دوال (مستقبلات) — تُنظف قبل الإرسال. */
function normalized(value: unknown): unknown {
  if (typeof value === 'function') return undefined
  return value
}
