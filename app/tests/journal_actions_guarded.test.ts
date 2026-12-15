/**
 * بوابة C1 (مراجعة 2026-12-15): كل فعل في المتجر ينشر قيدًا في اليومية يجب أن يكون
 * محرسًا بإحدى طريقتين:
 *   (أ) موجودًا في FINANCIAL_ACTION_PERMISSIONS (الحارس المركزي يغلّفه تلقائيًا)، أو
 *   (ب) له فحص صلاحية صريح داخل جسمه (الحراس الثلاثون: effectivePermissionsFor / isOwner / صلاحية).
 * قبل هذه المراجعة كان 15 فعلًا ماليًا بلا أي حارس (closeFiscalYear، قيود IFRS، closeShift…) —
 * تُprotected في الواجهة بم مسار فقط، فكانت متاحة عبر شبكة المحل.
 * الفحص نصي على مصدر repo.ts (نفس تقسيم الأفعال في review_risk_scan C1) — عمدًا صارم:
 * أي فعل جديد ينشر قيدًا بلا حارس يفشل هنا قبل الوصول إلى الإصدار.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FINANCIAL_ACTION_PERMISSIONS } from '../src/core/actionPermissions.ts'

const INLINE_GUARD_TOKENS = [
  'assertFinancialActionPermission', 'hasPermission', 'effectivePermissionsFor', 'isOwner', "roleId === 'owner'",
  'acc.fiscal.close', 'acc.vouchers', 'party.payroll', 'party.employee.manage', 'assertBondAccess', 'صلاحية', 'المالك', 'المحاسب',
]

describe('C1 — كل فعل ينشر قيدًا محرس', () => {
  it('لا فعلًا ينشر journal بلا خريطة صلاحيات وبلا حارس داخلي', () => {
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
    const unguarded = posting
      .filter((a) => !(a.name in FINANCIAL_ACTION_PERMISSIONS))
      .filter((a) => !INLINE_GUARD_TOKENS.some((t) => a.body.includes(t)))
      .map((a) => a.name)
    expect(unguarded).toEqual([])
  })
})
