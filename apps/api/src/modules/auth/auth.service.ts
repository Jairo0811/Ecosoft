import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import type { SessionUser } from '@ecosoft/shared';
import { AppError } from '../../common/app-error';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { auditService } from '../audit/audit.service';
import { tokenService } from './token.service';
import type { AuthResult, RequestMetadata } from './auth.types';

const userInclude = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
} satisfies Prisma.UserInclude;

type UserWithRoles = Prisma.UserGetPayload<{ include: typeof userInclude }>;

const toSessionUser = (user: UserWithRoles): SessionUser => ({
  id: user.id,
  email: user.email,
  firstName: user.firstName,
  lastName: user.lastName,
  organizationId: user.organizationId,
  authVersion: user.authVersion,
  roles: user.roles.map(({ role }) => role.code),
  permissions: [
    ...new Set(
      user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.code)),
    ),
  ],
});

const expirationDate = (): Date => {
  const expiresAt = new Date();
  expiresAt.setUTCDate(expiresAt.getUTCDate() + env.REFRESH_TOKEN_TTL_DAYS);
  return expiresAt;
};

async function issueSession(
  user: UserWithRoles,
  metadata: RequestMetadata,
  familyId: string = randomUUID(),
): Promise<AuthResult> {
  const sessionUser = toSessionUser(user);
  const accessToken = tokenService.createAccessToken(sessionUser);
  const refresh = tokenService.createRefreshToken(user.id, familyId);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      familyId,
      jti: refresh.jti,
      tokenHash: tokenService.hash(refresh.token),
      expiresAt: expirationDate(),
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    },
  });

  return { accessToken, refreshToken: refresh.token, user: sessionUser };
}

/**
 * A rotated token presented again is normally theft (RFC 6819 §5.2.2.3): the whole family is
 * revoked. Two tabs of the same browser can however send the same cookie when both refresh at
 * once; if the second request arrives just after the first rotated, it finds the token already
 * revoked. That is treated as a concurrent tab only when all of these hold:
 *  - the token was rotated (it has a successor in its family; logout creates none),
 *  - within REFRESH_ROTATION_GRACE_SECONDS of the rotation,
 *  - the successor was issued to the same user agent and IP as this request.
 * The answer is REFRESH_CONFLICT, which issues nothing: the tab retries with the cookie its
 * browser now holds. A thief (different client) or a late replay still revokes the family.
 */
async function isConcurrentRotation(
  stored: { familyId: string; createdAt: Date; revokedAt: Date },
  metadata: RequestMetadata,
): Promise<boolean> {
  const graceMs = env.REFRESH_ROTATION_GRACE_SECONDS * 1000;
  if (graceMs === 0 || Date.now() - stored.revokedAt.getTime() > graceMs) return false;
  const successor = await prisma.refreshToken.findFirst({
    where: { familyId: stored.familyId, createdAt: { gt: stored.createdAt } },
    orderBy: { createdAt: 'asc' },
    select: { ipAddress: true, userAgent: true },
  });
  return (
    successor !== null &&
    successor.ipAddress === (metadata.ipAddress ?? null) &&
    successor.userAgent === (metadata.userAgent ?? null)
  );
}

let timingHash: Promise<string> | undefined;
/** Same cost as a real password check (bcrypt, 12 rounds) against a throwaway hash. */
const equalizeTiming = async (password: string): Promise<void> => {
  timingHash ??= bcrypt.hash('ecosoft-timing-equalizer', 12);
  await bcrypt.compare(password, await timingHash);
};

export const authService = {
  async login(email: string, password: string, metadata: RequestMetadata): Promise<AuthResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: userInclude,
    });

    const denied = async (userId?: string, organizationId?: string): Promise<never> => {
      await auditService.record({
        userId,
        organizationId,
        action: 'LOGIN',
        module: 'Identity',
        result: 'DENIED',
        ...metadata,
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos.');
    };

    // Every rejection path spends one bcrypt comparison, so response time does not reveal
    // whether an account exists, is locked or is inactive (user enumeration by timing).
    if (!user) {
      await equalizeTiming(password);
      return denied();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await equalizeTiming(password);
      return denied(user.id, user.organizationId ?? undefined);
    }
    if (user.status !== 'ACTIVE') {
      await equalizeTiming(password);
      return denied(user.id, user.organizationId ?? undefined);
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatches) {
      const attempts = user.failedLoginAttempts + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: attempts >= 5 ? 0 : attempts,
          lockedUntil: attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null,
        },
      });
      return denied(user.id, user.organizationId ?? undefined);
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    const result = await issueSession(user, metadata);
    await auditService.record({
      userId: user.id,
      organizationId: user.organizationId ?? undefined,
      action: 'LOGIN',
      module: 'Identity',
      result: 'SUCCESS',
      ...metadata,
    });
    return result;
  },

  async refresh(rawToken: string, metadata: RequestMetadata): Promise<AuthResult> {
    const claims = tokenService.verifyRefreshToken(rawToken);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: tokenService.hash(rawToken) },
      include: { user: { include: userInclude } },
    });

    if (!stored || stored.userId !== claims.sub || stored.familyId !== claims.familyId) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'La sesión no es válida o expiró.');
    }
    if (stored.revokedAt) {
      if (await isConcurrentRotation({ ...stored, revokedAt: stored.revokedAt }, metadata)) {
        throw new AppError(
          401,
          'REFRESH_CONFLICT',
          'La sesión se renovó en otra pestaña. Reintente la operación.',
        );
      }
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new AppError(401, 'TOKEN_REUSE_DETECTED', 'La sesión fue revocada por seguridad.');
    }
    if (stored.expiresAt <= new Date() || stored.user.status !== 'ACTIVE') {
      throw new AppError(401, 'SESSION_EXPIRED', 'La sesión expiró.');
    }

    // Atomic rotation (compare-and-set): only one request may consume this refresh token.
    // Two simultaneous refreshes used to both succeed and fork the token family.
    const consumed = await prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new AppError(
        401,
        'REFRESH_CONFLICT',
        'La sesión se renovó en otra pestaña. Reintente la operación.',
      );
    }
    return issueSession(stored.user, metadata, stored.familyId);
  },

  /**
   * Revokes the refresh token presented in the cookie. It does not require a valid access token:
   * an expired access token must not leave a live refresh session behind after "Cerrar sesión".
   */
  async logout(
    rawToken: string | undefined,
    actor: SessionUser | undefined,
    metadata: RequestMetadata,
  ): Promise<void> {
    let userId = actor?.id;
    let organizationId = actor?.organizationId ?? undefined;
    if (rawToken) {
      const tokenHash = tokenService.hash(rawToken);
      const stored = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { userId: true, user: { select: { organizationId: true } } },
      });
      // A token that belongs to someone else than the bearer identity is left untouched.
      if (stored && (!actor || stored.userId === actor.id)) {
        await prisma.refreshToken.updateMany({
          where: { tokenHash, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        userId ??= stored.userId;
        organizationId ??= stored.user.organizationId ?? undefined;
      }
    }
    if (!userId) return;
    await auditService.record({
      userId,
      organizationId,
      action: 'LOGOUT',
      module: 'Identity',
      result: 'SUCCESS',
      ...metadata,
    });
  },
};
