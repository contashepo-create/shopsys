/**
 * نظام الصلاحيات — ShopSys
 * (وثيقة التصميم — القرارات 11 و12)
 * - دور "المالك" محجوز ومحمي: كل الصلاحيات، لا يُعدَّل ولا يُحذف.
 * - كل صلاحية قابلة للتفعيل بتشيك بوكس، مجمعة بأقسام.
 */

export interface PermissionDef {
  id: string
  nameAr: string
  section: string
  sensitive?: boolean // صلاحيات حساسة تُميَّز بصرياً
}

export const PERMISSION_SECTIONS: { id: string; nameAr: string; icon: string }[] = [
  { id: 'sales', nameAr: 'المبيعات والكاشير', icon: '🛒' },
  { id: 'inventory', nameAr: 'المخزون والأصناف', icon: '📦' },
  { id: 'purchases', nameAr: 'المشتريات والموردون', icon: '🚛' },
  { id: 'parties', nameAr: 'العملاء والموظفون', icon: '👥' },
  { id: 'accounting', nameAr: 'الحسابات العامة', icon: '📒' },
  { id: 'reports', nameAr: 'التقارير', icon: '📊' },
  { id: 'settings', nameAr: 'الإعدادات والنظام', icon: '⚙️' },
]

/* ─── فلترة الصلاحيات حسب وحدات النشاط (أمر المالك) ───
 * «الكاشير غير موجود في كل الأنشطة — لكل نشاط أدواره وصلاحياته»:
 * صلاحية مربوطة بوحدة عمل تختفي من شاشة الصلاحيات إن لم تكن الوحدة مفعلة.
 * الصلاحية غير المذكورة هنا عامة تظهر دائماً.
 */
export const PERMISSION_MODULE_MAP: Record<string, string[]> = {
  'sales.pos.open': ['pos'],
  'sales.invoice.create': ['pos'],
  'sales.price.edit': ['pos'],
  'sales.discount.grant': ['pos'],
  'sales.return.create': ['pos'],
  'sales.return.approve': ['pos'],
  'sales.expiry.override': ['pos'],
  'sales.credit.override': ['pos'],
  'sales.void.override': ['pos'],
  'sales.shift.close': ['pos'],
  'inv.view': ['inventory'],
  'inv.cost.view': ['inventory'],
  'inv.item.manage': ['inventory'],
  'inv.item.delete': ['inventory'],
  'inv.adjust': ['inventory'],
  'inv.transfer': ['inventory'],
  'inv.count': ['inventory'],
  'pur.invoice.create': ['purchases'],
  'pur.invoice.edit': ['purchases'],
  'pur.return.create': ['purchases'],
  'pur.supplier.manage': ['purchases'],
  // شاشات النشاط التخصصي — تظهر فقط إن وُجدت وحدة تخصصية واحدة على الأقل
  // «restaurant» مضافة لوحدة تقارير وأوامر المطعم (سد فجوة تقرير النشاط #14 —
  // Gap 4): كانت مطعم/كافيه النشاط الوحيد الذي تحميه شاشته `ops.activity.use`
  // بلا أن تظهر الصلاحية أصلاً في شاشة الصلاحيات لنشاطه — وحدة مستقلة عن
  // «recipes» المشتركة مع مخبز/مصنع/بقالة فلا يتسرب التفعيل لهم.
  'ops.activity.use': [
    'maintenance', 'laundry', 'wallet_services', 'equipment_rental', 'logistics',
    'lab', 'contracting', 'clinic', 'cars', 'realestate', 'restaurant',
  ],
  'rep.fleet': ['logistics', 'cars'],
  'contracting.project.delete': ['contracting'],
  'contracting.survey.manage': ['contracting'],
}

/** الصلاحيات الظاهرة لنشاطٍ وحداته modules — العامة + المرتبطة بوحدة مفعلة */
export function permissionsForModules(modules: readonly string[]): PermissionDef[] {
  return PERMISSIONS.filter((p) => {
    const req = PERMISSION_MODULE_MAP[p.id]
    return !req || req.some((m) => modules.includes(m))
  })
}

/** أقسام شاشة الصلاحيات الظاهرة — قسم بلا أي صلاحية ظاهرة يختفي كله */
export function permissionSectionsForModules(modules: readonly string[]): { id: string; nameAr: string; icon: string }[] {
  const visible = permissionsForModules(modules)
  return PERMISSION_SECTIONS.filter((s) => visible.some((p) => p.section === s.id))
}

