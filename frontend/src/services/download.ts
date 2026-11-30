import { ApiError } from './api';

const filenameFrom = (header: string | null, fallback: string) => {
  const m = header && /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  return m ? decodeURIComponent(m[1]) : fallback;
};

/**
 * Download an authenticated file. Uses fetch (not an <a href>) so the session cookie is sent,
 * the server's error message can be shown, and the saved file keeps the server's name and type.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<{ filename: string; size: number }> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { credentials: 'same-origin', headers: { Accept: '*/*' } });
  } catch {
    throw new ApiError(0, navigator.onLine ? 'network_error' : 'offline', navigator.onLine
      ? 'The download could not reach the server. Check your connection and try again.'
      : 'You are offline. Downloads need a connection to the PromptShield server.');
  }
  if (!res.ok) {
    let body: { error?: { code?: string; message?: string; request_id?: string } } = {};
    try { body = await res.json(); } catch { /* non-JSON error body */ }
    throw new ApiError(res.status, body.error?.code ?? 'download_failed', body.error?.message ?? `The download failed (HTTP ${res.status}).`, [], body.error?.request_id ?? null);
  }
  const blob = await res.blob();
  if (blob.size === 0) throw new ApiError(500, 'empty_file', 'The server returned an empty file.');
  const filename = filenameFrom(res.headers.get('content-disposition'), fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { filename, size: blob.size };
}
