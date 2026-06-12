import { requestUrl } from 'obsidian';
import { FixeiSettings, SyncChangesResponse } from './types';

export class FixeiApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, '') + path;
}

export async function fetchSyncChanges(
  settings: FixeiSettings,
  opts: { since?: string | null; cursor?: string | null; limit?: number } = {},
): Promise<SyncChangesResponse> {
  const params = new URLSearchParams();
  if (opts.since) params.set('since', opts.since);
  if (opts.cursor) params.set('cursor', opts.cursor);
  if (opts.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  const url = joinUrl(settings.apiBaseUrl, '/api/sync/changes/') + (qs ? '?' + qs : '');

  // `requestUrl` do Obsidian bypassa CORS no mobile e desktop, diferente de
  // `fetch` puro. Tratamos status >= 400 como erro explicitamente porque o
  // requestUrl rejeita por padrão e dificulta ler o body do erro.
  const resp = await requestUrl({
    url,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${settings.apiToken}`,
      Accept: 'application/json',
    },
    throw: false,
  });

  if (resp.status >= 400) {
    let msg: string;
    try {
      msg = (resp.json && (resp.json.detail || resp.json.error)) || resp.text || `HTTP ${resp.status}`;
    } catch {
      msg = resp.text || `HTTP ${resp.status}`;
    }
    throw new FixeiApiError(String(msg), resp.status);
  }

  return resp.json as SyncChangesResponse;
}

export async function fetchAttachmentBytes(
  settings: FixeiSettings,
  itemUid: string,
  attUid: string,
): Promise<ArrayBuffer> {
  const url = joinUrl(settings.apiBaseUrl, `/api/items/${itemUid}/attachments/${attUid}/`);
  const resp = await requestUrl({
    url,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${settings.apiToken}`,
    },
    throw: false,
  });
  if (resp.status >= 400) {
    throw new FixeiApiError(resp.text || `HTTP ${resp.status}`, resp.status);
  }
  return resp.arrayBuffer;
}
