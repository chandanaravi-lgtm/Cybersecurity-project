import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, RotateCcw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { findingService, type FindingDetail, type FindingMeta } from '../../services/findings';
import type { ApiError } from '../../services/api';
import { Alert, Panel } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { DECISION_LABELS, REMEDIATION_STATUS, REVIEW_STATUS } from '../../utils/status';

/** Human review (Part A section A6.7.5): the decision is previewed before saving and stored with reviewer and reason. */
export function ReviewPanel({ f, meta, onSaved }: { f: FindingDetail; meta: FindingMeta; onSaved: (f: FindingDetail) => void }) {
  const toast = useToast();
  const online = useOnline();
  const [severity, setSeverity] = useState('');
  const [reason, setReason] = useState('');
  const [comments, setComments] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const verified = f.review_status === 'verified';
  const lastRetest = f.retests[0];
  const canVerify = lastRetest?.outcome === 'PASS' && lastRetest.same_test_version;
  const options = verified ? ['comment'] : meta.decisions.filter((d) => d !== 'verify_retest' || canVerify);
  const defaultDecision = verified ? 'comment' : canVerify ? 'verify_retest' : 'confirm';
  // Start with the right default (no flash of a different decision), and reset when the finding changes.
  const [decision, setDecision] = useState(defaultDecision);
  useEffect(() => { setDecision(defaultDecision); setError(null); }, [f.id, defaultDecision]);
  const needsReason = meta.reason_required.includes(decision);
  const newStatus = { confirm: 'confirmed', modify_severity: 'modified', false_positive: 'false_positive', dismiss: 'dismissed', request_investigation: 'needs_investigation', verify_retest: 'verified' }[decision] ?? f.review_status;
  const ready = (!needsReason || reason.trim()) && (decision !== 'modify_severity' || (severity && severity !== f.severity)) && (decision !== 'comment' || comments.trim());

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const updated = await findingService.review(f.id, { decision, revised_severity: decision === 'modify_severity' ? severity : undefined, reason: reason || undefined, comments: comments || undefined });
      toast('success', `Review saved: ${REVIEW_STATUS[updated.review_status]?.label ?? updated.review_status}.`);
      setReason(''); setComments(''); setSeverity('');
      onSaved(updated);
    } catch (e) { setError(e as ApiError); } finally { setBusy(false); }
  };

  return (
    <Panel title="Human review" description="Your decision is recorded with your identity, the time and your reason. The automated result is never overwritten.">
      <div className="grid gap-3">
        <div>
          <label htmlFor="decision" className="mb-1.5 block text-sm font-medium">Decision</label>
          <select id="decision" className="field" value={decision} onChange={(e) => { setDecision(e.target.value); setError(null); }}>
            {options.map((d) => <option key={d} value={d}>{DECISION_LABELS[d] ?? d}</option>)}
          </select>
        </div>
        {decision === 'modify_severity' && (
          <div>
            <label htmlFor="revised-severity" className="mb-1.5 block text-sm font-medium">Revised severity <span className="text-out-fail">*</span></label>
            <select id="revised-severity" className="field" value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="">Choose…</option>
              {meta.severities.filter((s) => s !== f.severity).map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        )}
        {needsReason && (
          <div>
            <label htmlFor="reason" className="mb-1.5 block text-sm font-medium">Reason <span className="text-out-fail">*</span></label>
            <textarea id="reason" className="field min-h-20 py-2" maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)}
              aria-invalid={error?.fieldError('reason') ? true : undefined} aria-describedby={error?.fieldError('reason') ? 'reason-err' : undefined} />
            {error?.fieldError('reason') && <p id="reason-err" className="mt-1 text-sm text-out-fail">{error.fieldError('reason')}</p>}
          </div>
        )}
        <div>
          <label htmlFor="comments" className="mb-1.5 block text-sm font-medium">Comments {decision === 'comment' ? <span className="text-out-fail">*</span> : <span className="text-fg-subtle">(optional)</span>}</label>
          <textarea id="comments" className="field min-h-20 py-2" maxLength={4000} value={comments} onChange={(e) => setComments(e.target.value)} />
        </div>
        <div className="rounded-lg border border-line bg-ink-850 p-3 text-sm" aria-live="polite">
          <p className="font-medium">Before you save</p>
          <p className="mt-1 text-fg-muted">
            Status: {REVIEW_STATUS[f.review_status]?.label} → <b className="text-fg">{REVIEW_STATUS[newStatus]?.label}</b>
            {decision === 'modify_severity' && severity && <> · Severity: {f.severity} → <b className="text-fg">{severity}</b> (automated {f.auto_severity} is kept)</>}
          </p>
        </div>
        {error && !error.fieldError('reason') && <Alert tone="error">{error.message}</Alert>}
        <Button icon={<CheckCircle2 className="h-4 w-4" />} loading={busy} disabled={!ready || !online} onClick={save}>Save review decision</Button>
      </div>
    </Panel>
  );
}

