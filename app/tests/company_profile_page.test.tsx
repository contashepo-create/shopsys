/**
 * صفحة "بيانات المنشأة" (طلب المالك): هوية المنشأة (اسم/مالك)، بيانات التواصل
 * (هاتف/بريد/موقع)، العنوان (مدينة/شارع/رقم مبنى/رمز بريدي/صندوق بريد)،
 * البيانات الرسمية (سجل تجاري + رقم ضريبي موحَّد)، وشعار المنشأة للقراءة فقط
 * كلها قابلة للتعديل من مكان واحد الآن — بعد أن كانت (عدا الرقم الضريبي)
 * تُكتب مرة واحدة فقط في معالج الإعداد الأول بلا أي شاشة لاحقة لتعديلها.
 *
 * الرقم الضريبي موحَّد: هذه الصفحة تحرّره مباشرة في نفس مكان تخزينه الأصلي
 * (einvoice.taxNumber) فلا يتكرر التخزين، وتتيح تعبئته حتى مع عدم تفعيل
 * ميزة الفاتورة الإلكترونية بالترخيص. شاشة الفاتورة الإلكترونية تعرضه للقراءة
 * فقط مع رابط للتعديل من هنا.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

const { useAppStore } = await import('../src/stores/app.store.ts')
const { useToast } = await import('../src/ui/components/ui.tsx')
const { hasUnsavedChangesInCurrentWindow } = await import('../src/ui/components/unsavedChangeRegistry.ts')
const { CompanyProfilePage } = await import('../src/ui/pages/CompanyProfilePage.tsx')
const { secureStorage } = await import('../src/data/secureStorage.ts')
const { GeneralSettingsPage } = await import('../src/ui/pages/GeneralSettingsPage.tsx')
const { EinvoicePage } = await import('../src/ui/pages/EinvoicePage.tsx')

function resetStore() {
  useAppStore.getState().setActiveBranchContext(null)
  localStorage.clear()
  const app = useAppStore.getState()
  useAppStore.setState({
    ...app,
    setup: {
      ...app.setup, completed: true, countryCode: 'EG', activityId: 'grocery',
      shopName: 'بقالة الأمل', ownerName: 'المالك', phone: '0100000000', email: 'old@example.com',
      city: 'القاهرة', street: 'شارع النصر',
      commercialRegister: '', poBox: '', postalCode: '', buildingNo: '', website: '',
      features: [], modules: [], accountingMode: 'full',
      vatPercent: 0, taxInclusive: false, taxRegistrationStatus: 'exempt',
    },
    einvoice: { ...app.einvoice, taxNumber: '' },
  })
  useToast.setState({ msg: null, kind: 'success' })
}

beforeEach(() => resetStore())
afterEach(() => cleanup())

describe('صفحة بيانات المنشأة', () => {
  it('تعرض الاسم الحالي ويمكن تعديله وحفظه فيتحدّث في متجر الإعداد فوراً', () => {
    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    const input = screen.getByPlaceholderText('اسم منشأتك') as HTMLInputElement
    expect(input.value).toBe('بقالة الأمل')

    fireEvent.change(input, { target: { value: 'سوبر ماركت النور' } })
    fireEvent.click(screen.getByText('💾 حفظ بيانات المنشأة'))

    expect(useAppStore.getState().setup.shopName).toBe('سوبر ماركت النور')
  })

  it('يحفظ المسودة مشفّرة ويستعيدها بعد إعادة تركيب الصفحة ثم يحذفها بعد الحفظ', async () => {
    const draftKey = 'shopsys-company-profile-draft-v1:main'
    const first = render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    await waitFor(() => expect(localStorage.getItem(draftKey)).not.toBeNull())
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), { target: { value: 'draft@example.com' } })
    expect(document.querySelector('[data-settings-unsaved]')).not.toBeNull()
    await waitFor(async () => {
      const stored = localStorage.getItem(draftKey)
      expect(stored).not.toContain('draft@example.com')
      expect(stored).toMatch(/^SSENC1\./)
      // وجود لقطة مشفرة وحده قد يكون لقطة التهيئة الأقدم، لا المسودة المعدلة.
      const saved = JSON.parse((await secureStorage.getItem(draftKey)) ?? 'null')
      expect(saved?.fields?.email).toBe('draft@example.com')
    })
    first.unmount()

    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    await waitFor(() => expect((screen.getByPlaceholderText('name@example.com') as HTMLInputElement).value).toBe('draft@example.com'))
    expect(document.querySelector('[data-settings-unsaved]')?.textContent).toContain('استُعيدت مسودة')
    // تسجيل الحارس يتم في useEffect بعد استعادة المسودة غير المتزامنة.
    await waitFor(() => expect(hasUnsavedChangesInCurrentWindow()).toBe(true))
    fireEvent.click(screen.getByText('💾 حفظ بيانات المنشأة'))
    expect(hasUnsavedChangesInCurrentWindow()).toBe(false)
    expect(useAppStore.getState().setup.email).toBe('draft@example.com')
    await waitFor(() => expect(localStorage.getItem(draftKey)).toBeNull())
  })

  it('ينتظر حفظ المسودة المتأخر عند فتح الصفحة مجدداً ولا يستعيد نسخة أقدم', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let started!: () => void
    const writeStarted = new Promise<void>(resolve => { started = resolve })
    let delayedWrites = 0
    const original = secureStorage.setItem
    const spy = vi.spyOn(secureStorage, 'setItem').mockImplementation(async (key, value) => {
      if (key === 'shopsys-company-profile-draft-v1:main' && value.includes('delayed@example.com')) {
        delayedWrites += 1
        started()
        await gate
      }
      return original(key, value)
    })
    try {
      const first = render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
      await waitFor(() => expect(localStorage.getItem('shopsys-company-profile-draft-v1:main')).not.toBeNull())
      fireEvent.change(screen.getByPlaceholderText('name@example.com'), { target: { value: 'delayed@example.com' } })
      await writeStarted
      first.unmount()
      render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
      release()
      await waitFor(() => expect((screen.getByPlaceholderText('name@example.com') as HTMLInputElement).value).toBe('delayed@example.com'))
      // الصفحة المعاد فتحها تستعيد المسودة ثم يعيد تأثيرها اللاحق كتابتها (كتابة زائدة) في طابور التشفير نفسه.
      // كان النقر على «حفظ» (الذي يحذف المسودة في الطابور) يسبق أحياناً إدراج تلك الكتابة على CI البطيء،
      // فتأتي الكتابة بعد الحذف وتعود المسودة ولا تصبح null — سباق توقيتات في الاختبار لا في الصفحة.
      // ننتظر حتى تُبْدَأ الكتابة الزائدة قبل النقر، فيُدرَج الحذف بعدها حتماً (الطابور FIFO).
      await waitFor(() => expect(delayedWrites).toBeGreaterThanOrEqual(2))
      fireEvent.click(screen.getByText('💾 حفظ بيانات المنشأة'))
      // حذف المسودة ينتظر طابور التشفير السابق؛ قد يتأخر PBKDF2 على CI
      // تحت ضغط الاختبارات. لا نختصر الانتظار أو نتجاوز التأكيد الفعلي للحذف.
      await waitFor(() => expect(localStorage.getItem('shopsys-company-profile-draft-v1:main')).toBeNull(), { timeout: 10_000 })
    } finally {
      release()
      spy.mockRestore()
    }
  }, 15_000)

  it('يرحّل المسودة القديمة الصريحة إلى تخزين مشفّر مع الحفاظ على الاستعادة', async () => {
    const draftKey = 'shopsys-company-profile-draft-v1:main'
    const draft = {
      shopName: 'بقالة الأمل', ownerName: 'المالك', phone: '0100000000', email: 'legacy@example.com',
      website: '', city: 'القاهرة', street: 'شارع النصر', buildingNo: '', postalCode: '', poBox: '',
      commercialRegister: '', taxNumber: '',
    }
    localStorage.setItem(draftKey, JSON.stringify({ version: 1, fields: draft }))
    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    await waitFor(() => expect((screen.getByPlaceholderText('name@example.com') as HTMLInputElement).value).toBe('legacy@example.com'))
    await waitFor(() => {
      const stored = localStorage.getItem(draftKey)
      expect(stored).toMatch(/^SSENC1\./)
      expect(stored).not.toContain('legacy@example.com')
    })
  })

  it('لا يحفظ اسماً فارغاً (مسافات فقط) ويظهر تنبيهاً', () => {
    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    const input = screen.getByPlaceholderText('اسم منشأتك') as HTMLInputElement
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(screen.getByText('💾 حفظ بيانات المنشأة'))

    expect(useAppStore.getState().setup.shopName).toBe('بقالة الأمل')
    expect(useToast.getState().kind).toBe('error')
  })

  it('يرفض صيغة بريد إلكتروني غير صحيحة', () => {
    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    const emailInput = screen.getByPlaceholderText('name@example.com') as HTMLInputElement
    fireEvent.change(emailInput, { target: { value: 'ليس بريداً' } })
    fireEvent.click(screen.getByText('💾 حفظ بيانات المنشأة'))

    expect(useAppStore.getState().setup.email).toBe('old@example.com')
    expect(useToast.getState().kind).toBe('error')
  })

  it('يحفظ كل الحقول الجديدة (سجل تجاري، صندوق بريد، رمز بريدي، رقم مبنى، موقع إلكتروني، رقم ضريبي)', () => {
    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)

    fireEvent.change(screen.getByPlaceholderText('www.example.com'), { target: { value: 'www.amal.test' } })
    const [buildingNoInput, postalCodeInput, poBoxInput] = screen.getAllByRole('textbox').filter((el) =>
      (el as HTMLInputElement).value === '' && el.getAttribute('dir') === 'ltr'
    ) as HTMLInputElement[]
    expect(buildingNoInput && postalCodeInput && poBoxInput).toBeTruthy()
    fireEvent.change(buildingNoInput, { target: { value: '12' } })
    fireEvent.change(postalCodeInput, { target: { value: '11511' } })
    fireEvent.change(poBoxInput, { target: { value: '999' } })

    const regInput = document.querySelector('input[dir="ltr"][value=""]') as HTMLInputElement
    // السجل التجاري والرقم الضريبي كلاهما LTR بلا placeholder؛ نحددهما عبر قسم "البيانات الرسمية"
    const officialSection = screen.getByText('البيانات الرسمية').closest('section') as HTMLElement
    const officialInputs = officialSection.querySelectorAll('input') as NodeListOf<HTMLInputElement>
    expect(officialInputs.length).toBe(2)
    fireEvent.change(officialInputs[0], { target: { value: 'CR-55512' } })
    fireEvent.change(officialInputs[1], { target: { value: '123456789' } })

    void regInput
    fireEvent.click(screen.getByText('💾 حفظ بيانات المنشأة'))

    const state = useAppStore.getState()
    expect(state.setup.website).toBe('www.amal.test')
    expect(state.setup.buildingNo).toBe('12')
    expect(state.setup.postalCode).toBe('11511')
    expect(state.setup.poBox).toBe('999')
    expect(state.setup.commercialRegister).toBe('CR-55512')
    expect(state.einvoice.taxNumber).toBe('123456789')
  })

  it('تعرض شعار المنشأة للقراءة فقط مع رابط لإعدادات الطباعة', () => {
    useAppStore.setState((s) => ({ receipt: { ...s.receipt, logoDataUrl: 'data:image/png;base64,abc' } }))
    render(<MemoryRouter><CompanyProfilePage /></MemoryRouter>)
    const img = screen.getByAltText('الشعار') as HTMLImageElement
    expect(img.src).toContain('data:image/png;base64,abc')
    const link = screen.getByRole('link', { name: /إعدادات الطباعة/ })
    expect(link.getAttribute('href')).toBe('/settings/printing')
  })
})

describe('الإعدادات العامة بعد نقل بيانات المنشأة', () => {
  it('تعرض رابطاً إلى صفحة بيانات المنشأة بدلاً من حقل اسم قابل للتعديل', () => {
    render(<MemoryRouter><GeneralSettingsPage /></MemoryRouter>)
    expect(screen.queryByPlaceholderText('اسم منشأتك')).toBeNull()
    const link = screen.getByText(/بيانات المنشأة/).closest('a')
    expect(link?.getAttribute('href')).toBe('/settings/company')
  })

  it('تحذر من مغادرة الإعدادات العامة مع بيانات شركة/ضريبة غير محفوظة', () => {
    render(<MemoryRouter><GeneralSettingsPage /></MemoryRouter>)
    const companyName = screen.getByPlaceholderText('اسم المنشأة')
    fireEvent.change(companyName, { target: { value: 'اسم جديد لم يُحفظ' } })
    expect(document.querySelector('[data-settings-unsaved]')).not.toBeNull()
    fireEvent.click(screen.getByText('حفظ الاسم'))
    expect(document.querySelector('[data-settings-unsaved]')).toBeNull()
  })

  it('تستخدم المنشأة الرئيسية نفس مفتاح المسودة ولا تنشئ مساحة منفصلة', async () => {
    useAppStore.getState().setActiveBranchContext({
      id: 1, nameAr: 'الفرع الرئيسي', isMain: true, warehouseId: 1,
      customModulesMode: 'all', enabledModules: [], activityId: 'grocery',
    })
    render(<MemoryRouter><GeneralSettingsPage /></MemoryRouter>)
    fireEvent.change(screen.getByPlaceholderText('اسم المنشأة'), { target: { value: 'اسم رئيسي غير محفوظ' } })
    await waitFor(() => expect(localStorage.getItem('shopsys-general-settings-draft-v1:company')).not.toBeNull())
    expect(localStorage.getItem('shopsys-general-settings-draft-v1:branch-1')).toBeNull()
  })

  it('تستعيد مسودة الإعدادات العامة بعد إعادة تركيب الصفحة', () => {
    const first = render(<MemoryRouter><GeneralSettingsPage /></MemoryRouter>)
    fireEvent.change(screen.getByPlaceholderText('اسم المنشأة'), { target: { value: 'اسم إعداد مستعاد' } })
    first.unmount()
    render(<MemoryRouter><GeneralSettingsPage /></MemoryRouter>)
    expect((screen.getByPlaceholderText('اسم المنشأة') as HTMLInputElement).value).toBe('اسم إعداد مستعاد')
    expect(document.querySelector('[data-settings-unsaved]')?.textContent).toContain('استُعيدت مسودة')
    expect(hasUnsavedChangesInCurrentWindow()).toBe(true)
    fireEvent.click(screen.getByText('حفظ الاسم'))
    expect(hasUnsavedChangesInCurrentWindow()).toBe(false)
    expect(useAppStore.getState().setup.shopName).toBe('اسم إعداد مستعاد')
    expect(localStorage.getItem('shopsys-general-settings-draft-v1:company')).toBeNull()
  })
})

describe('توحيد الرقم الضريبي في شاشة الفاتورة الإلكترونية', () => {
  it('تعرض الرقم الضريبي للقراءة فقط وتحيل التعديل إلى صفحة بيانات المنشأة', () => {
    useAppStore.setState((s) => ({
      einvoice: { ...s.einvoice, taxNumber: '310122393500003' },
      activatedPayload: {
        v: 1, deviceId: 'dev-1', customer: 'بقالة الأمل', plan: 'pro',
        features: ['einvoice_sa'], issuedAt: '2026-01-01', expiresAt: null,
      },
    }))
    render(<MemoryRouter><EinvoicePage /></MemoryRouter>)
    const input = screen.getByDisplayValue('310122393500003') as HTMLInputElement
    expect(input.readOnly).toBe(true)
    const link = screen.getByText('تعديل ←').closest('a')
    expect(link?.getAttribute('href')).toBe('/settings/company')
  })
})
