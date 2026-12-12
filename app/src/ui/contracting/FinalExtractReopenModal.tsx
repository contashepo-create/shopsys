import { useMemo, useRef, useState } from 'react'
import { useDataStore } from '../../data/repo.ts'
import { todayLocalIso } from '../../core/time.ts'
import { Btn, Field, inputCls, Modal, useToast } from '../components/ui.tsx'
import { DocOutcome } from '../components/DocSection.tsx'

/**
 * 1.0.85 (د5) — إعادة فتح الختامي: مستند إداري مؤرَّخ بتاريخ قراره الفعلي.
 * المستخلص الختامي وقيدة وأثره في الدفتر لا تتغير؛ بعده تُقبل أوامر التغيير
 * والبنود والمستخلصات حتى ختامي جديد يُعيد الإقفال. خلف علم معطّل افتراضيًا.
 */
export function FinalExtractReopenModal({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const data = useDataStore()
  const toast = useToast()
  const project = data.projects.find((row) => row.id === projectId) ?? null
  const preview = useMemo(() => (project ? data.getFinalReopenPreview(projectId) : null), [data, project, projectId])
  const [reason, setReason] = useState('')
  const [evidence, setEvidence] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const close = () => { if (!pending.current) onClose() }

  const submit = async () => {
    if (!project || pending.current) return
    pending.current = true; setSaving(true)
    try {
      const doc = data.reopenFinalExtract({ projectId, reason, evidenceReference: evidence, confirmed })
      toast.show(`صدر مستند إعادة الفتح ${doc.number} — الختامي الأصلي وقيده كما هما`)
      onClose()
    } catch (error) {
      toast.show(error instanceof Error ? error.message : 'تعذرت إعادة فتح الختامي', 'error')
    } finally { pending.current = false; setSaving(false) }
  }

  if (!project || !preview) return <Modal open onClose={onClose} title="إعادة فتح الختامي"><p role="alert">لم يعد المشروع متاحًا — أغلق النافذة وراجع البيانات.</p></Modal>
  const final = preview.lock.finalExtract
  const reopen = preview.lock.reopen
  const missing = !reason.trim() || !evidence.trim()

  return (
    <Modal open onClose={close} title={`إعادة فتح الختامي — ${project.nameAr}`} subtitle="مستند إداري بتاريخ قراره الفعلي: المستخلص الختامي وقيدة وأثره في الدفتر لا تتغير، وبعده تُقبل أوامر التغيير والبنود والمستخلصات حتى ختامي جديد يُعيد الإقفال.">
      <div className="space-y-4 text-sm" data-final-reopen>
        <div className={`rounded-xl border p-3 text-[13px] ${reopen ? 'bg-amber-500/5 border-amber-500/30 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/5 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'}`} role="status">
          {reopen
            ? <><b>الختامي مُعاد فتحه</b> بمستند {reopen.number} بتاريخ {reopen.date} — أعده {reopen.approvedBy} ({reopen.reason} · {reopen.evidenceReference}). لإعادة الإقفال: أصدر أوامر التغيير والمستخلصات اللازمة ثم <b>مستخلصًا ختاميًا جديدًا</b> بتاريخه الفعلي.</>
            : <><b>الختامي {final?.extractNumber ?? '—'} بتاريخ {final?.date?.slice(0, 10) ?? '—'}</b> يقفل تعديلات العقد — إعادة الفتح ترفع هذا القفل بمستند مؤرَّخ ولا تمسّ المستخلص أو قيده.</>}
        </div>

        {!preview.flagEnabled && (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[12.5px] text-amber-700 dark:text-amber-300" role="alert">
            الميزة التجريبية «إعادة فتح الختامي» معطّلة في هذا الجهاز (قرار د5: تُختبر على جهازين فعليين قبل النشر). يفعّلها المالك من الإعدادات العامة.
          </p>
        )}

        {preview.blockers.length > 0 && (
          <ul role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-[12.5px] text-rose-700 dark:text-rose-300 list-disc list-inside space-y-1">
            {preview.blockers.map((message) => <li key={message}>{message}</li>)}
          </ul>
        )}

        {!reopen && (
          <>
            <Field label="تاريخ قرار إعادة الفتح" hint="تاريخ القرار الفعلي (اليوم) — لا يُؤرَّخ بأثر رجعي، ومنه تُؤرَّخ المستندات اللاحقة">
              <input aria-label="تاريخ إعادة الفتح" type="date" value={todayLocalIso()} readOnly className={`${inputCls} opacity-70`} />
            </Field>
            <Field label="سبب إعادة الفتح" hint="ما الذي تغيّر في العقد أو نطاقه بعد الختامي">
              <textarea aria-label="سبب إعادة الفتح" rows={2} disabled={saving} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="مثال: أمر تغيير إضافي من الجهة بعد إصدار الختامي" />
            </Field>
            <Field label="مرجع المستند المبرِّر" hint="رقم أمر التغيير / المحضر / خطاب الجهة">
              <input aria-label="مرجع المستند المبرر" disabled={saving} value={evidence} onChange={(e) => setEvidence(e.target.value)} className={inputCls} placeholder="CO-0003 · محضر 12/3" />
            </Field>
            <label className="flex items-start gap-2 text-[12.5px]">
              <input type="checkbox" aria-label="إقرار أثر إعادة الفتح" disabled={saving} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1" />
              <span>أقرّ أن الختامي الأصلي وقيده سيبقيان كما هما، وأن أوامر التغيير والبنود والمستخلصات ستُقبل بعده حتى يُصدر ختامي جديد بتاريخه الفعلي.</span>
            </label>
          </>
        )}

        <DocOutcome>الأثر: <b>لا قيد</b> لإعادة الفتح نفسها — مستند إداري مؤرَّخ يُثبَّت في سجل التدقيق برقمه وسببه ومرجعه. الأثر المحاسبي يأتي من المستندات اللاحقة فقط (أوامر تغيير · مستخلصات · ختامي جديد) بتواريخها الفعلية.</DocOutcome>

        <div className="flex flex-wrap justify-end gap-2">
          <Btn variant="ghost" disabled={saving} onClick={close}>إغلاق</Btn>
          {!reopen && <Btn data-final-reopen-submit disabled={saving || missing || !confirmed || preview.blockers.length > 0} onClick={() => void submit()}>إصدار مستند إعادة الفتح</Btn>}
        </div>
      </div>
    </Modal>
  )
}
