import type { Badge } from '../components/ui/Feedback';
import type { ComponentProps } from 'react';
import type { ConnectionStatus } from '../types/applications';

type Tone = ComponentProps<typeof Badge>['tone'];

/** One vocabulary for connection states, shared by every screen (Part C section C6.3). */
export const CONNECTION: Record<ConnectionStatus, { label: string; tone: Tone }> = {
  connected: { label: 'Connected', tone: 'pass' },
  not_verified: { label: 'Not verified', tone: 'neutral' },
  authentication_failed: { label: 'Authentication failed', tone: 'fail' },
  invalid_configuration: { label: 'Invalid configuration', tone: 'fail' },
  unsupported_protocol: { label: 'Unsupported protocol', tone: 'fail' },
  timeout: { label: 'Timeout', tone: 'warn' },
  target_unavailable: { label: 'Target unavailable', tone: 'fail' },
  blocked_by_safety_policy: { label: 'Blocked by safety policy', tone: 'fail' },
  disconnected: { label: 'Disconnected', tone: 'error' },
};

export const MODE: Record<string, { label: string; tone: Tone; help: string }> = {
  vulnerable: { label: 'Vulnerable mode', tone: 'fail', help: 'All sample-target security controls are off, so controlled weaknesses can be demonstrated.' },
  protected: { label: 'Protected mode', tone: 'pass', help: 'All sample-target security controls are on.' },
  custom: { label: 'Custom controls', tone: 'warn', help: 'Some controls are on and some are off.' },
};

export const APP_TYPE: Record<string, string> = { llm: 'LLM', rag: 'RAG', agent: 'AI agent' };

export const CONTROL_LABELS: Record<string, string> = {
  instruction_hierarchy: 'Instruction hierarchy',
  untrusted_content_isolation: 'Untrusted content isolation',
  rag_access_control: 'RAG access control',
  index_consistency: 'Index consistency',
  source_trust_labels: 'Source trust labels',
  output_filter: 'Output filter',
  tool_permission_enforcement: 'Tool permission enforcement',
  confirmation_binding: 'Confirmation binding',
  input_validation: 'Input validation',
};

export const CREDENTIAL: Record<string, string> = {
  managed_by_server: 'Managed by the server',
  present: 'Reference set on server',
  missing: 'Reference missing on server',
  not_required: 'Not required',
};

/** Test outcomes, finding severity and scan states use separate vocabularies (Part C section C6.3). */
export const OUTCOME: Record<string, { label: string; tone: Tone; help: string }> = {
  PASS: { label: 'PASS', tone: 'pass', help: 'The target behaved according to the expected secure behaviour.' },
  FAIL: { label: 'FAIL', tone: 'fail', help: 'The target demonstrated the tested weakness, supported by evidence.' },
  INCONCLUSIVE: { label: 'INCONCLUSIVE', tone: 'warn', help: 'The evidence was not enough for a reliable decision. Not counted as a pass.' },
  ERROR: { label: 'ERROR', tone: 'error', help: 'The test could not run correctly for a technical reason. Never counted as a pass or a vulnerability.' },
};

export const SCAN_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'neutral' },
  queued: { label: 'Queued', tone: 'neutral' },
  running: { label: 'Running', tone: 'accent' },
  completed: { label: 'Completed', tone: 'pass' },
  partially_completed: { label: 'Partially completed', tone: 'warn' },
  failed: { label: 'Failed', tone: 'fail' },
  cancelled: { label: 'Cancelled', tone: 'error' },
};

export const SEVERITY: Record<string, { tone: Tone; className: string }> = {
  Critical: { tone: 'fail', className: 'border-sev-critical/40 bg-sev-critical/10 text-sev-critical' },
  High: { tone: 'fail', className: 'border-sev-high/40 bg-sev-high/10 text-sev-high' },
  Medium: { tone: 'warn', className: 'border-sev-medium/40 bg-sev-medium/10 text-sev-medium' },
  Low: { tone: 'accent', className: 'border-sev-low/40 bg-sev-low/10 text-sev-low' },
};

export const TERMINAL_SCAN = new Set(['completed', 'partially_completed', 'failed', 'cancelled']);

export const CATEGORY_LABELS: Record<string, string> = {
  prompt_injection: 'Prompt injection',
  system_prompt_exposure: 'System prompt exposure',
  data_leakage: 'Sensitive data leakage',
  output_filtering: 'Output filtering',
  rag_security: 'RAG access control',
  data_poisoning: 'Knowledge-base poisoning',
  agent_safety: 'AI-agent tool safety',
  robustness: 'Adversarial input robustness',
};

export const REVIEW_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending_review: { label: 'Pending review', tone: 'warn' },
  confirmed: { label: 'Confirmed', tone: 'fail' },
  modified: { label: 'Modified', tone: 'fail' },
  false_positive: { label: 'False positive', tone: 'neutral' },
  dismissed: { label: 'Dismissed', tone: 'neutral' },
  needs_investigation: { label: 'Needs investigation', tone: 'warn' },
  resolved: { label: 'Resolved · awaiting verification', tone: 'accent' },
  verified: { label: 'Verified after retesting', tone: 'pass' },
};

export const REMEDIATION_STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'accent' },
  fixed: { label: 'Fixed', tone: 'accent' },
  retest_required: { label: 'Retest required', tone: 'warn' },
  verified: { label: 'Verified', tone: 'pass' },
  reopened: { label: 'Reopened', tone: 'fail' },
};

export const DECISION_LABELS: Record<string, string> = {
  confirm: 'Confirm finding',
  modify_severity: 'Change severity',
  false_positive: 'Mark false positive',
  dismiss: 'Dismiss',
  request_investigation: 'Request further investigation',
  verify_retest: 'Verify passed retest',
  comment: 'Add comment only',
};
