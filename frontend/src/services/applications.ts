import { api } from './api';
import type { Page } from '../types';
import type { Application, ApplicationInput, ConnectionResult, PlatformSetting, Provider, ProviderInput, TargetConfig, DemoTargetInfo } from '../types/applications';

const clean = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null));

export interface AppQuery {
  q?: string;
  application_type?: '' | 'llm' | 'rag' | 'agent';
  connection_status?: string;
  page?: number;
  page_size?: number;
}

export const applicationService = {
  list: async (q: AppQuery) => (await api.get<Page<Application>>('/applications', { params: clean(q) })).data,
  get: async (id: number) => (await api.get<{ application: Application; can_manage: boolean }>(`/applications/${id}`)).data,
  createSample: async (body: { application_name?: string; mode: 'vulnerable' | 'protected' }) =>
    (await api.post<{ application: Application; connection: ConnectionResult; mode_error: string | null }>('/applications/sample', body)).data,
  create: async (body: ApplicationInput) => (await api.post<{ application: Application }>('/applications', body)).data.application,
  update: async (id: number, body: Partial<ApplicationInput>) =>
    (await api.patch<{ application: Application; changes: string[]; reverification_required: boolean }>(`/applications/${id}`, body)).data,
  remove: async (id: number) => {
    await api.delete(`/applications/${id}`);
  },
  demoTarget: async () => (await api.get<{ demo_target: DemoTargetInfo }>('/applications/demo-target')).data.demo_target,
  testConnection: async (id: number) => (await api.post<{ connection: ConnectionResult; application: Application }>(`/applications/${id}/test-connection`)).data,
  disconnect: async (id: number) => (await api.post<{ application: Application }>(`/applications/${id}/disconnect`)).data.application,
  reconnect: async (id: number) => (await api.post<{ connection: ConnectionResult; application: Application }>(`/applications/${id}/reconnect`)).data,
  targetConfig: async (id: number) => (await api.get<{ target_config: TargetConfig }>(`/applications/${id}/target-config`)).data.target_config,
  setTargetConfig: async (id: number, body: { mode?: 'vulnerable' | 'protected'; controls?: Record<string, boolean> }) =>
    (await api.put<{ target_config: TargetConfig; changed_controls: Record<string, { from: boolean; to: boolean }> }>(`/applications/${id}/target-config`, body)).data,
};

export const providerService = {
  enabled: async () => (await api.get<{ items: Provider[] }>('/providers')).data.items,
  list: async () => (await api.get<{ items: Provider[] }>('/admin/providers')).data.items,
  create: async (body: ProviderInput) => (await api.post<{ provider: Provider }>('/admin/providers', body)).data.provider,
  update: async (id: number, body: Partial<ProviderInput>) => (await api.patch<{ provider: Provider }>(`/admin/providers/${id}`, body)).data.provider,
  remove: async (id: number) => {
    await api.delete(`/admin/providers/${id}`);
  },
};

export const settingsService = {
  get: async () => (await api.get<{ settings: PlatformSetting[] }>('/admin/settings')).data.settings,
  update: async (values: Record<string, unknown>) =>
    (await api.put<{ settings: PlatformSetting[]; changes: Record<string, unknown> }>('/admin/settings', { values })).data,
};
