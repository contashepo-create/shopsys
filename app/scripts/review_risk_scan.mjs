/**
 * review_risk_scan.mjs — مسح برمجي شامل لكل سطر في مصادر التطبيق (مراجعة البرنامج ككل، 2026-12-13).
 * ليس بوابة تحقق (لا يُضاف إلى verify:all) بل أداة مراجعة: يمرّ على كل ملف وكل سطر في
 * `src/` و`desktop/` ويصنّف المواضع ذات الخطورة إلى طبقات (أمن · برمجة · محاسبة · صلاحيات)
 * لتراجعها المرحلة المقابلة يدويًا. المخرج: جدول counts + تفاصيل file:line لكل فحص.
 *
 * التشغيل: node scripts/review_risk_scan.mjs [--details=<checkId>] [--json]
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const SRC_ROOTS = ['src', 'desktop']
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'release', '.vite'])
const args = new Set(process.argv.slice(2))
const detailsFor = [...args].find((a) => a.startsWith('--details='))?.slice('--details='.length)

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) { walk(full, out); continue }
    if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(full)
  }
  return out
}
const files = SRC_ROOTS.flatMap((d) => walk(join(root, d))).map((f) => relative(root, f))
const linesOf = Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f), 'utf8').split('\n')]))

const checks = []
const check = (id, layer, title, fileFilter, lineTest, note = '') => checks.push({ id, layer, title, fileFilter, lineTest, note, hits: [] })
const isSrc = (f) => f.startsWith('src/')
const isDesktop = (f) => f.startsWith('desktop/')
const notTest = (f) => !/\.test\.|\.spec\./.test(f)

/* ───────────── أمن ───────────── */
check('S1', 'أمن', 'HTML/JS ديناميكي خطر (innerHTML · eval · Function · document.write)', (f) => isSrc(f) && notTest(f),
  (l) => /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|document\.write\(|\beval\(|new Function\(|setTimeout\(\s*['"`]/.test(l))
check('S2', 'أمن', 'إعدادات Electron مخفِّضة (contextIsolation/nodeIntegration/webSecurity)', (f) => isDesktop(f),
  (l) => /contextIsolation\s*:\s*false|nodeIntegration\s*:\s*true|webSecurity\s*:\s*false|allowRunningInsecureContent\s*:\s*true|sandbox\s*:\s*false/.test(l))
check('S3', 'أمن', 'فتح روابط/ملفات خارجية من سطح المكتب (shell)', (f) => isDesktop(f),
  (l) => /shell\.openExternal\(|shell\.openPath\(|shell\.openUrl\(/.test(l))
check('S4', 'أمن', 'تنفيذ أوامر نظام من سطح المكتب (exec/spawn)', (f) => isDesktop(f),
  (l) => /\b(exec|execSync|spawn|spawnSync|execFileSync|execFile)\s*\(/.test(l))
check('S5', 'أمن', 'SQL بسلاسل متراكبة (احتمال حقن) في desktop', (f) => isDesktop(f),
  (l) => /\.(run|exec|all|get)\(\s*`[^`]*\$\{|\.(run|exec|all|get)\(\s*['"][^'"]*"\s*\+/.test(l))
check('S6', 'أمن', 'أسرار مدمجة محتملة (مفاتيح/رموز طويلة)', (f) => notTest(f) && !/demoDatabase|fixtures/.test(f),
  (l) => /sk-[A-Za-z0-9]{20,}|sk_live_|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(l))
check('S7', 'أمن', 'التنقل وفتح النوافذ في سطح المكتب (يجب أن تكون محظورة/مقيدة)', (f) => isDesktop(f),
  (l) => /setWindowOpenHandler|will-navigate|will-redirect|will-attach-webview|new-window/.test(l))
check('S8', 'أمن', 'سياسة أمن المحتوى CSP', (f) => isDesktop(f) || /index\.html$/.test(f),
  (l) => /Content-Security-Policy|contentSecurityPolicy|script-src/.test(l))
check('S9', 'أمن', 'تخزين بيانات حساسة في localStorage (كلمات مرور/هاشات)', (f) => isSrc(f) && notTest(f),
  (l) => /localStorage\.setItem\([^)]*(pin|password|secret|token)/i.test(l))
check('S10', 'أمن', 'مسارات ملفات من معطيات المنسّق في desktop (تجاوز مسار محتمل)', (f) => isDesktop(f),
  (l) => /(readFile|writeFile|unlink|rename|copyFile|mkdir|existsSync|createWriteStream|createReadStream)\w*\([^)]*\b(args?|payload|data|options)\.\w+/.test(l))

/* ───────────── برمجة ───────────── */
check('P1', 'برمجة', 'تحايل على الأنواع (as any · as never · @ts-ignore)', (f) => isSrc(f) && notTest(f),
  (l) => /\bas any\b|@ts-ignore|@ts-expect-error/.test(l))
check('P2', 'برمجة', 'as never في المصدر (خارج الاختبارات)', (f) => isSrc(f) && notTest(f), (l) => /as never\b/.test(l))
check('P3', 'برمجة', 'التقاط استثناء فارغ (catch {} يبتلع الخطأ)', (f) => (isSrc(f) || isDesktop(f)) && notTest(f),
  (l) => /catch\s*(\(\s*\w*\s*\))?\s*\{\s*\}/.test(l) || /catch\s*\{\s*\/\*\s*\*?\//.test(l))
check('P4', 'برمجة', 'JSON.parse بلا حارس في طبقة البيانات/التخزين', (f) => /src\/data\/|persistentStorage|preWipeBackup|backup/.test(f),
  (l) => /JSON\.parse\(/.test(l))
check('P5', 'برمجة', 'تعطيل قواعد lint', (f) => isSrc(f) && notTest(f), (l) => /eslint-disable/.test(l))
check('P6', 'برمجة', 'console.log في المصدر (تسريب معلومات/ضجيج)', (f) => isSrc(f) && notTest(f), (l) => /console\.log\(/.test(l))
check('P7', 'برمجة', 'setTimeout/Promise غير مAwaited في store (حالة متسابقة محتملة)', (f) => /src\/data\/repo\.ts/.test(f),
  (l) => /void\s+[a-zA-Z_.]+\(/.test(l))

/* ───────────── محاسبة ───────────── */
check('A1', 'محاسبة', 'مواضع إنشاء قيود يومية (sourceType:) — لمراجعة حارس السنة المقفلة والتوازن', (f) => /src\/(data|core)\//.test(f) && notTest(f),
  (l) => /sourceType:\s*['"`]/.test(l) && /JournalEntry|sourceType:/.test(l))
check('A2', 'محاسبة', 'بنّاؤو سطور قيود (يعيدون JournalLine[]) — لمراجعة assertBalanced', (f) => /src\/core\//.test(f) && notTest(f),
  (l) => /\):\s*JournalLine\[\]\s*\{/.test(l))
check('A3', 'محاسبة', 'قيد بتاريخ اليوم في store دون استدعاء حارس سنة مقفلة في الدالة (تقريبي)', (f) => /src\/data\/repo\.ts/.test(f),
  (l) => /now\.slice\(0,\s*10\),\s*$/.test(l) && /date:\s*now\.slice/.test(l))

/* ───────────── صلاحيات ───────────── */
check('C1', 'صلاحيات', 'أفعال المتجر التي تنشر قيودًا (journal: [...state.journal, entry]) — لمراجعة فحص الصلاحية', (f) => /src\/data\/repo\.ts/.test(f),
  (l) => /journal:\s*\[\.\.\.(state|raw|s|scoped)\.journal,\s*entry\]/.test(l))
check('C2', 'صلاحيات', 'استدعاءات فحص الصلاحية في المتجر', (f) => /src\/data\/repo\.ts/.test(f),
  (l) => /assert\w*(Access|Permission)\(|currentUserId != null/.test(l))

for (const c of checks) for (const f of files) {
  if (!c.fileFilter(f)) continue
  linesOf[f].forEach((line, i) => { if (c.lineTest(line)) c.hits.push(`${f}:${i + 1}`) })
}

/* ───────────── تقارير مساعدة للمراحل اليدوية ───────────── */
const ipcHandlers = []
for (const f of files.filter(isDesktop)) linesOf[f].forEach((l, i) => { const m = /ipcMain\.(handle|on)\(\s*['"`]([^'"`]+)['"`]/.exec(l); if (m) ipcHandlers.push({ channel: m[2], at: `${f}:${i + 1}` }) })
const totalLines = files.reduce((n, f) => n + linesOf[f].length, 0)

if (args.has('--json')) {
  console.log(JSON.stringify({ files: files.length, totalLines, ipcHandlers, checks: checks.map(({ id, title, hits }) => ({ id, title, count: hits.length, hits })) }, null, 2))
} else {
  console.log(`الملفات: ${files.length} · الأسطر الممسوحة: ${totalLines}`)
  console.log(`معالجات IPC في desktop: ${ipcHandlers.length}`)
  for (const c of checks) console.log(`${c.id.padEnd(3)} [${c.layer}] ${c.title}: ${c.hits.length}`)
  for (const c of checks) if (c.hits.length) console.log(`  ${c.id}: ${c.hits.slice(0, 6).join(' · ')}${c.hits.length > 6 ? ' …' : ''}`)
  if (detailsFor) { const c = checks.find((x) => x.id === detailsFor); if (c) console.log(c.hits.join('\n')) }
}
export { checks, ipcHandlers }
