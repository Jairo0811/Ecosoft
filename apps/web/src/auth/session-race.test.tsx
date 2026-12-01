import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { apiClient, authStorage } from '../api/client';
import { queryClient } from '../api/queryClient';
import { AuthProvider, useAuth } from './AuthContext';

/**
 * Deterministic races between token refresh and identity changes in one tab.
 *
 * The fake server keeps a browser-like cookie jar: a request carries the jar's refresh cookie
 * at send time, the server rotates it as soon as the request arrives, and the new cookie only
 * replaces the jar when the (possibly delayed) response is delivered. Responses are held and
 * released by the test, so every interleaving is reproduced exactly.
 */
type Who = 'a' | 'b';
interface Call {
  url: string;
  authorization: string | null;
  cookie: string | null;
}

const orgOf: Record<Who, string> = { a: 'Org A', b: 'Org B' };
const sessionUser = (who: Who) => ({
  id: `user-${who}`,
  email: `${who}@ecosoft.test`,
  firstName: who,
  lastName: 'Test',
  organizationId: orgOf[who],
  authVersion: 1,
  roles: ['COMPANY_ADMIN'],
  permissions: ['analytics.read'],
});

const server = {
  jar: null as string | null,
  calls: [] as Call[],
  owners: new Map<string, Who>(),
  rotated: new Set<string>(),
  revoked: new Set<string>(),
  expired: new Set<string>(),
  issuedByRefresh: [] as { cookie: string; token: string }[],
  reuseDetections: 0,
  seq: 0,
  held: [] as (() => void)[],
  holdRefresh: false,
  holdReport: false,
  expireLoginTokens: false,
};

const reply = (config: InternalAxiosRequestConfig, status: number, data: unknown = {}) => {
  const response = { status, statusText: String(status), headers: {}, config, data };
  return status >= 400
    ? Promise.reject(new AxiosError(`HTTP ${status}`, String(status), config, undefined, response))
    : Promise.resolve(response as AxiosResponse);
};

/** Delivers now, or parks the delivery until the test calls `release()`. */
const deliver = (hold: boolean, finish: () => Promise<AxiosResponse>) =>
  hold
    ? new Promise<AxiosResponse>((resolve, reject) =>
        server.held.push(() => void finish().then(resolve, reject)),
      )
    : finish();

const tokenOwner = (authorization: string | null): Who | null => {
  const token = authorization?.replace('Bearer ', '') ?? '';
  return token.startsWith('a-') ? 'a' : token.startsWith('b-') ? 'b' : null;
};

const installServer = () => {
  apiClient.defaults.adapter = (config: InternalAxiosRequestConfig) => {
    const headers = config.headers as Record<string, unknown>;
    const authorization = (headers.Authorization as string | undefined) ?? null;
    const call = { url: String(config.url), authorization, cookie: server.jar };
    server.calls.push(call);
    const token = authorization?.replace('Bearer ', '') ?? '';

    if (call.url === '/auth/login') {
      const { email } = JSON.parse(config.data as string) as { email: string };
      const who = email.startsWith('a') ? 'a' : 'b';
      server.seq += 1;
      const cookie = `r-${who}-${server.seq}`;
      const access = `${who}-t${server.seq}`;
      server.owners.set(cookie, who);
      if (server.expireLoginTokens) server.expired.add(access);
      server.jar = cookie;
      return reply(config, 200, { accessToken: access, user: sessionUser(who) });
    }
    if (call.url === '/auth/refresh') {
      // The server handles the request on arrival; only the response may be late.
      const cookie = call.cookie;
      let finish: () => Promise<AxiosResponse>;
      if (!cookie || server.revoked.has(cookie)) {
        finish = () => reply(config, 401, { code: 'INVALID_REFRESH_TOKEN' });
      } else if (server.rotated.has(cookie)) {
        server.reuseDetections += 1;
        finish = () => reply(config, 401, { code: 'REFRESH_TOKEN_REUSED' });
      } else {
        const who = server.owners.get(cookie)!;
        server.rotated.add(cookie);
        server.seq += 1;
        const next = `r-${who}-${server.seq}`;
        const access = `${who}-t${server.seq}`;
        server.owners.set(next, who);
        server.issuedByRefresh.push({ cookie: next, token: access });
        finish = () => {
          server.jar = next; // Set-Cookie takes effect when the response arrives
          return reply(config, 200, { accessToken: access, user: sessionUser(who) });
        };
      }
      return deliver(server.holdRefresh, finish);
    }
    if (call.url === '/auth/logout') {
      const cookie = call.cookie;
      if (cookie && server.rotated.has(cookie)) server.reuseDetections += 1;
      else if (cookie) server.revoked.add(cookie);
      server.jar = null;
      return reply(config, 204);
    }
    if (call.url === '/dashboard' || call.url === '/report') {
      const finish = () => {
        const who = tokenOwner(authorization);
        return !who || server.expired.has(token)
          ? reply(config, 401)
          : reply(config, 200, { owner: orgOf[who] });
      };
      return deliver(call.url === '/report' && server.holdReport, finish);
    }
    return reply(config, 200);
  };
};

