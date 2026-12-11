import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthErrorCode, Role } from '@ticketify/shared';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { apiException } from '../errors/api-error';

/**
 * Global guard (APP_GUARD), after `RolesGuard` (multi-cinema MC-4). Access tokens are stateless and
 * live 15 minutes, so a member of staff an admin or manager just suspended, or moved to another
 * role, could otherwise keep acting until theirs expires. On every `@Roles` route called with a
 * token whose role is not USER, the account is read again (one primary-key lookup):
 * - locked → `401 ACCOUNT_LOCKED`;
 * - gone, or its role is no longer the token's → `403 FORBIDDEN` (sign in again).
 * Customer routes (no `@Roles`, or role USER) are not slowed down.
 */
const SESSION_TX = { maxWait: 2_000, timeout: 5_000 } as const;

@Injectable()
export class StaffSessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!user || user.role === Role.USER) return true;

    // In a transaction only for its maxWait: with the pool saturated, the request answers
    // 503 DATABASE_BUSY within 2 s like the handlers do, instead of queueing for a connection.
    const account = await this.prisma.$transaction(
      (tx) =>
        tx.user.findUnique({ where: { id: user.id }, select: { role: true, lockedAt: true } }),
      SESSION_TX,
    );
    if (account?.lockedAt) {
      throw apiException(HttpStatus.UNAUTHORIZED, AuthErrorCode.ACCOUNT_LOCKED, 'Account locked');
    }
    if (!account || account.role !== user.role) {
      throw apiException(
        HttpStatus.FORBIDDEN,
        AuthErrorCode.FORBIDDEN,
        'Your role changed: sign in again',
      );
    }
    return true;
  }
}
