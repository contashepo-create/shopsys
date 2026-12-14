/**
 * الأفعال التي تُؤرَّخ قيودها بساعة الجهاز (اليوم) لا بتاريخ يختاره المستخدم — مسح آلي 2026-12-14
 * (review_risk_scan A3: 117 موضع «date: now.slice(0, 10)» في 87 فعلًا + 8 وجدها الفحص اليدوي/العكسي (صيغ localIsoTimestamp ونحوها أفلتت من المسح)). حارس واحد مركزي في متجر البيانات
 * (assertTodayOpenForPosting) يرفض ترحيلها إن كان تاريخ الجهاز داخل سنة مالية مقفلة — فلا يُرحَّل
 * في سنة مُقفلة برجع الساعة، ولا حاجة لتكرار الفحص في 93 موضعًا.
 * يُثبت السطر statically في tests/today_dated_posting_guard.test.ts كي لا يبقى اسم بلا مُؤرِّخ.
 */
export const TODAY_DATED_POSTING_ACTIONS: ReadonlySet<string> = new Set([
  'accruePayrollSlips', 'addAsset', 'addCar', 'addCarPrep', 'addClinicVisit', 'addEquipmentCost',
  'addExternalCommission', 'addItem', 'addLease', 'addProperty', 'addPropertyUnit', 'addSubAdvance',
  'addSubCertificate', 'addTripExpense', 'addUnitMaintenance', 'applySettlement', 'buyScrap', 'cancelLaundryOrder',
  'cancelPayrollSlip', 'cancelPurchaseExpensePayable', 'closeRental', 'collectExternalCommission', 'collectFromPatient', 'collectLeaseInstallment',
  'createInstallmentPlan', 'deliverLaundryOrder', 'deliverTicket', 'editProjectExtract', 'editPurchase', 'editSale',
  'endLease', 'fundCustodyFile', 'issueCheque', 'issueMaterials', 'issueRentalInvoice', 'openLaundryOrder',
  'openRental', 'openTicket', 'payAssetInstallment', 'payConsignmentOwner', 'payInstallment', 'payInsuranceRefund',
  'payPropertyOwner', 'payReferrerCommissions', 'paySubContractor', 'postConsumption', 'postCustodyExpense', 'postInsuredSale',
  'postMonthlyDepreciation', 'postPayroll', 'postProcessing', 'postPurchaseReturn', 'postSale', 'postSaleReturn',
  'postStocktake', 'postTrip', 'postWastage', 'receiveCheque', 'receiveClientPayment', 'redeemLoyaltyPoints',
  'refundClinicVisit', 'refundLabOrder', 'refundLaundryOrder', 'refundMaintenanceTicket', 'refundProjectExtract', 'refundRental',
  'refundSettledInsuredSale', 'refundSettledInsuredSalePartial', 'refundTrip', 'registerInsuredLabOrder', 'registerInsuredVisit', 'registerLabOrder',
  'registerTradeIn', 'releaseSubRetention', 'remitWithholdingTax', 'returnWalletService', 'reverseEntry', 'reverseFxConversion',
  'reverseTripExpense', 'reverseVoucher', 'sellCar', 'sellConsignmentCar', 'sellProperty', 'sellPropertyUnits',
  'sellScrap', 'setChequeStatus', 'setTicketStatus', 'settleCustodyFile', 'settleDailyWorker', 'settleDriverDues',
  'settleInsuranceClaims', 'updateItem', 'updateTrip',
])