export function AssignControl({ f, meta, onSaved }: { f: FindingDetail; meta: FindingMeta; onSaved: (f: FindingDetail) => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const admin = user?.role === 'administrator';
  const assign = async (id: number | null) => {
    setBusy(true);
    try { const u = await findingService.assign(f.id, id); toast('success', id ? `Assigned to ${u.assigned_reviewer_name}.` : 'Unassigned.'); onSaved(u); }
    catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-fg-muted">Assigned reviewer: <b className="text-fg">{f.assigned_reviewer_name ?? 'Unassigned'}</b></span>
      {admin ? (
        <select aria-label="Assign reviewer" className="field h-9 w-auto py-0 text-sm" disabled={busy} value={f.assigned_reviewer_id ?? ''}
          onChange={(e) => assign(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Unassigned</option>{meta.reviewers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      ) : f.assigned_reviewer_id !== user?.id ? (
        <Button size="sm" variant="secondary" loading={busy} onClick={() => assign(user!.id)}>Assign to me</Button>
      ) : (
        <Button size="sm" variant="ghost" loading={busy} onClick={() => assign(null)}>Unassign me</Button>
      )}
    </div>
  );
}

export function RemediationPanel({ f, meta, onSaved }: { f: FindingDetail; meta: FindingMeta; onSaved: (f: FindingDetail) => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const online = useOnline();
  const [status, setStatus] = useState(f.remediation_status);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<'save' | 'retest' | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setStatus(f.remediation_status); setNotes(''); setError(null); }, [f.id, f.remediation_status]);
  const ruledOut = ['false_positive', 'dismissed'].includes(f.review_status);
  const done = f.review_status === 'verified';
  const save = async () => {
    setBusy('save'); setError(null);
    try { const u = await findingService.remediate(f.id, { status, notes: notes || undefined }); toast('success', 'Remediation updated.'); onSaved(u); }
    catch (e) { setError((e as ApiError).message); } finally { setBusy(null); }
  };
  const retest = async () => {
    setBusy('retest'); setError(null);
    try { const s = await findingService.retest(f.id); toast('info', 'Retest started.'); nav(`/scans/${s.id}`); }
    catch (e) { setError((e as ApiError).message); setBusy(null); }
  };
  if (ruledOut) return <Panel title="Remediation and retest"><p className="text-sm text-fg-muted">A finding ruled out by review is not a vulnerability, so it needs no remediation or retest.</p></Panel>;
  return (
    <Panel title="Remediation and retest" description="A finding is verified only when a retest of the same test version passes and a reviewer verifies it.">
      {done ? <Alert tone="success">Verified after retesting. No further remediation is needed.</Alert> : (
        <div className="grid gap-3">
          {f.permissions.remediate && (
            <>
              <div>
                <label htmlFor="remediation-status" className="mb-1.5 block text-sm font-medium">Remediation status</label>
                <select id="remediation-status" className="field" value={status} onChange={(e) => setStatus(e.target.value)}>
                  {meta.manual_remediation.concat(meta.manual_remediation.includes(f.remediation_status) ? [] : [f.remediation_status])
                    .map((s) => <option key={s} value={s} disabled={!meta.manual_remediation.includes(s)}>{REMEDIATION_STATUS[s]?.label ?? s}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="remediation-notes" className="mb-1.5 block text-sm font-medium">Notes <span className="text-fg-subtle">(optional)</span></label>
                <textarea id="remediation-notes" className="field min-h-16 py-2" maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was changed, and where" />
              </div>
              <Button variant="secondary" loading={busy === 'save'} disabled={!online || (status === f.remediation_status && !notes.trim())} onClick={save}>Save remediation update</Button>
            </>
          )}
          {f.permissions.retest && (
            <div className="border-t border-line pt-3">
              <p className="mb-2 text-sm text-fg-muted">Run test {f.test_ref} again against {f.application_name} with its current configuration.</p>
              <Button icon={<RotateCcw className="h-4 w-4" />} loading={busy === 'retest'} disabled={!online} onClick={retest}>Retest this finding</Button>
            </div>
          )}
          {!f.permissions.remediate && !f.permissions.retest && <p className="text-sm text-fg-muted">You can view the remediation status but not change it.</p>}
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      )}
    </Panel>
  );
}
