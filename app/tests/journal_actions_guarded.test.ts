/**
 * بوابة C1 (مراجعة 2026-12-15، تشديد 2026-12-16): كل فعل في المتجر ينشر قيدًا في اليومية يجب أن يكون
 * محرسًا بإحدى طريقتين:
 *   (أ) موجودًا في FINANCIAL_ACTION_PERMISSIONS (الحارس المركزي يغلّفه تلقائيًا)، أو
 *   (ب) مُدرَجًا في INLINE_GUARDED أدناه مع التوكين الذي يثبت أن حارس الصلاحية **فعلي** داخل جسمه.
 *
 * قبل التشديد كان الفحص نصيًا متساهلًا: أي أفعال يحوي «المالك» أو «صلاحية» في تعليق كان يُعدّ محروسًا،
 * فمرّ `postVoucher` — الذي لا يفحص صلاحية إلا في مسار سداد قسائم الرواتب — وأثبت الفحص السلوكي أن
 * كاشيرًا بلا `acc.vouchers` يصدر سند قبض/صرف من المخزن مباشرة. الآن: أي فعل جديد ينشر قيدًا بلا
 * خريطة وبلا سطر إفصاح صريح هنا يفشل البوابة قبل الوصول إلى الإصدار، والتوكين يُبحث في الكود بعد
 * حذف التعليقات.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FINANCIAL_ACTION_PERMISSIONS } from '../src/core/actionPermissions.ts'

/** أفعال تنشر قيدًا وتُحرس داخل جسمها لا عبر الخريطة — إفصاح صريح: الفعل + التوكين الذي يثبت الحارس الفعلي. */
const INLINE_GUARDED = new Map<string, string>([
  ['accruePayrollSlips', ".has('party.employee.manage')"],
  ['addStaffCommission', ".has('party.employee.manage')"],
  ['cancelPayrollSlip', ".has('party.employee.manage')"],
  ['cancelPurchaseExpensePayable', ".has('acc.journal.reverse')"],
  ['cancelStaffCommission', ".has('party.employee.manage')"],
  ['grantEmployeeAdvance', ".has('party.employee.manage')"],
  ['issueBond', 'assertBondAccess('],
  ['payPayrollSlip', ".has('party.employee.manage')"],
  ['payStaffCommission', ".has('party.employee.manage')"],
  ['postBadDebtWriteOff', 'assertIfrsPermission('],
  ['postPayroll', ".has('party.employee.manage')"],
  ['postWalletService', ".has('ops.activity.use')"],
  ['receiveClientAdvance', ".has('ops.activity.use')"],
  ['refundClientAdvance', ".has('ops.activity.use')"],
  ['releaseRetention', ".has('ops.activity.use')"],
  ['repayEmployeeAdvance', ".has('party.employee.manage')"],
  ['reversePurchaseExpense', ".has('acc.journal.reverse')"],
  ['updateStaffCommissionAmount', ".has('party.employee.manage')"],
])

function stripComments(body: string): string {
  return body.replace(/\/\*.*?\*\//gs, '').replace(/(?<!:)\/\/.*$/gm, '')
}

describe('C1 — كل فعل ينشر قيدًا محرس', () => {
  it('لا فعلًا ينشر journal بلا خريطة صلاحيات وبلا إفصاح حارس داخلي صريح', () => {
    const source = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    const actions: { name: string; body: string }[] = []
    let current: { name: string; body: string } | null = null
    for (const line of source.split('\n')) {
      const m = /^      ([a-zA-Z]+): (?:async )?\(/.exec(line)
      if (m) { if (current) actions.push(current); current = { name: m[1], body: line } }
      else if (current) current.body += '\n' + line
    }
    if (current) actions.push(current)

    const posting = actions.filter((a) => /journal:\s*\[/.test(a.body))
    expect(posting.length).toBeGreaterThan(100)

    // (أ) مخطَّط في الخريطة المركزية — الحارس المركزي يغلّفه
    // (ب) مُفصَح عنه هنا مع توكين فعلي في كوده (لا في تعليق)
    const unguarded = posting
      .filter((a) => !(a.name in FINANCIAL_ACTION_PERMISSIONS))
      .filter((a) => {
        const token = INLINE_GUARDED.get(a.name)
        return !token || !stripComments(a.body).includes(token)
      })
      .map((a) => a.name)
    expect(unguarded, 'أفعال تنشر قيدًا بلا حارس: أضفها للخريطة المركزية أو أفصح عن حارسها الداخلي في INLINE_GUARDED').toEqual([])

    // سجل الإفصاح لا يضم فعلًا صار مخطَّطًا (توثيق قديم) ولا فعلًا لا ينشر قيدًا
    const stale = [...INLINE_GUARDED.keys()].filter((name) => (name in FINANCIAL_ACTION_PERMISSIONS) || !posting.some((a) => a.name === name))
    expect(stale, 'سجل الإفصاح لا يطابق الواقع').toEqual([])

    // مثبَّت: postVoucher صار محرسًا مركزيًا بعد أن مرّ سابقًا بتعلّة نصية
    expect(FINANCIAL_ACTION_PERMISSIONS.postVoucher).toEqual(['acc.vouchers'])
  })
})
