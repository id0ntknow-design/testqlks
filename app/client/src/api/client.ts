export type ConflictKind =
  | 'INVENTORY_EXHAUSTED'
  | 'ROOM_OVERLAP'
  | 'ROOM_UNAVAILABLE'
  | 'OTHER_CONFLICT'
  | null;

const INVENTORY_CONFLICT_CODES = new Set([
  'INSUFFICIENT_ROOM_INVENTORY',
  'ROOM_INVENTORY_CLOSED',
  'MISSING_INVENTORY_CALENDAR',
  'P0002',
]);

const OVERLAP_CONFLICT_CODES = new Set(['ROOM_SCHEDULE_OVERLAP', '23P01']);

const ROOM_UNAVAILABLE_CODES = new Set([
  'ASSIGNED_ROOM_NOT_AVAILABLE',
  'ASSIGNED_ROOM_OUT_OF_SERVICE',
]);

/** Normalized API error matching backend `{ error: { code, message, details?, requestId } }`. */
export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
  }

  get isConflict409(): boolean {
    return this.status === 409;
  }

  get conflictKind(): ConflictKind {
    if (this.status !== 409) return null;
    if (INVENTORY_CONFLICT_CODES.has(this.code)) return 'INVENTORY_EXHAUSTED';
    if (OVERLAP_CONFLICT_CODES.has(this.code)) return 'ROOM_OVERLAP';
    if (ROOM_UNAVAILABLE_CODES.has(this.code)) return 'ROOM_UNAVAILABLE';
    return 'OTHER_CONFLICT';
  }
}

export const AUTH_TOKEN_STORAGE_KEY = 'vinastay_jwt_token';

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string | null;
  idempotencyKey?: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
}

function buildQueryString(
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query)) {
    if (val === undefined || val === null || val === '') continue;
    params.set(key, String(val));
  }
  const str = params.toString();
  return str ? `?${str}` : '';
}

/** Sends an authenticated REST request to `/api/v1` and maps error envelopes to `ApiClientError`. */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const token = options.token !== undefined ? options.token : getStoredToken();
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const url = `${path}${buildQueryString(options.query)}`;
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? (parsed as { error?: Record<string, unknown> }).error
        : undefined;

    throw new ApiClientError({
      status: response.status,
      code: typeof errObj?.code === 'string' ? errObj.code : `HTTP_${response.status}`,
      message:
        typeof errObj?.message === 'string'
          ? errObj.message
          : `Yêu cầu thất bại với mã HTTP ${response.status}`,
      details: errObj?.details,
      requestId: typeof errObj?.requestId === 'string' ? errObj.requestId : undefined,
    });
  }

  return parsed as T;
}
