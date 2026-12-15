/**
 * مراجعة الويب والمزامنة 2026-12-15 (W-10) — تصنيف دوال المتجر على عميل شبكة المحل:
 * كان المصنِّف يميّز الكتابة من نص جسم الدالة (set(/setState()، وغلاف الحارس المركزي
 * (2026-12-14) يستبدل جسم كل فعل محرس بغلاف لا يحوي set( ⇒ صُنِّفت الأفعال المالية
 * والهدّامة «قراءة» فتُنفِّذ محليًا على مرآة العميل ولا تصل المضيف، ثم تمحوها رقعة
 * المضيف التالية (بيع يختفي بصمت). الأصل يُكشف الآن في __shopsysOriginal.
 */
import { it, expect } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { LanClientCore } from '../src/data/lan/clientCore.ts'
import { FINANCIAL_ACTION_PERMISSIONS } from '../src/core/actionPermissions.ts'
import { TODAY_DATED_POSTING_ACTIONS } from '../src/core/todayDatedPostingActions.ts'

it('كل فعل محرس (مالي أو بتاريخ اليوم) يُصنَّف كتابة عبر RPC على عميل LAN', () => {
  const core = new LanClientCore({ store: useRawDataStore as never, send: () => undefined })
  const { read, write } = core.remoteize()
  const guarded = [...new Set([...Object.keys(FINANCIAL_ACTION_PERMISSIONS), ...TODAY_DATED_POSTING_ACTIONS])]
  const state = useRawDataStore.getState() as unknown as Record<string, unknown>
  const misclassified = guarded.filter((fn) => typeof state[fn] === 'function' && !write.includes(fn))
  expect(misclassified).toEqual([])
  expect(read).not.toContain('postSale')
  expect(write).toContain('postSale')
  core.restore()
})
