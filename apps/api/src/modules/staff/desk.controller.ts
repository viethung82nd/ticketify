import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type ConcessionOrder,
  Permission,
  rolesWith,
  type TicketPrint,
  type StaffLookupHit,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyKey } from '../bookings/idempotency-key.decorator';
import { ConcessionsService } from './concessions.service';
import { DeskService } from './desk.service';
import { BOOKING_ID } from './pos.controller';
import { ConcessionDto, LookupQueryDto, ReprintDto } from './dto/pos.dto';

/** Counter desk work: snacks without a ticket (UC-S02), look-up and paper tickets (UC-S03). */
@ApiTags('staff')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN, or ROOM_OUT_OF_SCOPE for a room not on duty' })
@Roles(...rolesWith(Permission.POS_SELL))
@Controller('staff')
export class DeskController {
  constructor(
    private readonly desk: DeskService,
    private readonly concessions: ConcessionsService,
  ) {}

  @Post('pos/concessions')
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: true })
  @ApiOkResponse({ description: 'The order (201), or the same order again for the same key' })
  @ApiConflictResponse({ description: 'COMBO_OUT_OF_STOCK (details.productIds)' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({
    description:
      'COMBO_NOT_AVAILABLE, CASH_NOT_ENOUGH (details.total), IDEMPOTENCY_KEY_REUSED, CINEMA_INACTIVE',
  })
  sell(
    @CurrentUser() user: AuthUser,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: ConcessionDto,
  ): Promise<ConcessionOrder> {
    return this.concessions.sell(user, idempotencyKey, dto);
  }

  @Get('lookup')
  @ApiOkResponse({
    description: 'Bookings of the staff rooms with this code or phone, newest first',
  })
  lookup(@CurrentUser() user: AuthUser, @Query() query: LookupQueryDto): Promise<StaffLookupHit[]> {
    return this.desk.lookup(user, query.q);
  }

  /** UC-M06: another copy, approved by the cinema's manager (email + PIN) with a reason. */
  @Post('bookings/:id/reprint')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({ description: 'TICKET_CHECKED_IN (3a, details.checkedInAt)' })
  @ApiForbiddenResponse({ description: 'MANAGER_PIN_INVALID' })
  reprint(
    @CurrentUser() user: AuthUser,
    @Param('id', BOOKING_ID) id: string,
    @Body() dto: ReprintDto,
  ): Promise<TicketPrint> {
    return this.desk.reprint(user, id, dto);
  }

  @Get('bookings/:id/print')
  @ApiOkResponse({ description: 'Tickets with QR, how it was paid, who prints; audited' })
  @ApiNotFoundResponse({ description: 'BOOKING_NOT_PRINTABLE: unknown or not CONFIRMED' })
  print(@CurrentUser() user: AuthUser, @Param('id', BOOKING_ID) id: string): Promise<TicketPrint> {
    return this.desk.print(user, id);
  }
}