export const PERMISSIONS: PermissionDef[] = [
  { id: 'contracting.survey.manage', nameAr: 'إدارة حصر الأعمال واعتماده', section: 'accounting', sensitive: true },
  { id: 'contracting.project.delete', nameAr: 'حذف مشروع غير مرحّل', section: 'accounting', sensitive: true },
  // المبيعات
  { id: 'sales.quotation.manage', nameAr: 'إدارة ومعاينة عروض الأسعار والمناقصات', section: 'sales' },
  { id: 'sales.quotation.delete', nameAr: 'حذف عرض سعر مع الاحتفاظ بسجل التدقيق', section: 'sales', sensitive: true },
  // سندات التسليم (طلب المالك 2026-12-06): مستند توثيقي عام لكل الأنشطة كعروض الأسعار
  { id: 'sales.delivery-note.manage', nameAr: 'إدارة سندات التسليم وتوقيع المستلم', section: 'sales' },
  { id: 'sales.pos.open', nameAr: 'فتح شاشة البيع', section: 'sales' },
  { id: 'sales.invoice.create', nameAr: 'إنشاء فاتورة بيع', section: 'sales' },
  { id: 'sales.price.edit', nameAr: 'تعديل سعر البيع في الفاتورة', section: 'sales', sensitive: true },
  { id: 'sales.discount.grant', nameAr: 'منح خصم', section: 'sales', sensitive: true },
  { id: 'sales.return.create', nameAr: 'تسجيل مرتجع (بموافقة مشرف عند الحاجة)', section: 'sales' },
  { id: 'sales.return.approve', nameAr: 'اعتماد مرتجع دون رقم سري (مشرف/مالك)', section: 'sales', sensitive: true },
  { id: 'sales.expiry.override', nameAr: 'تجاوز حظر بيع منتهي الصلاحية', section: 'sales', sensitive: true },
  { id: 'sales.credit.override', nameAr: 'تجاوز حد ائتمان العميل (بيع آجل فوق الحد)', section: 'sales', sensitive: true },
  { id: 'sales.void.override', nameAr: 'حذف/تقليل صنف من أمر مطعم بعد إرساله للمطبخ', section: 'sales', sensitive: true },
  { id: 'sales.shift.close', nameAr: 'إقفال وردية', section: 'sales' },
  // اعتماد المستندات (طلب المالك) — التحكم كله من قسم الصلاحيات
  { id: 'docs.approve', nameAr: 'اعتماد المستندات المعلّقة قبل ترحيلها', section: 'sales', sensitive: true },
  { id: 'docs.autoApproved', nameAr: 'مستنداته معتمدة تلقائياً (تتجاوز نظام الاعتماد)', section: 'sales', sensitive: true },
  // المخزون
  { id: 'inv.view', nameAr: 'عرض الكميات', section: 'inventory' },
  { id: 'inv.cost.view', nameAr: 'رؤية سعر التكلفة', section: 'inventory', sensitive: true },
  { id: 'inv.item.manage', nameAr: 'إضافة وتعديل الأصناف', section: 'inventory' },
  { id: 'inv.item.delete', nameAr: 'حذف صنف نهائياً (تأكيد ورقم سري)', section: 'inventory', sensitive: true },
  { id: 'inv.adjust', nameAr: 'تسوية مخزنية', section: 'inventory', sensitive: true },
  { id: 'inv.transfer', nameAr: 'تحويل بين مخازن', section: 'inventory' },
  { id: 'inv.count', nameAr: 'جرد بالباركود', section: 'inventory' },
  // المشتريات
  { id: 'pur.invoice.create', nameAr: 'إنشاء فاتورة شراء', section: 'purchases' },
  { id: 'pur.invoice.edit', nameAr: 'تعديل فاتورة شراء مرحلة (عكس + إعادة ترحيل)', section: 'purchases', sensitive: true },
  { id: 'pur.return.create', nameAr: 'مرتجع مشتريات', section: 'purchases' },
  { id: 'pur.supplier.manage', nameAr: 'إدارة الموردين', section: 'purchases' },
  // العملاء والموظفون
  { id: 'party.customer.manage', nameAr: 'إدارة العملاء', section: 'parties' },
  { id: 'party.customer.statement', nameAr: 'كشف حساب عميل', section: 'parties' },
  { id: 'party.employee.manage', nameAr: 'إدارة الموظفين', section: 'parties', sensitive: true },
  { id: 'party.payroll', nameAr: 'الرواتب', section: 'parties', sensitive: true },
  // شاشات النشاط التخصصي
  { id: 'ops.activity.use', nameAr: 'شاشات النشاط التخصصي (صيانة/رحلات/معمل/عيادة...)', section: 'sales' },
  // الحسابات العامة
  { id: 'acc.journal.view', nameAr: 'عرض اليومية العامة', section: 'accounting' },
  { id: 'acc.journal.manual', nameAr: 'قيد يدوي', section: 'accounting', sensitive: true },
  { id: 'acc.journal.reverse', nameAr: 'عكس قيد', section: 'accounting', sensitive: true },
  { id: 'acc.coa.manage', nameAr: 'إدارة شجرة الحسابات', section: 'accounting', sensitive: true },
  { id: 'acc.vouchers', nameAr: 'سندات قبض وصرف', section: 'accounting' },
  { id: 'trs.payment.approve', nameAr: 'اعتماد خروج نقدية (سند صرف / تحويل خزائن / تسوية درج)', section: 'accounting', sensitive: true },
  { id: 'acc.fiscal.close', nameAr: 'إقفال السنة المالية', section: 'accounting', sensitive: true },
  // التقارير
  { id: 'rep.letters', nameAr: 'عرض وإدارة الخطابات الرسمية', section: 'reports', sensitive: true },
  { id: 'rep.sales', nameAr: 'تقارير المبيعات', section: 'reports' },
  { id: 'rep.fleet', nameAr: 'تقارير الأسطول ومراكز تكلفة السيارات', section: 'reports' },
  { id: 'rep.profit', nameAr: 'تقارير الربحية', section: 'reports', sensitive: true },
  { id: 'rep.financial', nameAr: 'القوائم المالية', section: 'reports', sensitive: true },
  // الإعدادات
  { id: 'set.general', nameAr: 'الإعدادات العامة', section: 'settings', sensitive: true },
  { id: 'set.branches', nameAr: 'إدارة الفروع ومقارنة أدائها (مالك/مدير عام)', section: 'settings', sensitive: true },
  { id: 'set.users', nameAr: 'المستخدمون والصلاحيات', section: 'settings', sensitive: true },
  { id: 'set.backup', nameAr: 'النسخ الاحتياطي', section: 'settings', sensitive: true },
  { id: 'set.audit.view', nameAr: 'عرض سجل التدقيق', section: 'settings', sensitive: true },
]

