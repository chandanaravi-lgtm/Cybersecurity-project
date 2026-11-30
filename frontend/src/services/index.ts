import { api } from './api';
import type { AuditEvent, DeliveryLog, OutboxMessage, Page, Readiness, Role, User } from '../types';

export const authService = {
  me: async () => (await api.get<{ user: User }>('/auth/me')).data.user,
  session: async () => (await api.get<{ authenticated: boolean; user: User | null; reason?: string }>('/auth/session')).data,
  login: async (email: string, password: string) => (await api.post<{ user: User }>('/auth/login', { email, password })).data.user,
  logout: async () => {
    await api.post('/auth/logout');
  },
  register: async (name: string, email: string, password: string) => (await api.post<{ message: string; email_delivery_configured: boolean }>('/auth/register', { name, email, password })).data,
  resendVerification: async (email: string) => (await api.post<{ message: string }>('/auth/resend-verification', { email })).data,
  verifyEmail: async (token: string) => (await api.post<{ message: string }>('/auth/verify-email', { token })).data,
  mailStatus: async () => (await api.get<{ mode: 'smtp' | 'test_relay' | 'not_configured'; delivers: boolean; notice: string | null }>('/auth/mail-status')).data,
  forgotPassword: async (email: string) => (await api.post<{ message: string }>('/auth/forgot-password', { email })).data,
  resetPassword: async (token: string, new_password: string) => (await api.post<{ message: string }>('/auth/reset-password', { token, new_password })).data,
  changePassword: async (current_password: string, new_password: string) => (await api.post<{ message: string }>('/auth/change-password', { current_password, new_password })).data,
  updateProfile: async (body: { name?: string; onboarding_completed?: boolean }) => (await api.patch<{ user: User }>('/auth/me', body)).data.user,
};

export interface UserQuery {
  q?: string;
  role?: Role | '';
  status?: 'active' | 'inactive' | '';
  sort?: 'name' | 'email' | 'role' | 'created_at';
  order?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

const clean = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null));

export const userService = {
  list: async (q: UserQuery) => (await api.get<Page<User>>('/users', { params: clean(q) })).data,
  summary: async () => (await api.get<{ total: number; by_role: Record<string, number>; by_status: Record<string, number> }>('/users/summary')).data,
  create: async (body: { name: string; email: string; password: string; role: Role }) => (await api.post<{ user: User }>('/users', body)).data.user,
  update: async (id: number, body: Partial<Pick<User, 'name' | 'role' | 'account_status'>>) => (await api.patch<{ user: User }>(`/users/${id}`, body)).data.user,
  remove: async (id: number) => {
    await api.delete(`/users/${id}`);
  },
};

export interface AuditQuery {
  q?: string;
  event_type?: string;
  outcome?: '' | 'success' | 'failure';
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export const adminService = {
  auditLogs: async (q: AuditQuery) => (await api.get<Page<AuditEvent> & { event_types: string[] }>('/admin/audit-logs', { params: clean(q) })).data,
  outbox: async (page = 1) => (await api.get<Page<OutboxMessage> & DeliveryLog>('/admin/outbox', { params: { page } })).data,
};

export const healthService = {
  ready: async () => (await api.get<Readiness>('/health/ready')).data,
};
