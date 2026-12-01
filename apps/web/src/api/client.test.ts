import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import {
  SESSION_EXPIRED_EVENT,
  StaleSessionError,
  apiClient,
  authStorage,
  beginSession,
  endLocalSession,
  refreshSession,
} from './client';

type Handler = (config: InternalAxiosRequestConfig) => { status: number; data?: unknown };

const respond = (config: InternalAxiosRequestConfig, status: number, data: unknown = {}) => {
  const response = {
    status,
    data,
    statusText: String(status),
    headers: {},
    config,
  } satisfies AxiosResponse;
  if (status >= 400) {
    return Promise.reject(
      new AxiosError(`HTTP ${status}`, String(status), config, undefined, response),
    );
  }
  return Promise.resolve(response);
};

const useServer = (handler: Handler) => {
  const calls: { url: string; authorization?: string }[] = [];
  apiClient.defaults.adapter = (config) => {
    const headers = AxiosHeaders.from(config.headers);
    calls.push({ url: config.url ?? '', authorization: headers.get('Authorization') as string });
    const { status, data } = handler(config);
    return respond(config, status, data);
  };
  return calls;
};

const user = (id: string) => ({
  id,
  email: `${id}@ecosoft.test`,
  firstName: id,
  lastName: 'Test',
  organizationId: null,
  authVersion: 1,
  roles: [],
  permissions: [],
});

describe('apiClient session handling', () => {
  let expired: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    sessionStorage.clear();
    expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
  });
  afterEach(() => window.removeEventListener(SESSION_EXPIRED_EVENT, expired));

  it('shares a single refresh between concurrent 401 responses and replays with the new token', async () => {
    authStorage.setToken('old');
    let refreshes = 0;
    const calls = useServer((config) => {
      if (config.url === '/auth/refresh') {
        refreshes += 1;
        return { status: 200, data: { accessToken: 'new', user: user('a') } };
      }
      const auth = AxiosHeaders.from(config.headers).get('Authorization');
      return auth === 'Bearer new' ? { status: 200, data: { ok: true } } : { status: 401 };
    });

    const [first, second] = await Promise.all([apiClient.get('/bids'), apiClient.get('/auctions')]);
    expect(first.data).toEqual({ ok: true });
    expect(second.data).toEqual({ ok: true });
    expect(refreshes).toBe(1);
    expect(authStorage.getToken()).toBe('new');
    expect(calls.filter((call) => call.authorization === 'Bearer new')).toHaveLength(2);
    expect(expired).not.toHaveBeenCalled();
  });

  it('ends the session when the refresh fails', async () => {
    authStorage.setToken('old');
    useServer(() => ({ status: 401 }));
    await expect(apiClient.get('/bids')).rejects.toBeInstanceOf(Error);
    expect(authStorage.getToken()).toBeNull();
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('does not log out a newer identity because of a late 401 from the previous one', async () => {
    authStorage.setToken('token-user-a');
    useServer((config) => {
      if (config.url === '/auth/refresh') {
        // Meanwhile user B signed in on this tab.
        beginSession('token-user-b');
        return { status: 401 };
      }
      return { status: 401 };
    });
    await expect(apiClient.get('/bids')).rejects.toBeInstanceOf(Error);
    expect(authStorage.getToken()).toBe('token-user-b');
    expect(expired).not.toHaveBeenCalled();
  });

  it('keeps the session when the replayed request is forbidden', async () => {
    authStorage.setToken('old');
    useServer((config) =>
      config.url === '/auth/refresh'
        ? { status: 200, data: { accessToken: 'new', user: user('a') } }
        : AxiosHeaders.from(config.headers).get('Authorization') === 'Bearer new'
          ? { status: 403 }
          : { status: 401 },
    );
    await expect(apiClient.get('/audit')).rejects.toMatchObject({ response: { status: 403 } });
    expect(authStorage.getToken()).toBe('new');
    expect(expired).not.toHaveBeenCalled();
  });

  it('never tries to refresh failed credentials', async () => {
    let refreshes = 0;
    useServer((config) => {
      if (config.url === '/auth/refresh') refreshes += 1;
      return { status: 401 };
    });
    await expect(apiClient.post('/auth/login', {})).rejects.toBeInstanceOf(Error);
    expect(refreshes).toBe(0);
    expect(expired).not.toHaveBeenCalled();
  });

  it('retries once when another tab rotated the refresh cookie at the same time', async () => {
    authStorage.setToken('old');
    let refreshes = 0;
    useServer((config) => {
      if (config.url === '/auth/refresh') {
        refreshes += 1;
        return refreshes === 1
          ? { status: 401, data: { code: 'REFRESH_CONFLICT' } }
          : { status: 200, data: { accessToken: 'new', user: user('a') } };
      }
      return AxiosHeaders.from(config.headers).get('Authorization') === 'Bearer new'
        ? { status: 200, data: { ok: true } }
        : { status: 401 };
    });
    await expect(apiClient.get('/bids')).resolves.toMatchObject({ data: { ok: true } });
    expect(refreshes).toBe(2);
    expect(expired).not.toHaveBeenCalled();
  });
  it('does not share a refresh of an ended session with the next one', async () => {
    authStorage.setToken('token-user-a');
    const pending: Array<() => void> = [];
    let refreshes = 0;
    apiClient.defaults.adapter = (config) => {
      refreshes += 1;
      const token = refreshes === 1 ? 'late-a' : 'fresh-b';
      return new Promise((resolve) => {
        pending.push(() =>
          resolve({
            status: 200,
            statusText: '200',
            headers: {},
            config,
            data: { accessToken: token, user: user(token) },
          }),
        );
      });
    };
    const stale = refreshSession();
    endLocalSession();
    beginSession('token-user-b');
    const current = refreshSession();
    expect(current).not.toBe(stale);
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending.shift()!();
    await expect(stale).rejects.toBeInstanceOf(StaleSessionError);
    expect(authStorage.getToken()).toBe('token-user-b');
    // The new session's refresh ran only after the stale one settled (cookie operations queue).
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending.shift()!();
    await expect(current).resolves.toMatchObject({ accessToken: 'fresh-b' });
    expect(authStorage.getToken()).toBe('fresh-b');
    expect(expired).not.toHaveBeenCalled();
  });

  it('does not replay a request whose session ended while its refresh was in flight', async () => {
    authStorage.setToken('old');
    let releaseRefresh: () => void = () => undefined;
    const calls = useServer(() => ({ status: 401 }));
    const adapter = apiClient.defaults.adapter as (
      config: InternalAxiosRequestConfig,
    ) => Promise<AxiosResponse>;
    apiClient.defaults.adapter = (config) => {
      if (config.url !== '/auth/refresh') return adapter(config);
      calls.push({ url: '/auth/refresh' });
      return new Promise((resolve) => {
        releaseRefresh = () =>
          resolve({
            status: 200,
            statusText: '200',
            headers: {},
            config,
            data: { accessToken: 'late', user: user('a') },
          });
      });
    };
    const request = apiClient.get('/bids');
    await vi.waitFor(() => expect(calls.some((call) => call.url === '/auth/refresh')).toBe(true));
    endLocalSession();
    releaseRefresh();
    await expect(request).rejects.toBeInstanceOf(Error);
    expect(authStorage.getToken()).toBeNull();
    expect(calls.filter((call) => call.url === '/bids')).toHaveLength(1);
    expect(expired).not.toHaveBeenCalled();
  });
});