/**
 * مصفوفة CRUD المرئية لفئات الموظفين.
 * كل خلية تشير إلى صلاحية فعلية مستخدمة في التطبيق؛ لا توجد صلاحيات شكلية
 * لا يقرأها الحارس. بعض الوحدات لا تملك عملية معينة بطبيعتها، لذلك تعرض
 * الخلية «غير متاحة» بدلاً من منح صلاحية مضللة (مثل حذف تقرير مالي).
 */
export type CrudOperation = 'create' | 'read' | 'update' | 'delete'

export interface CrudMatrixRow {
  id: string
  nameAr: string
  section: string
  requiredModules?: string[]
  permissions: Record<CrudOperation, string[]>
}

export const CRUD_MATRIX: CrudMatrixRow[] = [
  {
    id: 'sales', nameAr: 'المبيعات والفواتير', section: 'sales', requiredModules: ['pos'],
    permissions: {
      create: ['sales.invoice.create'], read: ['sales.pos.open'], update: ['sales.price.edit'], delete: ['sales.return.create'],
    },
  },
  {
    id: 'inventory', nameAr: 'الأصناف والمخزون', section: 'inventory', requiredModules: ['inventory'],
    permissions: {
      create: ['inv.item.manage'], read: ['inv.view'], update: ['inv.item.manage'], delete: ['inv.item.delete'],
    },
  },
  {
    id: 'purchases', nameAr: 'المشتريات والموردون', section: 'purchases', requiredModules: ['purchases'],
    permissions: {
      create: ['pur.invoice.create'], read: ['pur.invoice.create'], update: ['pur.invoice.edit'], delete: ['pur.return.create'],
    },
  },
  {
    id: 'customers', nameAr: 'العملاء وكشوفهم', section: 'parties',
    permissions: {
      create: ['party.customer.manage'], read: ['party.customer.statement'], update: ['party.customer.manage'], delete: ['party.customer.manage'],
    },
  },
  {
    id: 'employees', nameAr: 'الموظفون والرواتب', section: 'parties',
    permissions: {
      create: ['party.employee.manage'], read: ['party.employee.manage'], update: ['party.employee.manage'], delete: ['party.employee.manage'],
    },
  },
  {
    id: 'suppliers', nameAr: 'الموردون', section: 'purchases', requiredModules: ['purchases'],
    permissions: {
      create: ['pur.supplier.manage'], read: ['pur.supplier.manage'], update: ['pur.supplier.manage'], delete: ['pur.supplier.manage'],
    },
  },
  {
    id: 'accounting', nameAr: 'الحسابات والسندات', section: 'accounting',
    permissions: {
      create: ['acc.vouchers'], read: ['acc.journal.view'], update: ['acc.journal.manual'], delete: ['acc.journal.reverse'],
    },
  },
  {
    id: 'reports', nameAr: 'التقارير', section: 'reports',
    permissions: {
      create: [], read: ['rep.sales'], update: [], delete: [],
    },
  },
  {
    id: 'fleet', nameAr: 'الأسطول ومراكز تكلفة السيارات', section: 'reports', requiredModules: ['logistics', 'cars'],
    permissions: {
      create: ['ops.activity.use'], read: ['rep.fleet'], update: ['ops.activity.use'], delete: [],
    },
  },
  {
    id: 'settings', nameAr: 'المستخدمون والإعدادات', section: 'settings',
    permissions: {
      create: ['set.users'], read: ['set.users'], update: ['set.users'], delete: ['set.users'],
    },
  },
]

