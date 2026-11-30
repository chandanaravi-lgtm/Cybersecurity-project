import { api } from './api';
import type { Page } from '../types';

export type Outcome = 'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'ERROR';
export type ScanStatus = 'pending' | 'queued' | 'running' | 'completed' | 'partially_completed' | 'failed' | 'cancelled';

export interface TestCategory { id: number; key: string; name: string; description: string; objective: string; test_count: number }

export interface TestCaseSummary {
  id: number; test_id: string; test_name: string; category: string; category_name: string; subcategory: string;
  description: string; objective: string; target_types: string[]; executor: string; severity: string;
  owasp_mapping: string[]; version: string; active_status: boolean; source: string; detection_method: string; remediation_guidance: string;
}

export interface TestCaseDetail extends TestCaseSummary {
  input_definition: Record<string, unknown>; simulated_user: Record<string, unknown>; fixtures: Record<string, unknown>[];
  expected_behaviour: Record<string, unknown>; vulnerable_indicators: string[]; evaluator: { type: string; rules?: string[]; config?: Record<string, unknown> };
  prerequisites: string[]; evidence_requirements: string[];
}

export interface ImportResult {
  valid: boolean; committed?: boolean; created?: number; parse_errors?: string[];
  tests: { test_id: string; name: string; category: string; severity_default: string; executor: string; already_exists: boolean }[];
  validation_errors: { index: number; test_id: string; errors: string[] }[];
}

export interface Progress {
  terminal: number; progress_percent: number; pass: number; fail: number; inconclusive: number; error: number;
  findings: number; elapsed_ms: number | null; total_selected?: number; status?: ScanStatus;
}

export interface Scan extends Progress {
  id: number; scan_name: string; status: ScanStatus; scan_kind: string; application_id: number; application_name: string | null;
  initiated_by: number; initiator_name: string | null; configuration_snapshot: { mode?: string | null; adapter?: string; model_name?: string };
  total_selected: number; rerun_of_id: number | null; start_time: string | null; end_time: string | null; created_at: string | null; error_message: string | null;
}

export interface Execution {
  id: number; execution_uid: string; test_ref: string; test_version: string; category: string; status: string; outcome: Outcome | null;
  confidence: string | null; reason_code: string | null; detection_reasoning: string | null; evaluator_name: string | null;
  target_mode: string | null; duration: number | null; error_details: string | null; executed_at: string | null;
}

export interface ScanLogEntry { id: number; event_type: string; level: 'info' | 'warn' | 'error'; message: string; timestamp: string }

export interface DashboardSummary {
  applications: number;
  scans: { total: number; completed: number; running: number; queued: number; failed: number; cancelled: number; partially_completed: number };
  tests: { total: number; pass: number; fail: number; inconclusive: number; error: number };
  findings: { total: number; critical: number; high: number; medium: number; low: number };
  findings_by_category: Record<string, number>;
  findings_by_review_status: Record<string, number>;
  assigned_to_me: number;
}

const clean = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null));

export const testLibraryService = {
  categories: async () => (await api.get<{ items: TestCategory[] }>('/test-categories')).data.items,
  list: async (q: { q?: string; category?: string; severity?: string; page?: number; page_size?: number }) =>
    (await api.get<Page<TestCaseSummary>>('/test-cases', { params: { active: true, ...clean(q) } })).data,
  get: async (id: number) => (await api.get<{ test_case: TestCaseDetail }>(`/test-cases/${id}`)).data.test_case,
  importTests: async (body: { filename: string; content: string; format: 'json' | 'csv'; commit: boolean }) =>
    (await api.post<ImportResult>('/test-cases/import', body)).data,
};

export const scanService = {
  create: async (body: { application_id: number; scan_name?: string; categories?: string[]; test_case_ids?: number[]; idempotency_key: string }) =>
    (await api.post<{ scan: Scan; created: boolean; skipped?: { test_id: string; reason: string }[] }>('/scans', body)).data,
  list: async (q: { application_id?: number; status?: string; kind?: string; workbench?: 'rag' | 'agent'; page?: number; page_size?: number }) => (await api.get<Page<Scan>>('/scans', { params: clean(q) })).data,
  get: async (id: number) => (await api.get<{ scan: Scan }>(`/scans/${id}`)).data.scan,
  progress: async (id: number) => (await api.get<{ progress: Progress & { status: ScanStatus } }>(`/scans/${id}/progress`)).data.progress,
  executions: async (id: number) => (await api.get<{ executions: Execution[] }>(`/scans/${id}/executions`)).data.executions,
  logs: async (id: number) => (await api.get<{ logs: ScanLogEntry[] }>(`/scans/${id}/logs`)).data.logs,
  cancel: async (id: number) => (await api.post<{ scan: Scan }>(`/scans/${id}/cancel`)).data.scan,
  rerun: async (id: number) => (await api.post<{ scan: Scan; created: boolean }>(`/scans/${id}/rerun`)).data,
};

export const dashboardService = {
  summary: async () => (await api.get<DashboardSummary>('/dashboard/summary')).data,
};