function Dashboard() {
  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiClient.get<{ owner: string }>('/dashboard').then((r) => r.data),
  });
  return <p>{isPending ? 'cargando' : isError ? 'error' : `datos de ${data?.owner}`}</p>;
}

function Harness() {
  const { user, login, logout } = useAuth();
  return (
    <>
      <p>usuario: {user?.email ?? 'ninguno'}</p>
      {user && <Dashboard />}
      <button onClick={() => void login('a@ecosoft.test', 'secret-password')}>login A</button>
      <button onClick={() => void login('b@ecosoft.test', 'secret-password')}>login B</button>
      <button onClick={() => void logout()}>logout</button>
      <button onClick={() => void apiClient.get('/report').catch(() => undefined)}>informe</button>
    </>
  );
}

const renderHarness = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Harness />
      </AuthProvider>
    </QueryClientProvider>,
  );

const click = (label: string) => act(() => screen.getByText(label).click());
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const release = async () => {
  await act(async () => {
    const pending = server.held;
    server.held = [];
    pending.forEach((run) => run());
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await settle();
};
const callsTo = (url: string) => server.calls.filter((call) => call.url === url);

describe('refresh races against logout and identity changes', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    queryClient.clear();
    Object.assign(server, {
      jar: null,
      calls: [],
      owners: new Map(),
      rotated: new Set(),
      revoked: new Set(),
      expired: new Set(),
      issuedByRefresh: [],
      reuseDetections: 0,
      seq: 0,
      held: [],
      holdRefresh: false,
      holdReport: false,
      expireLoginTokens: false,
    });
    installServer();
  });

  it('a refresh that completes after logout restores no token and replays nothing', async () => {
    renderHarness();
    await screen.findByText('usuario: ninguno');
    server.expireLoginTokens = true;
    server.holdRefresh = true;
    click('login A');
    await waitFor(() => expect(callsTo('/auth/refresh')).toHaveLength(1));

    click('logout');
    await screen.findByText('usuario: ninguno');
    await release();
    await settle();

    const late = server.issuedByRefresh[0]!;
    expect(authStorage.getToken()).toBeNull();
    expect(
      server.calls.filter((call) => call.authorization === `Bearer ${late.token}`),
    ).toHaveLength(0);
    // Logout revoked the cookie the browser actually holds, not the one already rotated
    // (which the server would treat as a stolen refresh token).
    expect(server.reuseDetections).toBe(0);
    expect(server.revoked.has(late.cookie)).toBe(true);
    expect(screen.getByText('usuario: ninguno')).toBeInTheDocument();
  });

  it("a refresh of user A that completes after user B signs in never replaces B's credentials", async () => {
    renderHarness();
    await screen.findByText('usuario: ninguno');
    server.expireLoginTokens = true;
    server.holdRefresh = true;
    click('login A');
    await waitFor(() => expect(callsTo('/auth/refresh')).toHaveLength(1));

    click('logout');
    await screen.findByText('usuario: ninguno');
    server.expireLoginTokens = false;
    server.holdRefresh = false;
    click('login B');
    await release();
    await screen.findByText('usuario: b@ecosoft.test');
    await screen.findByText('datos de Org B');

    expect(authStorage.getToken()).toMatch(/^b-/);
    expect(server.jar).toMatch(/^r-b-/);
    const loginB = server.calls.map((call) => call.url).lastIndexOf('/auth/login');
    const afterB = server.calls.slice(loginB + 1).filter((call) => call.url === '/dashboard');
    expect(afterB.length).toBeGreaterThan(0);
    expect(afterB.every((call) => tokenOwner(call.authorization) === 'b')).toBe(true);
    expect(screen.queryByText('datos de Org A')).not.toBeInTheDocument();
    expect(server.reuseDetections).toBe(0);
  });

  it("a late 401 of user A's request is not refreshed or replayed with user B's session", async () => {
    renderHarness();
    await screen.findByText('usuario: ninguno');
    click('login A');
    await screen.findByText('datos de Org A');
    server.holdReport = true;
    click('informe');
    await waitFor(() => expect(callsTo('/report')).toHaveLength(1));

    click('logout');
    await screen.findByText('usuario: ninguno');
    click('login B');
    await screen.findByText('datos de Org B');
    server.expired.add(callsTo('/report')[0]!.authorization!.replace('Bearer ', ''));
    await release();
    await settle();

    expect(callsTo('/auth/refresh')).toHaveLength(0);
    expect(
      callsTo('/report').filter((call) => tokenOwner(call.authorization) === 'b'),
    ).toHaveLength(0);
    expect(authStorage.getToken()).toMatch(/^b-/);
    expect(server.jar).toMatch(/^r-b-/);
    expect(screen.getByText('usuario: b@ecosoft.test')).toBeInTheDocument();
  });
});
