import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { AuthenticatedRequest } from '../../common/decorators/current-user.decorator';
import { cinemaNotFound, CinemasService } from './cinemas.service';

/**
 * Runs after the global JwtAuthGuard and RolesGuard on every `/manager/cinemas/:cinemaId/*` route:
 * the caller must manage `:cinemaId` now (an ADMIN passes for any cinema). The answer is 404
 * CINEMA_NOT_FOUND whether the cinema is someone else's or does not exist, so ids of other
 * cinemas leak nothing. The services then take the cinema from the path, never from the body,
 * and look up rooms, showtimes and bookings only inside it.
 */
@Injectable()
export class CinemaAccessGuard implements CanActivate {
  constructor(private readonly cinemas: CinemasService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest & { params: Record<string, string | undefined> }>();
    const cinemaId = request.params.cinemaId;
    // Fail closed: a route without the parameter, or no identity, never gets through.
    if (!request.user || !cinemaId || !isUUID(cinemaId)) throw cinemaNotFound();
    await this.cinemas.assertAccess(request.user, cinemaId);
    return true;
  }
}
