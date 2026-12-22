import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRawDataStore } from '../src/data/repo.ts'
import { ProfilePage } from '../src/ui/pages/ProfilePage.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
const initial = useRawDataStore.getState()
afterEach(() => { cleanup(); useRawDataStore.setState(initial) })
it('رفع صورة التوقيع من حسابي ثم إزالتها', async () => {
 useRawDataStore.setState({ loggedOut: false, currentUserId: null, userPrefs: {} })
 render(<><ProfilePage /><ToastHost /></>)
 const input = screen.getByLabelText('رفع صورة توقيعي')
 fireEvent.change(input, { target: { files: [new File(['image-content'], 'signature.png', { type: 'image/png' })] } })
 await waitFor(() => expect(useRawDataStore.getState().userPrefs.owner?.signatureImageDataUrl).toMatch(/^data:image\/png;base64,/))
 expect(screen.getByAltText('صورة توقيعي')).toBeTruthy()
 fireEvent.click(screen.getByRole('button', { name: 'إزالة التوقيع' }))
 expect(useRawDataStore.getState().userPrefs.owner.signatureImageDataUrl).toBe('')
})
