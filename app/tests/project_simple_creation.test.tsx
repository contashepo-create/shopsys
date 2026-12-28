import { afterEach, beforeEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const data = useRawDataStore.getState(), app = useAppStore.getState()
beforeEach(() => {
 const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'EG', modules: ['contracting'] as never[] }
 useAppStore.setState({ setup, companySetup: setup })
 useRawDataStore.setState({ ...data, currentUserId: null, activeBranchId: null, branches: [], projects: [], boqItems: [], projectExtracts: [], advancedInvoiceDrafts: [], customers: [], employees: [] })
})
afterEach(() => { cleanup(); useRawDataStore.setState(data); useAppStore.setState(app) })
it('يفتح مبسطاً بخمسة بنود، ويحفظ المدخل فقط مع العنوان والمهندس وملاحظات البند', () => {
 render(<MemoryRouter><ProjectsPage /></MemoryRouter>)
 fireEvent.click(screen.getByText('مشروع جديد'))
 expect((screen.getByLabelText('وضع إدخال المشروع') as HTMLSelectElement).value).toBe('simple')
 expect(document.querySelectorAll('[data-project-boq-line]')).toHaveLength(5)
 fireEvent.change(screen.getByPlaceholderText('فيلا الشيخ زايد…'), { target: { value: 'مشروع جديد' } })
 fireEvent.change(screen.getByLabelText('اسم العميل'), { target: { value: 'عميل' } })
 fireEvent.change(screen.getByPlaceholderText('المنصورة — حي الجامعة'), { target: { value: 'شارع المشروع' } })
 fireEvent.change(screen.getByLabelText('اسم المهندس المسؤول'), { target: { value: 'مهندس أحمد' } })
 fireEvent.change(screen.getByLabelText('اسم البند 1'), { target: { value: 'دهانات' } })
 fireEvent.change(screen.getByLabelText('وصف البند 1'), { target: { value: 'دهان خارجي' } })
 fireEvent.change(screen.getByLabelText('كمية البند 1'), { target: { value: '100' } })
 fireEvent.change(screen.getByLabelText('سعر البند 1'), { target: { value: '5' } })
 fireEvent.change(screen.getByLabelText('ملاحظات البند 1'), { target: { value: 'طبقتان' } })
 fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
 expect(useRawDataStore.getState().projects[0]).toMatchObject({ nameAr: 'مشروع جديد', clientName: 'عميل', location: 'شارع المشروع', engineerName: 'مهندس أحمد', retentionPercent: 0, contractValueMinor: 50000 })
 expect(useRawDataStore.getState().boqItems).toHaveLength(1)
 expect(useRawDataStore.getState().boqItems[0]).toMatchObject({ code: '1', nameAr: 'دهانات', descriptionAr: 'دهان خارجي', notes: 'طبقتان', qty: 100, unitPriceMinor: 500 })
})

it('يحفظ اسم البند عند ترك الوصف فارغاً ويمكن عرضه كمستخلص لاحقاً', () => {
 render(<MemoryRouter><ProjectsPage /></MemoryRouter>)
 fireEvent.click(screen.getByText('مشروع جديد'))
 fireEvent.change(screen.getByPlaceholderText('فيلا الشيخ زايد…'), { target: { value: 'مشروع' } })
 fireEvent.change(screen.getByLabelText('اسم البند 1'), { target: { value: 'أعمال' } })
 fireEvent.change(screen.getByLabelText('كمية البند 1'), { target: { value: '10' } })
 fireEvent.change(screen.getByLabelText('سعر البند 1'), { target: { value: '5' } })
 fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
 expect(useRawDataStore.getState().boqItems[0]).toMatchObject({ nameAr: 'أعمال', descriptionAr: 'أعمال', qty: 10, unitPriceMinor: 500 })
})
