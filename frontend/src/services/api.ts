import axios, { AxiosError } from 'axios';
import type { FieldError } from '../types';

/**
 * Single API client. Same-origin requests carry the HttpOnly session cookie automatically;
 * no token is ever stored in JavaScript-accessible storage. The custom header is required by
 * the backend on state-changing requests (CSRF defence).
 */
export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 20000,
  headers: { 'X-PSAI-Request': '1', 'Content-Type': 'application/json' },
});

export class ApiError extends Error {
  status: number;
  code: string;
  fields: FieldError[];
  requestId: string | null;

  constructor(status: number, code: string, message: string, fields: FieldError[] = [], requestId: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.requestId = requestId;
  }

  fieldError(name: string): string | undefined {
    return this.fields.find((f) => f.field === name || f.field.endsWith(`.${name}`))?.message;
  }
}

type ErrorBody = { error?: { code?: string; message?: string; details?: unknown; request_id?: string | null } };

export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const ax = err as AxiosError<ErrorBody>;
  if (ax?.isAxiosError) {
    if (!ax.response) {
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      return new ApiError(0, offline ? 'offline' : 'network_error', offline
        ? 'You are offline. This action needs a connection to the PromptShield server.'
        : 'The server could not be reached. Check your connection and try again.');
    }
    const body = ax.response.data?.error;
    const details = Array.isArray(body?.details) ? (body?.details as FieldError[]).filter((d) => d && typeof d.field === 'string') : [];
    return new ApiError(ax.response.status, body?.code ?? 'http_error', body?.message ?? 'The request failed. Please try again.', details, body?.request_id ?? null);
  }
  return new ApiError(0, 'unknown_error', 'Something went wrong. Please try again.');
}

let unauthorizedHandler: ((code: string) => void) | null = null;
export function onUnauthorized(handler: (code: string) => void) {
  unauthorizedHandler = handler;
}

api.interceptors.response.use(
  (r) => r,
  (err) => {
    const e = toApiError(err);
    const url = (err as AxiosError)?.config?.url ?? '';
    if (e.status === 401 && !url.startsWith('/auth/login') && !url.startsWith('/auth/me')) unauthorizedHandler?.(e.code);
    return Promise.reject(e);
  },
);