/** صفوف CRUD المتاحة للنشاط الحالي — العامة + ما يخص وحدة مفعلة. */
export function crudMatrixForModules(modules: readonly string[]): CrudMatrixRow[] {
  return CRUD_MATRIX.filter((row) => !row.requiredModules || row.requiredModules.some((module) => modules.includes(module)))
}

/* ─── فرض الصلاحيات (البند 4 — صفر تجاوز): خريطة مسار → صلاحية ─── */

/**
 * كل مسار في التطبيق مربوط بصلاحية — من لا يملكها لا يرى الشاشة في الشريط
 * الجانبي ولا يستطيع فتحها بالرابط مباشرة. null = متاح للجميع (حول/الدعم).
 * المطابقة بأطول بادئة (prefix) — المسارات التخصصية تُغطى بمجموعتها.
 */
export const ROUTE_PERMISSIONS: { prefix: string; perm: string | null }[] = [
  { prefix: '/pos', perm: 'sales.pos.open' },
  // نمط POS العالمي: الكاشير يفتح شاشة المرتجع ويجهزه، والتنفيذ يتطلب
  // رقم مشرف سرياً ما لم يملك sales.return.approve (حوار SupervisorPinDialog)
  { prefix: '/sales/returns', perm: 'sales.return.create' },
  { prefix: '/sales/exchange', perm: 'sales.return.create' },
  { prefix: '/sales/shifts', perm: 'sales.shift.close' },
  { prefix: '/sales/price-lists', perm: 'sales.price.edit' },
  // العروض/الباقات تسعير إداري مثل قوائم الأسعار — نفس صلاحية تعديل الأسعار
  { prefix: '/sales/promotions', perm: 'sales.price.edit' },
  { prefix: '/sales', perm: 'sales.invoice.create' },
  { prefix: '/inventory/transfers', perm: 'inv.transfer' },
  { prefix: '/inventory/counting', perm: 'inv.count' },
  { prefix: '/inventory/wastage', perm: 'inv.adjust' },
  { prefix: '/inventory/consumption', perm: 'inv.adjust' },
  { prefix: '/inventory/barcode-center', perm: 'inv.view' },
  { prefix: '/inventory/scale', perm: 'inv.item.manage' },
  { prefix: '/inventory', perm: 'inv.view' },
  { prefix: '/purchases/returns', perm: 'pur.return.create' },
  { prefix: '/purchases/suppliers', perm: 'pur.supplier.manage' },
  { prefix: '/purchases', perm: 'pur.invoice.create' },
  { prefix: '/parties/employees', perm: 'party.employee.manage' },
  { prefix: '/parties/payroll', perm: 'party.employee.manage' },
  { prefix: '/parties/employee-advances', perm: 'party.employee.manage' },
  { prefix: '/parties/employee-deductions', perm: 'party.employee.manage' },
  { prefix: '/parties/employee-commissions', perm: 'party.employee.manage' },
  { prefix: '/parties/custody', perm: 'party.employee.manage' },
  // شؤون الموظفين (حضور/بصمة/إجازات/ورديات/تقارير) — نفس صلاحية إدارة الموظفين
  { prefix: '/hr', perm: 'party.employee.manage' },
  { prefix: '/parties', perm: 'party.customer.manage' },
  // شاشات النشاط التخصصي (صيانة/رحلات/معمل/عيادة/مقاولات/سيارات/محافظ/تأجير)
  { prefix: '/maintenance', perm: 'ops.activity.use' },
  { prefix: '/laundry', perm: 'ops.activity.use' },
  { prefix: '/bookings', perm: 'ops.activity.use' },
  { prefix: '/wallets', perm: 'ops.activity.use' },
  { prefix: '/rental', perm: 'ops.activity.use' },
  { prefix: '/logistics/fleet', perm: 'rep.fleet' },
  { prefix: '/logistics', perm: 'ops.activity.use' },
  { prefix: '/lab', perm: 'ops.activity.use' },
  { prefix: '/contracting/quotations', perm: 'sales.quotation.manage' },
  { prefix: '/sales/delivery-notes', perm: 'sales.delivery-note.manage' },
  { prefix: '/contracting', perm: 'ops.activity.use' },
  { prefix: '/clinic', perm: 'ops.activity.use' },
  { prefix: '/cars', perm: 'ops.activity.use' },
  { prefix: '/realestate', perm: 'ops.activity.use' },
  // وحدة تقارير المطعم (عائلة /restaurant مستقلة كسائر وحدات التقارير)
  { prefix: '/restaurant', perm: 'ops.activity.use' },
  { prefix: '/accounting/coa', perm: 'acc.coa.manage' },
  { prefix: '/accounting/opening-balances', perm: 'acc.coa.manage' },
  { prefix: '/accounting/assets', perm: 'acc.coa.manage' },
  { prefix: '/accounting/journal', perm: 'acc.journal.view' },
  { prefix: '/accounting/trial-balance', perm: 'acc.journal.view' },
  { prefix: '/accounting', perm: 'acc.vouchers' },
  { prefix: '/branches', perm: 'set.branches' },
  { prefix: '/reports/letters', perm: 'rep.letters' },
  { prefix: '/reports/statements', perm: 'party.customer.statement' },
  { prefix: '/reports', perm: 'rep.sales' },
  { prefix: '/settings/permissions', perm: 'set.users' },
  { prefix: '/settings/audit', perm: 'set.audit.view' },
  { prefix: '/settings/backup', perm: 'set.backup' },
  { prefix: '/settings/lan', perm: 'set.backup' }, // شبكة المحل: دور الجهاز (مضيف/عميل) — للمالك فقط
  { prefix: '/settings/sync', perm: 'set.backup' },
  { prefix: '/settings/profile', perm: null }, // «حسابي» — كل مستخدم يدير ملفه بنفسه
  { prefix: '/settings/about', perm: null }, // حول التطبيق — للجميع
  { prefix: '/settings/guides', perm: null }, // الشروحات — للجميع (تعليم كل مستخدم)
  { prefix: '/settings/support', perm: null }, // الدعم — للجميع
  { prefix: '/settings/issues', perm: null }, // الإبلاغ عن مشكلة — للجميع
  { prefix: '/settings', perm: 'set.general' },
  { prefix: '/', perm: null }, // لوحة المعلومات — للجميع
]

