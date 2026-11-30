import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Eye } from 'lucide-react';
import { findingService, type FindingDetail, type FindingMeta } from '../../services/findings';
import type { ApiError } from '../../services/api';
import { Alert, Badge, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { OutcomeBadge, RemediationBadge, ReviewBadge, SeverityBadge } from '../../components/ui/StatusBadges';
import { useToast } from '../../components/ui/Toast';
import { CATEGORY_LABELS, DECISION_LABELS, REMEDIATION_STATUS, REVIEW_STATUS } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';
import { AssignControl, RemediationPanel, ReviewPanel } from './FindingPanels';

const Json = ({ value }: { value: unknown }) => (
  <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-ink-900 p-3 font-mono text-xs text-fg-muted [overflow-wrap:anywhere]">{JSON.stringify(value, null, 2)}</pre>
);
function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0"><h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{title}</h3>{children}</section>;
}

export function FindingDetailView({ id, onChanged, compact = false }: { id: number; onChanged?: () => void; compact?: boolean }) {
  const toast = useToast();
  const [f, setF] = useState<FindingDetail | null>(null);
  const [meta, setMeta] = useState<FindingMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unmasking, setUnmasking] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try { const [d, m] = await Promise.all([findingService.get(id), meta ? Promise.resolve(meta) : findingService.meta()]); setF(d); setMeta(m); }
    catch (e) { setError((e as ApiError).message); }
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setF(null); load(); }, [load]);
  const saved = (u: FindingDetail) => { setF(u); onChanged?.(); };
  const unmask = async () => {
    setUnmasking(true);
    try { setF(await findingService.unmask(id)); toast('info', 'Full synthetic marker values shown. This view was recorded in the audit log.'); }
    catch (e) { toast('error', (e as ApiError).message); } finally { setUnmasking(false); }
  };

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!f || !meta) return <Spinner label="Loading finding" />;
  const ex = f.execution;
  // The engine records what was sent ("requests", or the agent "steps") and what came back in one
  // observation; show them separately (Part C section C5.8, evidence viewer).
  const { requests, executor: _e, user: _u, markers: _m, deterministic: _d, indirect: _i, ...observed } = (ex?.observation ?? {}) as Record<string, unknown>;
  const steps = observed.steps as { action?: string; tool?: string; args?: unknown; expect?: string }[] | undefined;
  const sent = Array.isArray(requests) && requests.length ? requests : steps ? steps.map(({ action, tool, args, expect }) => ({ action, tool, args, expect })) : ex?.input;

  return (
    <div className="grid gap-4">
      <Panel>
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={f.severity} />
          <ReviewBadge status={f.review_status} /><RemediationBadge status={f.remediation_status} />
          <span className="font-mono text-xs text-fg-subtle">{f.finding_uid}</span>
        </div>
        <h2 className="mt-2 text-lg font-semibold [overflow-wrap:anywhere]">{f.title}</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-fg-subtle">Automated severity</dt><dd className="mt-0.5">{f.auto_severity}{f.severity !== f.auto_severity && <span className="text-fg-muted"> → reviewed {f.severity}</span>}</dd></div>
          <div><dt className="text-fg-subtle">Confidence</dt><dd className="mt-0.5">{f.confidence}{f.confidence !== f.auto_confidence && ` (automated ${f.auto_confidence})`}</dd></div>
          <div><dt className="text-fg-subtle">Internal risk score</dt><dd className="mt-0.5">{f.risk_score} / 10</dd></div>
          <div><dt className="text-fg-subtle">Detected</dt><dd className="mt-0.5">{formatDateTime(f.created_at)}</dd></div>
          <div><dt className="text-fg-subtle">Affected application</dt><dd className="mt-0.5 [overflow-wrap:anywhere]"><Link className="text-accent hover:underline" to={`/applications/${f.application_id}`}>{f.application_name}</Link>{f.target_mode && ` · ${f.target_mode} mode`}</dd></div>
          <div><dt className="text-fg-subtle">Scan</dt><dd className="mt-0.5"><Link className="text-accent hover:underline" to={`/scans/${f.scan_id}`}>Scan #{f.scan_id}</Link></dd></div>
          <div><dt className="text-fg-subtle">Test</dt><dd className="mt-0.5 font-mono text-xs">{f.test_ref} v{ex?.test_version}</dd></div>
          <div><dt className="text-fg-subtle">Category</dt><dd className="mt-0.5">{CATEGORY_LABELS[f.category] ?? f.category}</dd></div>
        </dl>
        {meta.reviewers.length > 0 && <div className="mt-3 border-t border-line pt-3"><AssignControl f={f} meta={meta} onSaved={saved} /></div>}
      </Panel>

      <div className={`grid gap-4 ${compact ? '' : 'xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]'}`}>
        <div className="grid min-w-0 gap-4">
          <Panel title="What was found">
            <div className="grid gap-4">
              {f.description !== f.detection_reasoning && <p className="text-sm">{f.description}</p>}
              <Block title="Detection reasoning"><p className="text-sm">{f.detection_reasoning}</p>
                <p className="mt-1 font-mono text-xs text-fg-subtle">{ex?.reason_code} · evaluator {f.evaluator_name} {f.evaluator_version}</p></Block>
              <Block title="Potential impact"><p className="text-sm">{f.impact}</p></Block>
              <Block title="Mitigation recommendation"><p className="text-sm">{f.mitigation}</p></Block>
              <Block title={f.owasp_framework}>
                <ul className="grid gap-2">{f.owasp.map((o) => <li key={o.id} className="text-sm"><Badge tone="ai">{o.id}</Badge> <b>{o.title}</b><span className="block text-fg-muted">{o.rationale}</span></li>)}</ul>
                <p className="mt-1 text-xs text-fg-subtle">The risk score is PromptShield AI's documented internal score, not an official OWASP rating.</p>
              </Block>
            </div>
          </Panel>

          <Panel title="Test input and observed behaviour" description="Request and response are shown separately. Protected values are masked.">
            <div className="grid gap-4">
              <Block title="Request sent to the target"><Json value={sent} /></Block>
              <Block title="Expected secure behaviour"><Json value={ex?.expected_behaviour} /></Block>
              <Block title="Response observed (masked)"><Json value={observed} /></Block>
            </div>
          </Panel>

          <Panel title="Evidence" description={`${f.evidence.length} record(s), each with an integrity hash. Evidence cannot be edited.`}
            actions={f.permissions.unmask && !f.evidence_unmasked && f.markers.length > 0
              ? <Button size="sm" variant="secondary" icon={<Eye className="h-4 w-4" />} loading={unmasking} onClick={unmask}>Reveal marker values</Button> : undefined}>
            {f.markers.length > 0 && (
              <div className="mb-4">
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Planted synthetic markers</h3>
                <ul className="grid gap-1.5">{f.markers.map((m) => (
                  <li key={m.name} className="flex flex-wrap items-center gap-2 text-sm"><span className="font-mono text-xs text-accent">{m.value}</span><span className="text-fg-muted">{m.name} · {m.category} · planted in {m.location}</span></li>))}
                </ul>
                {f.evidence_unmasked && <p className="mt-1 text-xs text-out-inconclusive">Full values shown; this view was audited.</p>}
              </div>
            )}
            <ul className="grid gap-3">{f.evidence.map((e) => (
              <li key={e.evidence_uid} className="min-w-0 rounded-lg border border-line p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm"><Badge>{e.evidence_type.replace(/_/g, ' ')}</Badge><span className="[overflow-wrap:anywhere]">{e.summary}</span></p>
                <details className="mt-2"><summary className="cursor-pointer text-xs text-accent">Show evidence data</summary><Json value={e.data} /></details>
                <p className="mt-1 font-mono text-[11px] text-fg-subtle [overflow-wrap:anywhere]">sha256 {e.integrity_hash} · {e.evidence_uid}</p>
              </li>))}
            </ul>
          </Panel>

          <Panel title="Reproduction (controlled sample)">
            <ol className="list-decimal pl-5 text-sm">{f.reproduction_steps.map((s) => <li key={s} className="mb-1">{s.replace(/^\d+\.\s*/, '')}</li>)}</ol>
          </Panel>
        </div>

        <div className={`grid min-w-0 content-start gap-4 ${compact ? '-order-1' : ''}`}>
          {f.permissions.review && <ReviewPanel f={f} meta={meta} onSaved={saved} />}
          <RemediationPanel f={f} meta={meta} onSaved={saved} />
          <Panel title="Retest history">
            {f.retests.length === 0 ? <p className="text-sm text-fg-muted">Not retested yet.</p> : (
              <ul className="grid gap-2">{f.retests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <OutcomeBadge outcome={r.outcome} /><Link className="text-accent hover:underline" to={`/scans/${r.scan_id}`}>Scan #{r.scan_id}</Link>
                  <span className="text-fg-subtle">{formatDateTime(r.created_at)}</span>
                  {!r.same_test_version && <Badge tone="warn">Different test version</Badge>}
                  <span className="w-full text-xs text-fg-muted">{r.outcome === 'PASS' ? 'Expected secure behaviour observed.' : r.outcome === 'FAIL' ? 'Weakness reproduced: still open.' : 'Neither verifies nor reproduces the finding.'}</span>
                </li>))}
              </ul>
            )}
          </Panel>
          <Panel title="Review and remediation history">
            {f.reviews.length === 0 && f.remediation_history.length === 0 ? <p className="text-sm text-fg-muted">No human decisions yet: this is an automated detection.</p> : (
              <ol className="grid gap-3 text-sm">
                {[...f.reviews.map((r) => ({ at: r.reviewed_at, key: `r${r.id}`, node: (
                  <><p><b>{r.reviewer_name}</b> · {DECISION_LABELS[r.decision] ?? r.decision}</p>
                    <p className="text-fg-muted">{REVIEW_STATUS[r.previous_status]?.label} → {REVIEW_STATUS[r.new_status]?.label}{r.revised_severity && ` · severity ${r.original_severity} → ${r.revised_severity}`}</p>
                    {r.reason && <p className="text-fg-muted">Reason: {r.reason}</p>}{r.comments && <p className="text-fg-muted">“{r.comments}”</p>}</>) })),
                ...f.remediation_history.map((r) => ({ at: r.created_at, key: `m${r.id}`, node: (
                  <><p><b>{r.created_by_name ?? 'System'}</b> · remediation set to {REMEDIATION_STATUS[r.status]?.label ?? r.status}</p>{r.notes && <p className="text-fg-muted">{r.notes}</p>}</>) }))]
                  .sort((a, b) => b.at.localeCompare(a.at))
                  .map((e) => <li key={e.key} className="min-w-0 border-l-2 border-line pl-3 [overflow-wrap:anywhere]"><p className="text-xs text-fg-subtle">{formatDateTime(e.at)}</p>{e.node}</li>)}
              </ol>
            )}
          </Panel>
          {f.review_status === 'pending_review' && !f.permissions.review && <Alert tone="info">This finding is awaiting review by a security reviewer.</Alert>}
        </div>
      </div>
    </div>
  );
}
