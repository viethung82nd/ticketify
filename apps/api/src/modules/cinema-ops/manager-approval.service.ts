import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ApprovalErrorCode,
  MANAGER_PIN_LIMITS,
  type ManagerApproval,
  Role,
} from '@ticketify/shared';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PasswordHasher } from '../auth/password/password-hasher';

const invalid = () =>
  apiException(
    HttpStatus.FORBIDDEN,
    ApprovalErrorCode.MANAGER_PIN_INVALID,
    'Manager approval refused: wrong PIN, or not a manager of this cinema',
  );

export const pinKey = (approverKey: string): string => `rl:manager-pin:${approverKey}`;

/**
 * The approval step of every privileged cinema action (MC-5, MC-6): a manager of the cinema
 * re-authenticates with their 6-digit PIN. Either the caller is that manager (manager screens), or
 * a member of staff at the counter types a manager's email and PIN (POS popup). An ADMIN may
 * approve for any cinema.
 *
 * Wrong PINs are rate limited per approver: every attempt is counted before the hash is checked (a
 * burst of parallel guesses cannot slip past), a right PIN gives its hit back. The PIN is never
 * logged, stored in clear or audited.
 */
@Injectable()
export class ManagerApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** Returns the id of the manager who approved; throws 403/409/429 otherwise. */
  async approve(actor: AuthUser, cinemaId: string, approval: ManagerApproval): Promise<string> {
    const approver = approval.managerEmail
      ? await this.prisma.user.findUnique({
          where: { email: approval.managerEmail.trim().toLowerCase() },
          select: { id: true, role: true, lockedAt: true, managerPinHash: true },
        })
      : await this.prisma.user.findUnique({
          where: { id: actor.id },
          select: { id: true, role: true, lockedAt: true, managerPinHash: true },
        });
    const key = pinKey(approver?.id ?? `email:${approval.managerEmail ?? actor.id}`);
    const limit = await this.rateLimit.hit(
      key,
      MANAGER_PIN_LIMITS.attemptsMax,
      MANAGER_PIN_LIMITS.attemptWindowSeconds,
    );
    if (!limit.allowed) {
      throw apiException(
        HttpStatus.TOO_MANY_REQUESTS,
        ApprovalErrorCode.TOO_MANY_ATTEMPTS,
        'Too many wrong PINs; try again later',
        { retryAfterSeconds: limit.retryAfterSeconds },
      );
    }
    if (!approver || approver.lockedAt || !(await this.mayApprove(approver, cinemaId))) {
      // Same time as a real check, so an email that is not a manager is not told apart.
      await this.hasher.burnTime(approval.managerPin);
      throw invalid();
    }
    if (!approver.managerPinHash) {
      throw apiException(
        HttpStatus.CONFLICT,
        ApprovalErrorCode.MANAGER_PIN_NOT_SET,
        'Set a manager PIN first (PUT /me/manager-pin)',
      );
    }
    if (!(await this.hasher.matches(approver.managerPinHash, approval.managerPin))) throw invalid();
    await this.rateLimit.refund(key);
    return approver.id;
  }

  private async mayApprove(user: { id: string; role: string }, cinemaId: string) {
    if (user.role === Role.ADMIN) return true;
    if (user.role !== Role.CINEMA_MANAGER) return false;
    const managed = await this.prisma.cinemaManager.count({
      where: { cinemaId, userId: user.id, unassignedAt: null },
    });
    return managed > 0;
  }
}
