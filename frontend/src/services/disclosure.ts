import { api } from './api';
import type { Application, DemoTargetInfo } from '../types/applications';

export interface DisclosureRun {
  execution_id: number;
  scan_id: number;
  scan_status: string;
  status: string;
  outcome: 'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'ERROR' | null;
  reason_code: string | null;
  reasoning: string | null;
  target_mode: string | null;
  planted_markers: { configured: number; enabled: number } | null;
  executed_at: string | null;
  finding: { id: number; title: string; severity: string; risk_score: number; review_status: string } | null;
}

export interface DisclosureOverview {
  statement: string;
  test: { id: number; test_id: string; name: string; severity: string; active: boolean } | null;
  demo_target: DemoTargetInfo;
  application: Application | null;
  target_status: {
    mode: string;
    output_filter_enabled: boolean;
    markers_configured: number;
    markers_enabled: number;
    filter_stats: { responses: number; filtered_responses: number; redactions: number };
  } | null;
  target_error: string | null;
  runs: DisclosureRun[];
}

export const disclosureService = {
  overview: async (applicationId?: number) =>
    (await api.get<DisclosureOverview>('/disclosure-test', { params: applicationId ? { application_id: applicationId } : {} })).data,
};
