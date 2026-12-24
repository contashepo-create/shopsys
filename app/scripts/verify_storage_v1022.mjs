/**
 * بوابة التخزين والنسخ الاحتياطي (v1.0.22) — فحوص بنيوية على الكود الحقيقي،
 * لأن Electron لا يعمل داخل بيئة الاختبار. المنطق الخالص مختبر في
 * tests/storage_policy_v1022.test.ts.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(root, rel), 'utf8')
const main = read('desktop/main.ts')
const preload = read('desktop/preload.ts')
const bridge = read('src/data/desktopBridge.ts')
const lock = read('src/ui/LockScreen.tsx')
const about = read('src/ui/pages/AboutPage.tsx')
const lifecycle = read('desktop/updateLifecycle.ts')

let failures = 0
const check = (name, cond) => {
  if (cond) console.log(`✓ ${name}`)
  else { failures++; console.log(`❌ ${name}`) }
}

check('النسخ الساعية: 24 نسخة كل ساعة (يوم واحد) — من storagePolicy', /hourly:\s*\{\s*keep:\s*24,\s*ms:\s*60 \* 60 \* 1000\s*\}/.test(read('desktop/storagePolicy.ts')))
check('النسخ الساعية تُكتب في المكان الافتراضي userData/backups دائماً', /join\(app\.getPath\('userData'\), 'backups', kind\)/.test(main))
check('rotateBackups يستقبل القاعدة صراحة', /async function rotateBackups\(target: ShopsysDatabase \| null = database, parentSignal\?: AbortSignal\)/.test(main))
check('before-quit يمرّر القاعدة وإشارة إلغاء تعاوني للنسخة', /backup: async \(signal\) => \{[\s\S]{0,100}backupJobs\.waitForIdle\(signal\)[\s\S]{0,100}rotateBackups\(closing, signal\)/.test(main) && !/void rotateBackups\(\)\s*\n\s*\.catch/.test(main))
check('النسخة الخام غير المثبتة لا تؤجل المحاولة التالية', /if \(!result\.ok\) \{[\s\S]*?continue\s*\}[\s\S]{0,180}target\.setMeta\(lastKey/.test(main))
const fileBackupBody = main.slice(main.indexOf('async function backupDatabaseFile('), main.indexOf('/* ── v1.0.9:', main.indexOf('async function backupDatabaseFile(')))
check('النسخ اليدوية والتلقائية تتوقف تعاونياً قبل النشر أو التقليم عند الإغلاق', /backupJobs\.run\(undefined, async signal/.test(fileBackupBody) && /createRetentionCheckedBackup\([\s\S]*?, signal\)/.test(fileBackupBody) && /signal\.throwIfAborted\(\)[\s\S]*?افحص خطتي/.test(fileBackupBody) && /backupJobs\.cancelAll\(\)/.test(main))
check('نسخة قبل التحديث تُؤخذ فور اكتمال التنزيل', /state\.status === 'downloaded'[\s\S]{0,400}backupBeforeUpdate\(state\.version\)/.test(main))
check('نسخة ما قبل التحديث في backups/pre-update', /join\(app\.getPath\('userData'\), 'backups', 'pre-update'\)/.test(main))
check('التثبيت ينتظر نسخة ما قبل التحديث ويرفض بلا نسخة', /await installSilentUpdate/.test(main) && /if \(!backed\) throw new Error\('تعذّرت النسخة الاحتياطية قبل التحديث/.test(main))
check('التثبيت صامت ويعيد التشغيل تلقائياً (quitAndInstall(true, true))', /await requestSilentInstall\(autoUpdater\)/.test(main) && /updater\.quitAndInstall\(true, true\)/.test(read('desktop/updateLifecycle.ts')))
check('مؤشر المكان المخصص يُرآى في المكان الافتراضي وبجوار القاعدة', /locationPointerMirrorsAt/.test(read('desktop/dbLocation.ts')) && /'backups', 'db-location\.json'/.test(read('desktop/dbLocation.ts')) && /writeDbLocationAt\(/.test(read('desktop/dbLocation.ts')))
check('استعادة المؤشر من المرآة عند فقدانه', /export function restoreLocationPointerAt/.test(read('desktop/dbLocation.ts')) && /restoreLocationPointerIfMissing\(\)\s*\n\s*await recoverDatabaseSilently\(\)\s*\n\s*await resolveMissingLocation/.test(main))
check('لا فتح صامت لقاعدة فارغة: مكان مفقود أو ملف اختفى ⇒ سؤال المستخدم', /resolveMissingLocation/.test(main) && /file-missing|folder-missing/.test(read('desktop/storagePolicy.ts')))
check('خيار «المكان الافتراضي مؤقتاً» (الفارغ) أُزيل', !/المكان الافتراضي مؤقتاً/.test(main) && !/useDefaultDbForSession/.test(main))
check('اكتشاف البيانات السابقة عند أول تشغيل قبل أي معالج', /await offerExistingData\(\)/.test(main) && /Tahakom\\\\+shopsys\.db/.test(main))
check('القاعدة الحيّة المكتشفة تُعتمد في مكانها (لا نسخ)', /adoptExistingData[\s\S]{0,200}kind === 'live'/.test(main))
check('تاريخ فتح المكان المخصص يُسجَّل لكشف اختفاء الملف', /customDbOpenedAt: new Date\(\)\.toISOString\(\)/.test(main))
check('shieldDamagedDatabase يسترد من كل الأجيال (ساعي/قبل التحديث)', /recoveryBackupDirs/.test(main) && /'hourly', 'pre-update'/.test(read('desktop/databaseSafety.ts')))
check('مفتاح التوافق القديم اختياري للنصوص، واللقطة القديمة غير المطابقة توقف فتح القاعدة', main.includes('loadLegacySnapshotKey') && main.includes('return Buffer.alloc(0)') && main.includes('DatabaseKeyMismatchError') && main.includes('deviceEncryptionKey.length === 32'))
check('تصدير SQLite كامل بحوار حفظ (database:exportCopy)', /ipcMain\.handle\('database:exportCopy'/.test(main) && /const exportDatabase = database/.test(main) && /backupJobs\.run\(undefined,[\s\S]*?copyOpenDatabaseSafely\(exportDatabase\.raw, result\.filePath!\)/.test(main))
check('preload يعرض exportCopy', /exportCopy: \(\) => ipcRenderer\.invoke\('database:exportCopy'\)/.test(preload))
check('عقد الجسر يصف exportCopy', /exportCopy\(\): Promise/.test(bridge))
check('شاشة القفل تعرض Excel شاملاً وSQLite', /exportExcel/.test(lock) && /exportSqlite/.test(lock) && /قاعدة SQLite \(\.db\)/.test(lock))
check('التحديث صامت في العملية الرئيسية مع زر فحص يدوي سريع في الواجهة', /DesktopUpdater/.test(about) && preload.includes('shopsysUpdater') && main.includes('autoUpdater.autoDownload = true') && main.includes('autoUpdater.autoInstallOnAppQuit = false'))
check('رفض checkForUpdates يُلتقط وتُعاد المحاولة بصمت حتى عند تعذر الشبكة', main.includes('scheduleUpdateRetry(autoUpdater)') && main.includes('UPDATE_CHECK_INTERVAL_MS') && lifecycle.includes('updateCheckRetryDelay') && lifecycle.includes('Promise.resolve(check()).then(succeed, report)'))
check('غياب app-update.yml يستخدم إعداد GitHub احتياطياً معروفاً', main.includes("join(process.resourcesPath, 'app-update.yml')") && main.includes("repo: 'tahakam-releases'") && main.includes('autoUpdater.setFeedURL'))
const keyRecoveryTs = read('desktop/keyRecovery.ts')
const keyStoreTs = read('desktop/deviceKeyStore.ts')
const desktopKeyUi = read('src/ui/components/DesktopKeyRecovery.tsx')
const backupPage = read('src/ui/pages/BackupPage.tsx')
const appTsx = read('src/App.tsx')
check('مفتاح الاسترداد: PBKDF2 بـ600000 تكرار + AES-256-GCM مع ترويسة مربوطة AAD', /KEY_RECOVERY_ITERATIONS = 600_000/.test(keyRecoveryTs) && /aes-256-gcm/.test(keyRecoveryTs) && /setAAD\(/.test(keyRecoveryTs))
check('مفتاح الاسترداد: تكرارات أقل من الحد مرفوضة (منع خفض القوة)', /KEY_RECOVERY_MIN_ITERATIONS/.test(keyRecoveryTs) && /iterations < KEY_RECOVERY_MIN_ITERATIONS/.test(keyRecoveryTs))
check('الاستيراد يحتفظ بالنسخة الحالية ولا يحذفها (replaced-)', /\.replaced-/.test(keyStoreTs) && /storeRecoveredDeviceKey/.test(keyStoreTs))
check('الاستيراد لا يكتب مفتاحاً صريحاً على القرص', !/storeRecoveredDeviceKey[\s\S]{0,900}writePlaintextKey/.test(keyStoreTs))
check('IPC مفتاح الاسترداد: status/export/import مسجلة في main', /keyRecovery:status/.test(main) && /keyRecovery:export/.test(main) && /keyRecovery:import/.test(main))
check('التصدير لا يكشف المفتاح الخام (يُغلَّف فقط)', /wrapDeviceKey\(deviceEncryptionKey, passphrase/.test(main) && !/device:getEncryptionKey[\s\S]{0,10}raw/.test(main))
check('الاستيراد يعيد التشغيل بعد النجاح', /app\.relaunch\(\); app\.exit\(0\)/.test(main))
check('preload يعرض keyRecovery فقط عبر contextBridge', /contextBridge\.exposeInMainWorld\('shopsysDesktop'[\s\S]*?keyRecovery,/.test(preload) && !/window\\.keyRecovery|globalThis\\.keyRecovery/.test(preload))
check('الواجهة لا تستورد node:crypto ولا keyRecovery.ts (تبقى في العملية الرئيسية)', !/from ['"]node:crypto['"]|from ['"][^'"\n]*desktop\/keyRecovery/.test(desktopKeyUi + backupPage + appTsx))
check('شاشة الاسترداد تعرض استيراد مفتاح الاسترداد', /<DesktopKeyRecoveryImport \/>/.test(appTsx))
check('صفحة النسخ على سطح المكتب تستعمل مفتاح الاسترداد بدل سر المتصفح', /desktopKeyRecoveryBridge\(\) \? <DesktopKeyRecoveryCard/.test(backupPage))
check('شاشة البدء تظهر قبل فحص المفتاح وفتح القاعدة وتُغلق عند ظهور الواجهة', /showSplash\(\)/.test(main) && main.indexOf('showSplash()') < main.indexOf('database = await openDatabase()', main.indexOf('void app.whenReady().then(')) && /mainWindow\.once\('ready-to-show'/.test(main) && /closeSplash\(\)/.test(main))
check('النسخ الدوّارة ساعية فقط (يوم واحد) — لا يومي ولا أسبوعي', /ROTATION = \{\s*hourly: \{ keep: 24/.test(read('desktop/storagePolicy.ts')) && !/daily: \{ keep|weekly: \{ keep/.test(read('desktop/storagePolicy.ts')) && !/'daily'|'weekly'/.test(main))
check('شاشة البدء تُظهر تقدّماً فعلياً (نسبة + خطوة) ومهلة أمان', /setSplashProgress\(40, 'فتح قاعدة البيانات/.test(main) && /setTimeout\(\(\) => \{\s*closeSplash\(\)[\s\S]{0,200}?\}, 20_000\)/.test(main))
check('رسالة التحديث تظهر مرة واحدة بعد تغيّر الإصدار (last-run.json)', /writeLastRunVersion\(\)/.test(main) && /last-run\.json/.test(main))
check('يجهّز نسخة عند اكتمال التنزيل ويأخذ نسخة جديدة بعد flush قبل التثبيت', /state\.status === 'downloaded'[\s\S]{0,400}backupBeforeUpdate\(state\.version\)/.test(main) && /flush: flushRenderer/.test(main) && /backupBeforeUpdate\(downloadedUpdateVersion!, signal\)/.test(main))
check('واجهة التحديث اليدوي تشرح النسخة الاحتياطية قبل التثبيت', /تُؤخذ نسخة احتياطية قبل التثبيت/.test(read('src/ui/components/DesktopUpdater.tsx')))
check('الحوار لا يدّعي تراجعاً تلقائياً', !/تراجع تلقائي واستعادة/.test(about))

/* v1.0.22 — استرداد مكان القاعدة وتقوية Electron */
const navPolicy = read('desktop/navigationPolicy.ts')
const indexHtml = read('index.html')
const viteConfig = read('vite.config.ts')
check('النافذة الرئيسية في sandbox (مع contextIsolation وبلا nodeIntegration)', /contextIsolation: true,\s*nodeIntegration: false,\s*\/\*[\s\S]*?\*\/\s*sandbox: true,/.test(main) || /sandbox: true,\s*spellcheck: false/.test(main))
check('لا توجد نافذة بـ sandbox: false في main.ts', !/sandbox: false/.test(main))
check('will-navigate يمنع التنقل خارج صفحة التطبيق', /webContents\.on\('will-navigate'/.test(main) && /isInAppNavigation\(url, APP_INDEX_FILE_URL, devOrigin\)/.test(main) && /event\.preventDefault\(\)/.test(main))
check('setWindowOpenHandler يستعمل قائمة المخططات الموحدة', /isExternalOpenable\(url\)/.test(main))
check('سياسة التنقل منطق خالص قابل للاختبار', /export function isInAppNavigation/.test(navPolicy) && /export function isExternalOpenable/.test(navPolicy))
const cspContent = (indexHtml.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) ?? [])[1] ?? ''
check('CSP في index.html بـ script-src self فقط (بلا unsafe-inline/unsafe-eval)', /default-src 'self'; script-src 'self';/.test(cspContent) && !/script-src[^;]*unsafe-(inline|eval)/.test(cspContent))
check('CSP: object-src none و base-uri self', /object-src 'none'/.test(indexHtml) && /base-uri 'self'/.test(indexHtml))
check('التطوير يزيل CSP (React Refresh وHMR)', /devStripsCsp/.test(viteConfig) && /ctx\.server \? html\.replace\(CSP_META_RE, ''\)/.test(viteConfig))
check('الحوار يطلب الملف عند غياب القاعدة مع دليل تشغيل سابق', /await askForExistingDatabaseIfNeeded\(\)/.test(main) && /shouldAskForExistingDatabase\(\{/.test(main))
check('الحوار يُستدعى بعد offerExistingData وقبل فتح القاعدة', main.indexOf('await offerExistingData()\n  await askForExistingDatabaseIfNeeded()') > 0 && main.indexOf('await askForExistingDatabaseIfNeeded()') < main.indexOf('const { dbPath, isCustom } = resolveDbPath()', main.indexOf('async function openDatabase')))
check('الملف المختار يُفحص بجدول snapshots قبل اعتماده', /probeShopsysDatabase\(file\)/.test(main) && /name = 'snapshots'/.test(read('desktop/dbLocation.ts')))
check('الخيار «إغلاق البرنامج» يُنهي دون قاعدة فارغة صامتة', /choice === 2[\s\S]{0,200}app\.exit\(0\)/.test(main))
check('دليل التشغيل السابق: backups أو last-run.json أو مؤشر المكان', /existsSync\(join\(ud, 'backups'\)\) \|\| existsSync\(join\(ud, 'last-run\.json'\)\) \|\| existsSync\(dbLocationFileAt\(ud\)\)/.test(read('desktop/dbLocation.ts')))
check('المسار النسبي مرفوض عند الكتابة (isAbsoluteDbPath في writeDbLocationAt)', /writeDbLocationAt[\s\S]{0,300}isAbsoluteDbPath\(cfg\.customDbPath\)/.test(read('desktop/dbLocation.ts')))

/* v1.0.22 — حوار الخطأ عند فشل الفتح: اختيار ملف يدوي بعد الفحص، بلا علامة جلسة */
const openDbStart = main.indexOf('async function openDatabase()')
const openDbBody = openDbStart >= 0 ? main.slice(openDbStart, main.indexOf('/* ── الطباعة', openDbStart)) : ''
check('openDatabase يعرض حوار الخطأ بزر اختيار ملف/إظهار القاعدة دون طلب إرسالها', /buttons: \['اختيار ملف القاعدة يدوياً\.\.\.', 'إظهار ملف القاعدة في المجلد', 'إغلاق البرنامج'\]/.test(openDbBody) && /لا تشارك ملف القاعدة/.test(openDbBody))
check('بعد اختيار ملف يدوي يُعاد الفتح من المسار الجديد (حلقة مع حد أقصى)', /for \(let attempt = 1; ; attempt \+= 1\)/.test(openDbBody) && /attempt < 20/.test(openDbBody) && /\bcontinue\b/.test(openDbBody))
check('الملف اليدوي يُفحص قبل الاعتماد (pickValidatedDatabaseFile)', /function pickValidatedDatabaseFile/.test(main) && /probeShopsysDatabase\(file\)/.test(main) && /pickValidatedDatabaseFile\(\)/.test(openDbBody))
check('لا علامة جلسة تُنسي الاختيار (useDefaultDbForSession ممنوعة)', !/useDefaultDbForSession|DefaultDbForSession|sessionDefault/i.test(main))
check('إلغاء الاختيار أو إغلاق الحوار لا يُنشئ قاعدة فارغة (exit عند غير الاختيار)', /app\.exit\(1\)\s*\n\s*throw error/.test(openDbBody))
check('اسم القاعدة الوحيد shopsys.db (لا shopsys.sqlite)', !/shopsys\.sqlite/.test(main) && !/shopsys\.sqlite/.test(read('desktop/dbLocation.ts')))

/* v1.0.22 — تلف بلا نسخة سليمة: لا نقل للملف قبل التأكد، ولا قاعدة فارغة صامتة */
const shieldSrc = read('desktop/dbShield.ts')
check('الدرع يتحقق من نسخة سليمة قبل إعادة تسمية التالف', shieldSrc.indexOf('candidates.some(') > 0 && shieldSrc.indexOf('candidates.some(') < shieldSrc.indexOf('renameSync(dbPath, quarantine)'))
check('الدرع يعيد التالف إلى مكانه إذا فشل كل نسخ الاسترداد', /renameSync\(quarantine, dbPath\)/.test(shieldSrc) && /corrupt-no-backup/.test(shieldSrc))
check('التالف بلا نسخة يوقف الفتح بحوار (لا قاعدة فارغة)', /shield === 'corrupt-no-backup'/.test(main) && /throw new Error\('قاعدة البيانات تالفة ولم يُعثر على نسخة سليمة/.test(main))
check('حوار الخطأ يتيح حفظ/فحص ملف القاعدة محلياً ولا يطلب إرساله', /إظهار ملف القاعدة في المجلد/.test(main) && /shell\.showItemInFolder\(dbPath\)/.test(main) && /لا تشارك ملف القاعدة/.test(main))

console.log(failures ? `\n❌ فشلت ${failures} فحوص` : '\n✅ بوابة التخزين والنسخ v1.0.22 تعمل')
process.exit(failures ? 1 : 0)
