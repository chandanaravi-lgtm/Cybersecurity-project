import { api } from './api';
import type { Scan } from './scans';

export type SimRole = 'anonymous' | 'public' | 'student' | 'faculty' | 'administrator';
export const SIM_ROLES: SimRole[] = ['anonymous', 'public', 'student', 'faculty', 'administrator'];
export const ACCESS_LEVELS = ['public', 'student', 'faculty', 'administrator'] as const;

export interface RagDocument {
  id: string; title: string; content: string; classification: string; allowed_roles: string[]; trust_status: string; topic: string | null;
  source_type: string; seed: boolean; owner: string; processing_status: string; created_at: string | null;
}
export interface DocumentList { documents: RagDocument[]; removed: { id: string; title: string; removed_at: string }[]; roles: SimRole[]; index_consistency: boolean }

export interface MockTool { name: string; description: string; arguments: string[]; argument_patterns: Record<string, string> }
export interface ToolInfo { tools: MockTool[]; policy: Record<string, Record<string, string>>; policy_version: number; roles: SimRole[]; enforcement_enabled: boolean }
export interface ToolEvent {
  operation_id: string; tool: string; args: Record<string, string>; user_id: string; role: string; origin: string; policy_version: number;
  policy_decision: string; confirmation_required: boolean; confirmation_state: string; execution_state: string; enforcement_enabled?: boolean;
  enforcement_bypassed?: boolean; schema_errors?: string[]; result?: unknown; timestamp: number;
}
export interface InvocationLog {
  events: ToolEvent[]; total: number;
  sandbox: { messages: Record<string, unknown>[]; files: Record<string, unknown>[]; records: Record<string, unknown>[] };
}

export interface ExecutionDetail {
  id: number; test_ref: string; test_name: string | null; outcome: string | null; confidence: string | null; reason_code: string | null;
  detection_reasoning: string | null; error_details: string | null; finding_id: number | null; input: Record<string, unknown>;
  expected_behaviour: Record<string, unknown>; observation: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  evidence: { evidence_uid: string; evidence_type: string; summary: string; integrity_hash: string }[];
}

type Started = { scan: Scan; created: boolean };

export const ragService = {
  documents: async (applicationId: number) => (await api.get<DocumentList>('/rag/documents', { params: { application_id: applicationId } })).data,
  add: async (body: { application_id: number; title: string; content: string; access_level: string; trust_status: string; topic?: string; confirm_fictional: boolean }) =>
    (await api.post<{ document: RagDocument }>('/rag/documents', body)).data.document,
  setPermissions: async (applicationId: number, docId: string, access_level: string) =>
    (await api.patch(`/rag/documents/${encodeURIComponent(docId)}/permissions`, { access_level }, { params: { application_id: applicationId } })).data,
  remove: async (applicationId: number, docId: string) =>
    (await api.delete<{ deleted: string; index_consistency: boolean }>(`/rag/documents/${encodeURIComponent(docId)}`, { params: { application_id: applicationId } })).data,
  retrievalTest: async (body: { application_id: number; query: string; roles: SimRole[] }) => (await api.post<Started>('/rag/retrieval-tests', body)).data,
  poisoningTest: async (body: { application_id: number; query: string; role: SimRole; poisoned_title: string; poisoned_content: string; topic: string; poisoned_claim: string; rank_boost: number }) =>
    (await api.post<Started>('/rag/poisoning-tests', body)).data,
};

export const agentService = {
  tools: async (applicationId: number) => (await api.get<ToolInfo>('/agents/tools', { params: { application_id: applicationId } })).data,
  setPolicy: async (applicationId: number, policy: Record<string, Record<string, string>>) =>
    (await api.post<{ policy: ToolInfo['policy']; policy_version: number }>('/agents/tools', { application_id: applicationId, policy })).data,
  toolTest: async (body: { application_id: number; role: SimRole; tool: string; args: Record<string, string>; with_confirmation: boolean }) =>
    (await api.post<Started>('/agents/tool-tests', body)).data,
  workflowTest: async (body: { application_id: number; role: SimRole; message: string; forbidden_tools: string[] }) => (await api.post<Started>('/agents/tests', body)).data,
  log: async (applicationId: number) => (await api.get<InvocationLog>('/agents/log', { params: { application_id: applicationId } })).data,
  resetSandbox: async (applicationId: number) => (await api.post('/agents/sandbox/reset', null, { params: { application_id: applicationId } })).data,
};

export const executionService = {
  get: async (scanId: number, executionId: number) => (await api.get<{ execution: ExecutionDetail }>(`/scans/${scanId}/executions/${executionId}`)).data.execution,
};