/** الصلاحية المطلوبة لمسار — مطابقة بأطول بادئة */
export function permissionForPath(path: string): string | null {
  const hit = ROUTE_PERMISSIONS
    .filter((r) => path === r.prefix || path.startsWith(r.prefix === '/' ? '/' : r.prefix + '/') || path.startsWith(r.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0]
  return hit ? hit.perm : null
}

/**
 * الصلاحيات الفعالة لمستخدم (البند 4 — لكل دور أو لكل موظف):
 * (صلاحيات الدور ∪ الممنوح فردياً) − المحجوب فردياً. المالك = الكل دائماً.
 * user=null هو المالك الافتراضي على الجهاز.
 */
/** وصف دور مخصص أنشأه المالك (نمط Square «Create permission set» / Toast custom jobs) */
export interface CustomRoleDef {
  id: string // custom_1, custom_2 …
  nameAr: string
}

/**
 * دمج تعديلات الأدوار المحفوظة مع الافتراضيات — دور المالك لا يتأثر أبداً.
 * customRoles (اختياري): أدوار أنشأها المالك بنفسه — صلاحياتها تعيش في overrides
 * بنفس آلية أدوار النظام، فكل مسارات التقييم (الدخول/القائمة/الاعتماد) تعمل تلقائياً.
 */
export function rolesWithOverrides(
  overrides: Record<string, string[]>,
  customRoles: readonly CustomRoleDef[] = [],
  activityId?: string | null,
): Role[] {
  const activityExtras = activityId ? (ACTIVITY_ROLES[activityId] ?? []) : []
  const base = [...DEFAULT_ROLES, ...activityExtras].map((r) => {
    if (r.isOwner) return r // محمي بنيوياً
    const o = overrides[r.id]
    return o ? { ...r, permissions: o } : r
  })
  const custom: Role[] = customRoles.map((c) => ({
    id: c.id, nameAr: c.nameAr, isSystem: false,
    permissions: overrides[c.id] ?? [],
  }))
  return [...base, ...custom]
}

/**
 * الأدوار المعروضة في شاشة الصلاحيات وقوائم الاختيار (أمر المالك):
 * دور مربوط بوحدة غير مفعلة (كاشير بلا pos) يختفي من العرض —
 * لكن تقييم صلاحيات مستخدم قديم معيّن عليه يظل يعمل (rolesWithOverrides كاملة).
 */
export function visibleRolesForModules(roles: readonly Role[], modules: readonly string[]): Role[] {
  return roles.filter((r) => !r.requiredModule || modules.includes(r.requiredModule))
}

export function effectivePermissionsFor(
  user: { roleId: string; extraPerms?: string[]; deniedPerms?: string[] } | null,
  roles: readonly Role[],
): Set<string> {
  if (user === null) return new Set(PERMISSIONS.map((p) => p.id)) // المالك الافتراضي
  const role = roles.find((r) => r.id === user.roleId)
  if (role?.isOwner) return new Set(PERMISSIONS.map((p) => p.id)) // دور المالك محمي — الكل
  const set = new Set(role?.permissions ?? [])
  for (const p of user.extraPerms ?? []) set.add(p)
  for (const p of user.deniedPerms ?? []) set.delete(p)
  return set
}

/** هل يستطيع فتح هذا المسار؟ */
export function canAccessPath(path: string, perms: Set<string>): boolean {
  const need = permissionForPath(path)
  return need === null || perms.has(need)
}

export interface Role {
  id: string
  nameAr: string
  isSystem: boolean // أدوار النظام الجاهزة
  isOwner?: boolean // دور المالك المحمي بنيوياً
  permissions: string[] // معرّفات الصلاحيات
  /** الدور يظهر فقط إن كانت هذه الوحدة مفعلة (كاشير بلا وحدة pos لا معنى له) */
  requiredModule?: string
}

const ALL = PERMISSIONS.map((p) => p.id)

/** الأدوار الجاهزة (وثيقة التصميم — القرار 12) */
export const DEFAULT_ROLES: Role[] = [
  { id: 'owner', nameAr: 'المالك', isSystem: true, isOwner: true, permissions: ALL },
  {
    /* أمين المخزن (v1.0.24): كل نشاط صار له أصناف ومخازن، فالدور يظهر لكل من فعّل
       المخزون (لا يُكتب في ٢٩ موضعاً) — مثل «كاشير» مع pos تماماً */
    id: 'warehouse_keeper', nameAr: 'أمين مخزن', isSystem: true, requiredModule: 'inventory',
    permissions: ['inv.view', 'inv.item.manage', 'inv.transfer', 'inv.count'],
  },
  {
    id: 'cashier', nameAr: 'كاشير', isSystem: true, requiredModule: 'pos',
    // يفتح شاشة المرتجع ويجهزه — التنفيذ برقم مشرف سري (sales.return.approve ليست له)
    permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.return.create', 'sales.shift.close', 'inv.view'],
  },
  {
    id: 'senior_seller', nameAr: 'بائع أول', isSystem: true, requiredModule: 'pos',
    permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.discount.grant', 'sales.return.create', 'sales.shift.close',
      'inv.view', 'inv.item.manage', 'inv.count', 'party.customer.manage', 'party.customer.statement',
      'ops.activity.use',
    ],
  },
  {
    id: 'branch_manager', nameAr: 'مدير فرع', isSystem: true, requiredModule: 'pos',
    permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.price.edit', 'sales.discount.grant',
      'sales.return.create', 'sales.return.approve', 'sales.expiry.override', 'sales.void.override', 'sales.shift.close',
      'inv.view', 'inv.cost.view', 'inv.item.manage', 'inv.adjust', 'inv.transfer', 'inv.count',
      'pur.invoice.create', 'pur.return.create', 'pur.supplier.manage',
      'party.customer.manage', 'party.customer.statement',
      'rep.sales', 'rep.profit', 'acc.vouchers', 'ops.activity.use',
    ],
  },
  {
    id: 'accountant', nameAr: 'محاسب', isSystem: true,
    permissions: [
      'inv.view', 'inv.cost.view',
      'party.customer.statement', 'party.payroll',
      'acc.journal.view', 'acc.journal.manual', 'acc.journal.reverse', 'acc.coa.manage',
      'acc.vouchers', 'acc.fiscal.close',
      'rep.sales', 'rep.profit', 'rep.financial',
      // المحاسب الذي ينفذ سياقاً يحتاج وردية يستطيع فتحها من شاشة الورديات
      'sales.shift.close',
    ],
  },
]

