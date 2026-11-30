export type ConnectionStatus =
  | 'connected' | 'not_verified' | 'authentication_failed' | 'invalid_configuration' | 'unsupported_protocol'
  | 'timeout' | 'target_unavailable' | 'blocked_by_safety_policy' | 'disconnected';

export interface ConnectionConfig {
  method?: 'POST';
  request_format?: string;
  response_format?: string;
  auth_method?: 'harness_token' | 'bearer_env' | 'none';
  api_key_env?: string | null;
  timeout_seconds?: number;
  chat_path?: string;
}

export interface Application {
  id: number;
  application_name: string;
  application_type: 'llm' | 'rag' | 'agent';
  description: string;
  endpoint: string;
  adapter: 'sample_target' | 'openai_compatible';
  provider: string;
  model_name: string;
  configuration: ConnectionConfig;
  credential_status: 'managed_by_server' | 'present' | 'missing' | 'not_required';
  configuration_reference: string;
  target_mode: 'vulnerable' | 'protected' | 'custom' | null;
  capabilities: string[];
  connection_status: ConnectionStatus;
  last_verified_at: string | null;
  last_connection_error: string | null;
  authorization_confirmed: boolean;
  is_sample: boolean;
  demo_target?: boolean;
  enabled: boolean;
  owner: { id: number; name: string | null };
  scan_count: number;
  last_scan_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ApplicationInput {
  application_name: string;
  description?: string;
  application_type?: 'llm' | 'rag' | 'agent';
  adapter: 'sample_target' | 'openai_compatible';
  endpoint?: string;
  provider?: string;
  model_name?: string;
  configuration?: ConnectionConfig;
  demo_target?: boolean;
  authorization_confirmed: boolean;
}

export interface ConnectionResult {
  status: ConnectionStatus;
  connected: boolean;
  message: string;
  checked_at: string;
  latency_ms: number;
  adapter: { adapter?: string; adapter_version?: string; capabilities?: string[] };
  target: { mode?: string; version?: string; provider?: string; model?: string; policy_version?: number };
}

export interface TargetConfig {
  instance_id: string;
  mode: 'vulnerable' | 'protected' | 'custom';
  controls: Record<string, boolean>;
  control_descriptions: Record<string, string>;
  policy_version: number;
  target_version: string;
}

export interface Provider {
  id: number;
  name: string;
  provider_type: string;
  base_url: string | null;
  default_model: string | null;
  api_key_env: string | null;
  credential_status: 'present' | 'missing' | 'not_required';
  enabled?: boolean;
  built_in: boolean;
  used_by_applications?: number;
  updated_at?: string | null;
}

export interface ProviderInput {
  name: string;
  provider_type: 'openai_compatible' | 'huggingface_tgi';
  base_url?: string | null;
  default_model?: string | null;
  api_key_env?: string | null;
  enabled?: boolean;
}

export interface PlatformSetting {
  key: string;
  label: string;
  description: string;
  kind: 'bool' | 'int' | 'float' | 'host_list';
  minimum: number | null;
  maximum: number | null;
  value: unknown;
  default: unknown;
  overridden: boolean;
  updated_at: string | null;
}

/** The built-in PromptShield demo target, as configured on the server (disclosure check). */
export interface DemoTargetInfo {
  endpoint: string;
  ui_url: string;
  adapter: string;
  protocol: string;
  instance: string;
  reachable: boolean;
  model?: string | null;
}
