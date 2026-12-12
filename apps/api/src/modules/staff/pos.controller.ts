import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type Booking, Permission, type PosCheckoutResult, rolesWith } from '@ticketify/shared';
import type { Response } from 'express';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { validationFailed } from '../../common/errors/api-error';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyKey } from '../bookings/idempotency-key.decorator';
import { PosCheckoutDto, PosHoldDto } from './dto/pos.dto';
import { PosService } from './pos.service';

/** A malformed booking id is `400 VALIDATION_FAILED`, as on `/bookings/:id`. */
export const BOOKING_ID = new ParseUUIDPipe({
  exceptionFactory: () => validationFailed([{ field: 'id', messages: ['id must be a UUID'] }]),
});

/** The counter (UC-S01): hold seats for a walk-in customer, take the money, print. */
@ApiTags('staff')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN, or ROOM_OUT_OF_SCOPE for a room not on duty' })
@Roles(...rolesWith(Permission.POS_SELL))
@Controller('staff/pos/bookings')
export class PosController {
  constructor(private readonly pos: PosService) {}

  @Post()
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: true })
  @ApiOkResponse({
    description:
      'Same as POST /bookings (201 new, 200 replay; same 409/422 errors) with channel POS, up ' +
      'to 10 seats, no voucher and no rate limit. 409 POS_SHIFT_REQUIRED without an open shift ' +
      "at the showtime's cinema",
  })
  async hold(
    @CurrentUser() user: AuthUser,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: PosHoldDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Booking> {
    const result = await this.pos.hold(user, {
      showtimeId: dto.showtimeId,
      seatIds: dto.seatIds,
      comboItems: dto.comboItems ?? [],
      customerPhone: dto.customerPhone ?? null,
      idempotencyKey,
    });
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.booking;
  }

  @Post(':id/checkout')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'Booking CONFIRMED, tickets ISSUED, payment CASH/CARD_POS SUCCESS. Pressed again: the ' +
      'same result',
  })
  @ApiConflictResponse({
    description:
      'POS_BOOKING_NOT_PAYABLE: hold over or seats lost; POS_SHIFT_REQUIRED: no open shift',
  })
  @ApiUnprocessableEntityResponse({
    description: 'CASH_NOT_ENOUGH (details.total), ORPHAN_SEAT, DISCOUNT_TOO_LARGE',
  })
  checkout(
    @CurrentUser() user: AuthUser,
    @Param('id', BOOKING_ID) id: string,
    @Body() dto: PosCheckoutDto,
  ): Promise<PosCheckoutResult> {
    return this.pos.checkout(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Cart dropped: seats released (as DELETE /bookings/:id)' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', BOOKING_ID) id: string): Promise<void> {
    return this.pos.cancel(user, id);
  }
}
