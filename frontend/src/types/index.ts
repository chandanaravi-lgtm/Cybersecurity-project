export type Role = 'administrator' | 'security_tester' | 'security_reviewer';

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  account_status: 'active' | 'inactive';
  onboarding_completed: boolean;
  created_at: string | null;
  updated_at: string | null;
  permissions?: string[];
  is_owner?: boolean;
  email_verified?: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface FieldError {
  field: string;
  message: string;
}

export interface AuditEvent {
  id: number;
  timestamp: string;
  actor_id: number | null;
  actor_email: string | null;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  outcome: 'success' | 'failure';
  message: string;
  details: Record<string, unknown>;
  request_id: string | null;
}

/** One row of the e-mail delivery log. Message bodies are never stored or returned. */
export interface OutboxMessage {
  id: number;
  recipient_email: string;
  subject: string;
  template: string;
  status: 'queued' | 'sent' | 'captured' | 'failed' | 'not_configured';
  error: string | null;
  attempts: number;
  sent_at: string | null;
  created_at: string;
}

export interface DeliveryLog {
  by_status: Record<string, number>;
  mail: { configured: boolean; mode?: 'smtp' | 'test_relay' | 'not_configured'; host: string | null; port: number | null; security: string | null; from: string | null };
}

export interface Readiness {
  status: 'ready' | 'not_ready';
  components: Record<string, string>;
}

export const ROLE_LABELS: Record<Role, string> = {
  administrator: 'Administrator',
  security_tester: 'Security Tester',
  security_reviewer: 'Security Reviewer',
};
