import axios, { type InternalAxiosRequestConfig } from 'axios';
import type { SessionUser } from '@ecosoft/shared';

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1';
const tokenKey = 'ecosoft_access_token';
const asError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error('Error inesperado en la comunicación con la API.');

export const SESSION_EXPIRED_EVENT = 'ecosoft:session-expired';
export const trustedWebHeaders = { 'X-Requested-With': 'EcoSoftWeb' } as const;

const sessionHintKey = 'ecosoft_session_hint';

/**
 * The access token lives in sessionStorage (per tab). The session hint is a non-sensitive flag
 * in localStorage (no token, no identity) meaning "a refresh cookie may exist": without it a
 * cold visit skips the silent refresh that would only produce a 401. If storage is blocked the
 * hint reads as present, preserving the previous behaviour.
 */
export const authStorage = {
  getToken: () => sessionStorage.getItem(tokenKey),
  setToken: (token: string) => sessionStorage.setItem(tokenKey, token),
  clear: () => sessionStorage.removeItem(tokenKey),
  hasSessionHint: () => {
    try {
      return localStorage.getItem(sessionHintKey) === '1';
    } catch {
      return true;
    }
  },
  setSessionHint: (present: boolean) => {
    try {
      if (present) localStorage.setItem(sessionHintKey, '1');
      else localStorage.removeItem(sessionHintKey);
    } catch {
      // Storage unavailable: the hint is only an optimization.
    }
  },
};

export const apiClient = axios.create({ baseURL: apiUrl, withCredentials: true });

/**
 * Session epoch: incremented whenever this tab's identity changes (sign-in, logout, expiry).
 * Work started in an earlier epoch (a request, a token refresh) may finish late, but it can
 * never store a token, end the current session or be replayed with the current credentials.
 */
let sessionEpoch = 0;

/** Ends the local session: in-flight work of the previous identity becomes stale. */
export const endLocalSession = () => {
  sessionEpoch += 1;
  authStorage.clear();
};

/** Installs the access token of a new sign-in in a fresh epoch. */
export const beginSession = (accessToken: string) => {
  sessionEpoch += 1;
  authStorage.setToken(accessToken);
};

/**
 * Requests that read or replace the httpOnly refresh cookie (refresh, logout, login) run one at
 * a time in this tab. Otherwise a slow refresh response could set the previous user's cookie
 * after a new sign-in, or a logout could present a cookie that a pending refresh already
 * rotated (which the API rightly treats as a stolen token).
 */
let cookieOperations: Promise<unknown> = Promise.resolve();
export const runCookieOperation = <T>(operation: () => Promise<T>): Promise<T> => {
  const run = cookieOperations.then(operation, operation);
  cookieOperations = run.catch(() => undefined);
  return run;
};
/** A cookie operation that hangs must not block the next sign-in forever. */
export const COOKIE_OPERATION_TIMEOUT_MS = 15_000;

/** A refresh that completed after the session it belonged to had ended. */
export class StaleSessionError extends Error {
  constructor() {
    super('La sesión cambió mientras se renovaba el acceso.');
    this.name = 'StaleSessionError';
  }
}

type RetriableConfig = InternalAxiosRequestConfig & {
  _retried?: boolean;
  /** Session epoch in which the request was first sent. */
  _epoch?: number;
};

apiClient.interceptors.request.use((config: RetriableConfig) => {
  const token = authStorage.getToken();
  if (!config._retried) config._epoch = sessionEpoch;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/**
 * Endpoints whose 401 must never trigger a silent refresh: credentials are wrong, the
 * refresh itself failed or the user is leaving. `/auth/me` is intentionally NOT listed so
 * that restoring a tab with an expired access token recovers through the refresh cookie.
 */
const nonRefreshable = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/invitations/'];

let refreshInProgress: {
  epoch: number;
  promise: Promise<{ accessToken: string; user: SessionUser }>;
} | null = null;

const isRefreshConflict = (error: unknown) =>
  axios.isAxiosError<{ code?: string }>(error) && error.response?.data?.code === 'REFRESH_CONFLICT';

const postRefresh = () =>
  apiClient.post<{ accessToken: string; user: SessionUser }>(
    '/auth/refresh',
    {},
    { headers: trustedWebHeaders, timeout: COOKIE_OPERATION_TIMEOUT_MS },
  );

/**
 * Rotates the refresh cookie once; concurrent callers in this tab and epoch share the request.
 * If another tab rotated the shared cookie at the same moment the server answers
 * REFRESH_CONFLICT: the browser already holds the winner's cookie, so one retry recovers.
 * A result that arrives after the session changed is discarded (StaleSessionError).
 */
export const refreshSession = (): Promise<{ accessToken: string; user: SessionUser }> => {
  if (refreshInProgress?.epoch === sessionEpoch) return refreshInProgress.promise;
  const epoch = sessionEpoch;
  const promise = runCookieOperation(() =>
    postRefresh().catch(async (error: unknown) => {
      if (!isRefreshConflict(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return postRefresh();
    }),
  )
    .then(({ data }) => {
      if (epoch !== sessionEpoch) throw new StaleSessionError();
      authStorage.setToken(data.accessToken);
      return data;
    })
    .finally(() => {
      if (refreshInProgress?.promise === promise) refreshInProgress = null;
    });
  refreshInProgress = { epoch, promise };
  return promise;
};

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || error.response?.status !== 401 || !error.config) {
      return Promise.reject(asError(error));
    }
    const original = error.config as RetriableConfig;
    if (original._retried || nonRefreshable.some((path) => original.url?.includes(path))) {
      return Promise.reject(error);
    }
    // A 401 for a request of an ended session is final: refreshing now would use the current
    // identity's cookie and replay the old request with the new identity's credentials.
    if (original._epoch !== sessionEpoch) return Promise.reject(error);
    original._retried = true;

    let accessToken: string;
    try {
      ({ accessToken } = await refreshSession());
    } catch (refreshError) {
      // Only terminate the session that issued this request, and only if it is still the
      // current one: a stale refresh or a late failure must not log out a newer identity.
      if (!(refreshError instanceof StaleSessionError) && original._epoch === sessionEpoch) {
        endLocalSession();
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      }
      return Promise.reject(asError(refreshError));
    }
    if (original._epoch !== sessionEpoch) return Promise.reject(error);
    // Errors of the replayed request (403, 500…) are reported as-is and never end the session.
    original.headers.Authorization = `Bearer ${accessToken}`;
    return apiClient.request(original);
  },
);