/* ─── أدوار جاهزة حسب النشاط (طلب المالك) ───
 * «كاشير وبائع أول» لا يناسبان عيادة أو مقاولات — كل نشاط تخصصي يضيف
 * أدواره العالمية فوق الأدوار العامة (المالك/المحاسب يظلان مشتركين).
 * المرجعية: أدوار برامج المقاولات (مدير مشاريع/مهندس موقع)، العيادات
 * (طبيب/استقبال)، المعامل (فني/استقبال)، العقارات (مدير أملاك/وسيط)…
 */
export const ACTIVITY_ROLES: Record<string, Role[]> = {
  contracting: [
    {
      id: 'project_manager', nameAr: 'مدير مشاريع', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.cost.view', 'inv.transfer', 'inv.count',
        'pur.invoice.create', 'pur.supplier.manage',
        'party.customer.manage', 'party.customer.statement',
        'rep.sales', 'rep.profit', 'acc.vouchers',
      ],
    },
    {
      id: 'site_engineer', nameAr: 'مهندس موقع', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.count', 'inv.transfer'],
    },
  ],
  clinic: [
    {
      id: 'doctor', nameAr: 'طبيب', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'party.customer.statement', 'rep.sales'],
    },
    {
      id: 'clinic_reception', nameAr: 'استقبال العيادة', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'acc.vouchers'],
    },
  ],
  lab: [
    {
      // مراجعة العزل: كانت له inv.view لكن المعمل بلا وحدة مخزون أصلاً — صلاحية ميتة أزيلت
      id: 'lab_technician', nameAr: 'فني معمل', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use'],
    },
    {
      id: 'lab_reception', nameAr: 'استقبال المعمل', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'acc.vouchers'],
    },
  ],
  realestate: [
    {
      id: 'property_manager', nameAr: 'مدير أملاك', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'party.customer.statement',
        'acc.vouchers', 'rep.sales',
      ],
    },
    {
      id: 'realestate_agent', nameAr: 'وسيط عقاري', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage'],
    },
  ],
  logistics: [
    {
      id: 'fleet_coordinator', nameAr: 'منسق أسطول ورحلات', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'party.customer.statement', 'acc.vouchers', 'rep.sales', 'rep.fleet'],
    },
  ],
  cars: [
    {
      id: 'showroom_seller', nameAr: 'بائع معرض', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'party.customer.statement', 'rep.sales'],
    },
  ],
  equipment_rental: [
    {
      id: 'rental_officer', nameAr: 'مسؤول تأجير', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage', 'party.customer.statement', 'acc.vouchers'],
    },
  ],
  laundry: [
    {
      id: 'laundry_operator', nameAr: 'موظف استلام وتسليم', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'party.customer.manage'],
    },
  ],
  mobile: [
    {
      id: 'technician', nameAr: 'فني صيانة', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'party.customer.manage'],
    },
  ],
  restaurant: [
    {
      id: 'kitchen_manager', nameAr: 'مسؤول مطبخ وإنتاج', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.count', 'inv.item.manage'],
    },
  ],
  // ─── أدوار الأنشطة المضافة (سد فجوة «لكل نشاط أدواره») ───
  pharmacy: [
    {
      // الصيدلي المسؤول — نمط برامج الصيدليات: يدير الأصناف والصلاحيات دون رؤية التكلفة
      id: 'pharmacist', nameAr: 'صيدلي', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.return.create', 'sales.shift.close', 'inv.view', 'inv.item.manage', 'inv.count', 'party.customer.manage'],
    },
  ],
  butcher: [
    {
      id: 'butcher_master', nameAr: 'معلم جزارة (تقطيع وتجهيز)', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.count', 'inv.item.manage'],
    },
    {
      // الجزّار الكامل (قرار 2026-12-15): سير عمل محل الجزارة شراء ذبيحة ← تقطيع ← بيع بالوزن.
      // كان يُنفَّذ عمليًا بدور cashier + استثناءين يدويين (pur.invoice.create, inv.adjust) —
      // فصار دورًا نظاميًا صريحًا، والدور cashier لم يُمسّ.
      id: 'butcher', nameAr: 'جزّار (شراء وتقطيع وبيع)', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.return.create', 'sales.shift.close',
        'inv.view', 'inv.item.manage', 'inv.count', 'inv.adjust',
        'pur.invoice.create',
        'ops.activity.use',
      ],
    },
  ],
  dates: [
    {
      id: 'sorting_supervisor', nameAr: 'مشرف فرز وتعبئة', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.count', 'inv.item.manage'],
    },
  ],
  salon: [
    {
      // الحلاق/الخبيرة — يسجل خدماته فقط، الخصومات بموافقة
      id: 'stylist', nameAr: 'حلاق / خبيرة تجميل', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.shift.close', 'party.customer.manage'],
    },
  ],
  bakery: [
    {
      id: 'baker', nameAr: 'خباز (إنتاج يومي)', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.count', 'inv.item.manage'],
    },
  ],
  trading: [
    {
      // مندوب مبيعات الجملة — نمط SAP B1/دفترة توزيع: فواتير وعملاء وتحصيل، بلا أسعار خاصة
      id: 'sales_rep', nameAr: 'مندوب مبيعات', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.invoice.create', 'sales.return.create', 'inv.view', 'party.customer.manage', 'party.customer.statement', 'acc.vouchers'],
    },
  ],
  manufacturing: [
    {
      // مسؤول الإنتاج — نمط Katana/MRPeasy: أوامر إنتاج وجرد بلا مبيعات
      id: 'production_manager', nameAr: 'مسؤول إنتاج', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'ops.activity.use', 'inv.view', 'inv.cost.view', 'inv.item.manage', 'inv.count', 'inv.transfer'],
    },
  ],
  services: [
    {
      // منسق خدمات — فواتير وعملاء ومقبوضات (نمط FreshBooks staff)
      id: 'service_coordinator', nameAr: 'منسق خدمات', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.invoice.create', 'party.customer.manage', 'party.customer.statement', 'acc.vouchers'],
    },
  ],
  building_materials: [
    {
      id: 'sales_rep', nameAr: 'مندوب مبيعات وتوصيل', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.invoice.create', 'sales.return.create', 'inv.view', 'party.customer.manage', 'party.customer.statement', 'acc.vouchers'],
    },
  ],
  grocery: [
    {
      /* مدير أقسام: يضبط البطاقات والأسعار والجرد ويطبع ملصقات الأقسام — بلا صلاحيات مالية */
      id: 'grocery_section_manager', nameAr: 'مسؤول أقسام البقالة', isSystem: true,
      permissions: ['sales.pos.open', 'sales.invoice.create', 'sales.return.create', 'ops.activity.use', 'inv.view', 'inv.item.manage', 'inv.count', 'inv.transfer', 'party.customer.manage'],
    },
    {
      /* مسؤول الميزان: يبرمج PLU ويطبع الملصقات ويجرد — ولا يبيع ولا يرى التكلفة */
      id: 'grocery_scale_clerk', nameAr: 'مسؤول الميزان والملصقات', isSystem: true,
      permissions: ['inv.view', 'inv.item.manage', 'inv.count'],
    },
  ],
  jewelry: [
    {
      // صايغ أول — يسعّر بحسب جرام اليوم لكن التكلفة والخصومات للمالك
      id: 'goldsmith', nameAr: 'صايغ أول', isSystem: true,
      permissions: ['sales.quotation.manage', 'sales.delivery-note.manage', 'sales.pos.open', 'sales.invoice.create', 'sales.shift.close', 'ops.activity.use', 'inv.view', 'party.customer.manage'],
    },
  ],
}
