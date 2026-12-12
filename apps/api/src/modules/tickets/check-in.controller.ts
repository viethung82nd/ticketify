import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import {
  type CheckInResponse,
  type CheckInUndoResponse,
  Permission,
  rolesWith,
  TICKET_LIMITS,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { validationFailed } from '../../common/errors/api-error';
import { CheckInService } from './check-in.service';
import { CheckInDto, CheckInUndoDto } from './dto/check-in.dto';

/**
 * Check-in at the door (ROADMAP 4.7). Staff only; an admin is staff enough to cover for them.
 *
 * Every verdict is HTTP 200 with a `result`, including `NOT_FOUND`: a device at the door wants an
 * answer to put on screen, and "this code does not exist" is as normal an answer as "welcome in".
 * A `400` is kept for a malformed request — neither a token nor a code, or both at once — and a
 * `429` for a member of staff whose typed codes matched no ticket too often (QR scans still work).
 */
@ApiTags('tickets')
@ApiBearerAuth()
@Roles(...rolesWith(Permission.CHECK_IN))
@Controller('tickets')
export class CheckInController {
  constructor(private readonly checkIn: CheckInService) {}

  @Post('check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'result: OK (was ISSUED, now CHECKED_IN) | ALREADY_USED (with checkedInAt) | ' +
      'WRONG_SHOWTIME (a real ticket, another showtime) | VOID | ' +
      'SHOWTIME_ENDED (still ISSUED, showtime over) | ' +
      'TOO_EARLY (still ISSUED, doors not open yet) | NOT_FOUND | ' +
      'UNPAID (a typed booking code still waiting for payment). ' +
      '`ticket` is absent only for NOT_FOUND',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: neither token nor code, both at once, or a bad showtimeId',
  })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: not a STAFF or ADMIN account' })
  @ApiTooManyRequestsResponse({
    description:
      'TOO_MANY_ATTEMPTS: too many typed codes matching no ticket for this staff member ' +
      '(details.retryAfterSeconds). QR tokens are never limited',
  })
  scan(@CurrentUser() staff: AuthUser, @Body() dto: CheckInDto): Promise<CheckInResponse> {
    if (Boolean(dto.token) === Boolean(dto.code)) {
      throw validationFailed([
        { field: 'token', messages: ['Provide either token or code, not both'] },
      ]);
    }
    return this.checkIn.check({
      token: dto.token,
      code: dto.code,
      showtimeId: dto.showtimeId,
      staffId: staff.id,
      staffRole: staff.role,
    });
  }

  @Post('check-in/undo')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'codes: the tickets put back to ISSUED. Only check-ins by this staff member within ' +
      `${TICKET_LIMITS.undoWindowSeconds} s; any other code is left as it is`,
  })
  async undo(
    @CurrentUser() staff: AuthUser,
    @Body() dto: CheckInUndoDto,
  ): Promise<CheckInUndoResponse> {
    return { codes: await this.checkIn.undo(staff.id, dto.codes) };
  }
}
