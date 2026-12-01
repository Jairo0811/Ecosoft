import { AppError } from '../../common/app-error';
import type { authService as AuthService } from './auth.service';
import type { RequestMetadata } from './auth.types';
import type { tokenService as TokenService } from './token.service';

/**
 * Refresh-token rotation under concurrency, against an in-memory store that behaves like the
 * RefreshToken table (unique token hash, compare-and-set on revokedAt). Each test fixes the
 * order in which requests reach the server.
 */
interface Row {
  id: string;
  userId: string;
  familyId: string;
  jti: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

const USER_ID = '11111111-2222-4333-8444-555555555555';
const storedUser = {
  id: USER_ID,
  email: 'ana@ecosoft.test',
  firstName: 'Ana',
  lastName: 'Test',
  organizationId: null,
  authVersion: 1,
  status: 'ACTIVE',
  roles: [],
};

let rows: Row[] = [];
let clock = 0;
/** Lets a test pause a request between its read and its compare-and-set. */
let afterRead: (() => Promise<void>) | null = null;

const matches = (row: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([key, value]) => {
    const field = row[key as keyof Row];
    if (value && typeof value === 'object' && !(value instanceof Date) && 'gt' in value)
      return field instanceof Date && field > (value as { gt: Date }).gt;
    return field === value || (value === null && field === null);
  });

const db = {
  refreshToken: {
    findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
      const row = rows.find((candidate) => candidate.tokenHash === where.tokenHash);
      const found = row ? { ...row, user: storedUser } : null;
      if (afterRead) await afterRead();
      return found;
    }),
    findFirst: jest.fn(({ where }: { where: Record<string, unknown>; orderBy?: unknown }) =>
      Promise.resolve(
        [...rows]
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .find((row) => matches(row, where)) ?? null,
      ),
    ),
    updateMany: jest.fn(
      ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
        const hit = rows.filter((row) => matches(row, where));
        hit.forEach((row) => Object.assign(row, data));
        return Promise.resolve({ count: hit.length });
      },
    ),
    create: jest.fn(({ data }: { data: Omit<Row, 'id' | 'createdAt' | 'revokedAt'> }) => {
      clock += 1;
      const row: Row = {
        ...data,
        id: `rt-${rows.length + 1}`,
        revokedAt: null,
        ipAddress: data.ipAddress ?? null,
        userAgent: data.userAgent ?? null,
        createdAt: new Date(Date.now() - 1_000_000 + clock),
      };
      rows.push(row);
      return Promise.resolve(row);
    }),
  },
  auditLog: { create: jest.fn() },
};
jest.mock('../../config/prisma', () => ({ prisma: db }));

const tab: RequestMetadata = {
  ipAddress: '10.0.0.5',
  userAgent: 'Mozilla/5.0 (EcoSoft browser)',
  correlationId: 'c-tab',
};
const thief: RequestMetadata = {
  ipAddress: '203.0.113.9',
  userAgent: 'curl/8.0',
  correlationId: 'c-thief',
};

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
};

describe('refresh rotation with simultaneous tabs', () => {
  let authService: typeof AuthService;
  let tokenService: typeof TokenService;
  let first: string;

  const familyRevoked = () => rows.every((row) => row.revokedAt !== null);
  const live = () => rows.filter((row) => row.revokedAt === null);

  beforeAll(async () => {
    ({ authService } = await import('./auth.service'));
    ({ tokenService } = await import('./token.service'));
  });

  beforeEach(async () => {
    rows = [];
    clock = 0;
    afterRead = null;
    jest.useRealTimers();
    const familyId = '7b1e2b6c-1d1a-4b51-9f56-1f2a3b4c5d6e';
    const created = tokenService.createRefreshToken(USER_ID, familyId);
    first = created.token;
    await db.refreshToken.create({
      data: {
        userId: USER_ID,
        familyId,
        jti: created.jti,
        tokenHash: tokenService.hash(created.token),
        expiresAt: new Date(Date.now() + 86_400_000),
        ipAddress: tab.ipAddress!,
        userAgent: tab.userAgent!,
      },
    });
  });

  it('second tab arriving after the first rotated: conflict, not theft; the family survives', async () => {
    const winner = await authService.refresh(first, tab);
    expect(await code(authService.refresh(first, { ...tab, correlationId: 'c-tab-2' }))).toBe(
      'REFRESH_CONFLICT',
    );
    expect(familyRevoked()).toBe(false);
    // The browser now holds the winner's cookie; the losing tab's retry succeeds with it.
    expect(await code(authService.refresh(winner.refreshToken, tab))).toBe('OK');
    expect(live()).toHaveLength(1);
  });

  it('both tabs read before either writes: exactly one rotation, the other gets a conflict', async () => {
    let arrived = 0;
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    afterRead = async () => {
      arrived += 1;
      if (arrived === 2) open();
      await gate;
    };
    const results = await Promise.all([
      code(authService.refresh(first, tab)),
      code(authService.refresh(first, tab)),
    ]);
    afterRead = null;
    expect(results.sort()).toEqual(['OK', 'REFRESH_CONFLICT']);
    expect(live()).toHaveLength(1);
    expect(familyRevoked()).toBe(false);
  });

  it('a conflict never issues credentials', async () => {
    await authService.refresh(first, tab);
    const before = rows.length;
    await expect(authService.refresh(first, tab)).rejects.toMatchObject({
      code: 'REFRESH_CONFLICT',
    });
    expect(rows).toHaveLength(before);
  });

  it('the same rotated token presented after the grace window is reuse: the family is revoked', async () => {
    await authService.refresh(first, tab);
    jest.useFakeTimers({ now: Date.now() + 61_000 });
    expect(await code(authService.refresh(first, tab))).toBe('TOKEN_REUSE_DETECTED');
    expect(familyRevoked()).toBe(true);
  });

  it('a thief who rotates first is cut off when the legitimate tab presents the old token', async () => {
    await authService.refresh(first, thief);
    expect(await code(authService.refresh(first, tab))).toBe('TOKEN_REUSE_DETECTED');
    expect(familyRevoked()).toBe(true);
  });

  it('a thief replaying a token the user already rotated is reuse, even inside the window', async () => {
    await authService.refresh(first, tab);
    expect(await code(authService.refresh(first, thief))).toBe('TOKEN_REUSE_DETECTED');
    expect(familyRevoked()).toBe(true);
  });

  it('a token revoked by logout is never accepted and never treated as a concurrent tab', async () => {
    await authService.logout(first, undefined, tab);
    expect(await code(authService.refresh(first, tab))).toBe('TOKEN_REUSE_DETECTED');
    expect(live()).toHaveLength(0);
  });
});
