/**
 * طبقة صور الطباعة لقسم واحد (receipt/reportPrint) — hook مستقل حتى يبقى ملف
 * المحرر مكوّنات فقط (سياسة Fast-refresh: صفر تحذيرات في `oxlint src`).
 * أسماء الحقول الثمانية واحدة في القسمين، فتُقرأ وتُكتب بالخريطة نفسها.
 */
import { useAppStore } from '../../stores/app.store.ts'
import { PRINT_ASSET_LIMITS, clampPrintAssetNumber, resolveThermalPrintSettings, thermalPrintSnapshot } from '../../core/receipt.ts'

export type PrintBackgroundTarget = 'receipt' | 'report' | 'thermal'

/** الطبقات الثلاث كما تُقرأ من أي قسم — أسماء الحقول واحدة في receipt وreportPrint */
export interface PrintBackgroundLayerValue {
  backgroundDataUrl: string
  backgroundOpacity: number
  headerImageDataUrl: string
  headerImageHeightMm: number
  headerImageHidesIdentity: boolean
  footerImageDataUrl: string
  footerImageHeightMm: number
  footerImageHidesFooterText: boolean
}

export function usePrintBackgroundLayer(target: PrintBackgroundTarget): { layer: PrintBackgroundLayerValue; set: (patch: Partial<PrintBackgroundLayerValue>) => void } {
  const receipt = useAppStore((s) => s.receipt)
  const reportPrint = useAppStore((s) => s.reportPrint)
  const updateReceipt = useAppStore((s) => s.updateReceipt)
  const updateReportPrint = useAppStore((s) => s.updateReportPrint)
  const selectedReceipt = target === 'thermal' ? resolveThermalPrintSettings(receipt) : receipt
  const layer: PrintBackgroundLayerValue = target !== 'report'
    ? {
        backgroundDataUrl: selectedReceipt.backgroundDataUrl ?? '',
        backgroundOpacity: clampPrintAssetNumber(selectedReceipt.backgroundOpacity, PRINT_ASSET_LIMITS.backgroundOpacity),
        headerImageDataUrl: selectedReceipt.headerImageDataUrl ?? '',
        headerImageHeightMm: clampPrintAssetNumber(selectedReceipt.headerImageHeightMm, PRINT_ASSET_LIMITS.headerImageHeightMm),
        headerImageHidesIdentity: selectedReceipt.headerImageHidesIdentity !== false,
        footerImageDataUrl: selectedReceipt.footerImageDataUrl ?? '',
        footerImageHeightMm: clampPrintAssetNumber(selectedReceipt.footerImageHeightMm, PRINT_ASSET_LIMITS.footerImageHeightMm),
        footerImageHidesFooterText: selectedReceipt.footerImageHidesFooterText !== false,
      }
    : {
        backgroundDataUrl: reportPrint.backgroundDataUrl ?? '',
        backgroundOpacity: clampPrintAssetNumber(reportPrint.backgroundOpacity, PRINT_ASSET_LIMITS.backgroundOpacity),
        headerImageDataUrl: reportPrint.headerImageDataUrl ?? '',
        headerImageHeightMm: clampPrintAssetNumber(reportPrint.headerImageHeightMm, PRINT_ASSET_LIMITS.headerImageHeightMm),
        headerImageHidesIdentity: reportPrint.headerImageHidesIdentity !== false,
        footerImageDataUrl: reportPrint.footerImageDataUrl ?? '',
        footerImageHeightMm: clampPrintAssetNumber(reportPrint.footerImageHeightMm, PRINT_ASSET_LIMITS.footerImageHeightMm),
        footerImageHidesFooterText: reportPrint.footerImageHidesFooterText !== false,
      }
  const set = (patch: Partial<PrintBackgroundLayerValue>) => {
    if (target === 'thermal') { const { backgroundDataUrl: _image, backgroundOpacity: _opacity, ...thermalPatch } = patch; void _image; void _opacity; updateReceipt({ thermalPrint: { ...thermalPrintSnapshot(receipt), ...thermalPatch } }) }
    else if (target === 'receipt') updateReceipt(patch)
    else updateReportPrint(patch)
  }
  return { layer, set }
}
