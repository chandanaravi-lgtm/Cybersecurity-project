import { api } from './api';
import type { Page } from '../types';

export interface FindingSummary {
  id: number; finding_uid: string; title: string; test_ref: string; category: string; severity: string; auto_severity: string;
  confidence: string; risk_score: number; owasp_mapping: string[]; review_status: string; remediation_status: string;
  application_id: number; application_name: string | null; scan_id: number; target_mode: string | null;
  assigned_reviewer_id: number | null; assigned_reviewer_name: string | null; created_at: string | null; updated_at: string | null;
}

export interface ReviewRecord {
  id: number; decision: string; reviewer_id: number; reviewer_name: string | null; original_severity: string; revised_severity: string | null;
  previous_status: string; new_status: string; reason: string | null; comments: string | null; reviewed_at: string;
}

export interface EvidenceItem { evidence_uid: string; evidence_type: string; summary: string; data: Record<string, unknown>; redaction_status: string; integrity_hash: string; created_at: string }

export interface FindingDetail extends FindingSummary {
  description: string; subcategory: string; auto_confidence: string; risk_factors: Record<string, unknown> & { breakdown?: Record<string, unknown> };
  detection_reasoning: string; evaluator_name: string; evaluator_version: string; impact: string; mitigation: string; reproduction_steps: string[];
  owasp: { id: string; title: string; rationale: string; source: string }[]; owasp_framework: string;
  execution: { id: number; execution_uid: string; test_version: string; outcome: string; reason_code: string; input: Record<string, unknown>;
    expected_behaviour: Record<string, unknown>; observation: Record<string, unknown> | null; executed_at: string | null } | null;
  evidence: EvidenceItem[]; markers: { name: string; category: string; location: string; value: string }[]; evidence_unmasked: boolean;
  reviews: ReviewRecord[];
  remediation_history: { id: number; status: string; notes: string | null; created_by_name: string | null; created_at: string }[];
  retests: { id: number; scan_id: number; outcome: string; reproduced: boolean; same_test_version: boolean; target_mode: string | null; created_at: string }[];
  permissions: { review: boolean; unmask: boolean; remediate: boolean; retest: boolean };
}

export interface FindingMeta {
  review_statuses: Record<string, string>; remediation_statuses: Record<string, string>; severities: string[]; decisions: string[];
  reason_required: string[]; manual_remediation: string[]; reviewers: { id: number; name: string }[];
}

export interface FindingQuery {
  q?: string; severity?: string; category?: string; review_status?: string; remediation_status?: string; application_id?: number; scan_id?: number;
  assigned?: 'me' | 'none' | ''; reviewed_by_me?: boolean; queue?: 'open' | ''; sort?: string; page?: number; page_size?: number;
}

export interface ReportSummary {
  id: number; report_uid: string; title: string; format: 'pdf' | 'html'; status: string; file_size: number | null; scan_id: number | null;
  application_id: number | null; filters: Record<string, unknown>; error: string | null; created_at: string; generated_by_name?: string | null;
  counts: { scans: number; tests: number; findings: number; ruled_out: number; outcomes: Record<string, number>; severity: Record<string, number> };
}
export interface ReportData {
  report_id: string; title: string; executive_summary: string; generated_at: string; generated_by: string;
  scans: { id: number; name: string; application: string; mode: string | null; status: string; tests: number; started: string | null }[];
  coverage: { category: string; total: number; PASS: number; FAIL: number; INCONCLUSIVE: number; ERROR: number }[];
  findings: { id: string; title: string; severity: string; auto_severity: string; review_status: string; category: string }[];
  ruled_out: { id: string; title: string; review_status: string }[]; limitations: string[];
}
export interface ReportIn {
  format: 'pdf' | 'html'; title?: string; scan_id?: number; application_id?: number; date_from?: string; date_to?: string;
  severities?: string[]; categories?: string[]; review_statuses?: string[];
}

export interface BenchmarkRun {
  scan_id: number; scan_name: string; scan_kind: string; status: string; position: number; created_at: string;
  configuration: Record<string, string | null>; total_selected: number; executed: number; coverage_percent: number;
  outcomes: Record<'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'ERROR', number>; pass_rate: number; findings: number; ruled_out: number; severity: Record<string, number>;
}
export interface Benchmark {
  id: number; name: string; benchmark_group: string; notes: string | null; created_at: string; runs: BenchmarkRun[];
  tests: { test_ref: string; outcomes: (string | null)[]; versions: (string | null)[]; change: string; verified_by_retest: boolean | null }[];
  summary: { tests_compared: number; common_tests: number; comparable: boolean; improved: number; regressed: number; changed: number; unchanged: number;
    improvements_verified_by_retest: number; fail_delta: number; findings_delta: number };
  configuration_differences: { key: string; label: string; values: (string | null)[] }[]; warnings: string[];
}

const clean = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null && v !== false));

export const findingService = {
  meta: async () => (await api.get<FindingMeta>('/findings/meta')).data,
  list: async (q: FindingQuery) => (await api.get<Page<FindingSummary>>('/findings', { params: clean(q) })).data,
  get: async (id: number) => (await api.get<{ finding: FindingDetail }>(`/findings/${id}`)).data.finding,
  unmask: async (id: number) => (await api.post<{ finding: FindingDetail }>(`/findings/${id}/evidence/unmask`)).data.finding,
  review: async (id: number, body: { decision: string; revised_severity?: string; reason?: string; comments?: string }) =>
    (await api.post<{ finding: FindingDetail }>(`/findings/${id}/review`, body)).data.finding,
  assign: async (id: number, reviewer_id: number | null) => (await api.post<{ finding: FindingDetail }>(`/findings/${id}/assign`, { reviewer_id })).data.finding,
  remediate: async (id: number, body: { status: string; notes?: string }) => (await api.post<{ finding: FindingDetail }>(`/findings/${id}/remediation`, body)).data.finding,
  retest: async (id: number) => (await api.post<{ scan: { id: number } }>(`/findings/${id}/retest`)).data.scan,
  history: async (page = 1) => (await api.get<Page<ReviewRecord & { finding_id: number; finding_title: string | null; finding_uid: string }>>('/findings/review-history', { params: { page } })).data,
};

export const reportService = {
  generate: async (body: ReportIn) => (await api.post<{ report: ReportSummary }>('/reports/generate', body)).data.report,
  list: async (page = 1) => (await api.get<Page<ReportSummary>>('/reports', { params: { page } })).data,
  get: async (id: number) => (await api.get<{ report: ReportSummary & { data: ReportData } }>(`/reports/${id}`)).data.report,
  downloadPath: (id: number) => `/reports/${id}/download`,
};

export const benchmarkService = {
  create: async (body: { name: string; scan_ids: number[]; notes?: string; benchmark_group?: string }) => (await api.post<{ benchmark: Benchmark }>('/benchmarks', body)).data.benchmark,
  list: async (page = 1) => (await api.get<Page<{ id: number; name: string; benchmark_group: string; notes: string | null; scan_ids: number[]; created_at: string }>>('/benchmarks', { params: { page } })).data,
  get: async (id: number) => (await api.get<{ benchmark: Benchmark }>(`/benchmarks/${id}`)).data.benchmark,
};
