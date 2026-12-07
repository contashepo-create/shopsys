/**
 * البند 10 — قسم «جرد البيانات التاريخية» في تبويب القوائم المالية: عرض للقراءة فقط
 * بعدّادات حجب/مراجعة، وطباعة بالغلاف الموحّد، وتصدير CSV — بلا أي تعديل على المستندات.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/ui/print/printReceipt.ts', () => ({ printHtml: vi.fn() }))
import { printHtml } from '../src/ui/print/printReceipt.ts'
import { LegacyDataAuditSection } from '../src/ui/pages/LegacyDataAuditSection.tsx'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const data = useDataStore.getState(), app = useAppStore.getState()
const S = () => useDataStore.getState()
beforeEach(() => {
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', modules: ['contracting'] as never[], shopName: 'شركة الاختبار' }
  useAppStore.setState({ setup, companySetup: setup })
  useDataStore.setState({ ...data, purchases: [], branches: [], clientAdvances: [], projectExtracts: [] })
})
afterEach(() => { cleanup(); useDataStore.setState(data); useAppStore.setState(app); vi.mocked(printHtml).mockClear() })

it('مستند بلا قيد مطابق يظهر كحجب بعدّاد، ودفعة سعودية بلا واقعة ضريبية كمراجعة، والمستندات لا تتغير', () => {
  useDataStore.setState({
    ...S(),
    purchases: [{ id: 1, invoiceNumber: 'PINV-0009', date: '2026-01-05', journalEntryId: 424242, lines: [] } as never],
    // الدفعة مرتبطة بقيد موجود (777) لكن بلا واقعة ضريبية ⇒ مراجعة فقط
    clientAdvances: [{ id: 2, number: 'CA-0001', date: '2026-01-06', projectId: 1, amountMinor: 1000, recoveredMinor: 0, journalEntryId: 777 } as never],
    journal: [...S().journal, { id: 777, date: '2026-01-06', lines: [], sourceType: 'client_advance', sourceId: 2 } as never],
  })
  const before = JSON.stringify({ purchases: S().purchases, clientAdvances: S().clientAdvances })
  render(<MemoryRouter><LegacyDataAuditSection companyName="شركة الاختبار" /></MemoryRouter>)
  const section = document.querySelector('[data-legacy-audit]')!
  expect(Array.from(document.querySelectorAll('[data-legacy-issue]')).map((row) => [row.getAttribute('data-legacy-issue'), row.textContent?.includes('حجب') ? 'blocked' : 'review']))
    .toEqual([['missing_journal', 'blocked'], ['advance_without_tax_event', 'review']])
  expect(section.getAttribute('data-blocked')).toBe('1')
  expect(section.getAttribute('data-review')).toBe('1')
  expect(section.getAttribute('data-checked')).toBe('2')
  expect(document.querySelector('[data-legacy-issue="missing_journal"]')?.textContent).toContain('PINV-0009')
  expect(JSON.stringify({ purchases: S().purchases, clientAdvances: S().clientAdvances })).toBe(before)
})

it('الطباعة تمرّ عبر الغلاف الموحّد بعنوان الجرد وعدّاداته، والتصدير يعمل مع وجود ملاحظات فقط', () => {
  useDataStore.setState({ ...S(), purchases: [{ id: 1, invoiceNumber: 'PINV-0001', date: '2026-01-05', journalEntryId: 424242, lines: [] } as never] })
  render(<MemoryRouter><LegacyDataAuditSection companyName="شركة الاختبار" /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: /طباعة/ }))
  expect(printHtml).toHaveBeenCalledTimes(1)
  const html = String(vi.mocked(printHtml).mock.calls[0][0])
  expect(html).toContain('جرد البيانات التاريخية')
  expect(html).toContain('1 حجب')
  expect(html).toContain('PINV-0001')
  expect(screen.getByRole('button', { name: /تصدير CSV/ })).toHaveProperty('disabled', false)
})

it('بيانات سليمة: رسالة نظيفة بلا جدول، والتصدير معطّل، والطباعة لا تحتوي جدولاً', () => {
  render(<MemoryRouter><LegacyDataAuditSection companyName="شركة الاختبار" /></MemoryRouter>)
  expect(document.querySelector('[data-legacy-audit-clean]')).not.toBeNull()
  expect(document.querySelector('[data-legacy-issue]')).toBeNull()
  expect(document.querySelector('[data-legacy-audit]')!.getAttribute('data-blocked')).toBe('0')
  expect(screen.getByRole('button', { name: /تصدير CSV/ })).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('button', { name: /طباعة/ }))
  expect(String(vi.mocked(printHtml).mock.calls[0][0])).not.toContain('<table>')
})
