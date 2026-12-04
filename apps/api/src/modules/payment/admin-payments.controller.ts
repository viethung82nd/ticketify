import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AdminPayment, RecheckResult } from '@ticketify/shared';
import { Role } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminPaymentsService } from './admin-payments.service';
import { AdminPaymentsQueryDto, MarkRefundedDto } from './dto/admin-payments.dto';

/** Payment attempts for the admin (UC-A09). ADMIN only. Nothing here moves money. */
@ApiTags('admin: payments')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(private readonly payments: AdminPaymentsService) {}

  @Get()
  @ApiOkResponse({ description: 'Every attempt of the booking, newest first' })
  list(@Query() query: AdminPaymentsQueryDto): Promise<AdminPayment[]> {
    return this.payments.ofBooking(query.bookingId);
  }

  @Post(':id/recheck')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'The hold expiry, run now: asks VNPay or MoMo, then confirms, expires, or does nothing ' +
      '(`early` while the hold runs; `skipped` or `noop` when another flow got there first)',
  })
  @ApiNotFoundResponse({ description: 'PAYMENT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PAYMENT_NOT_PENDING' })
  recheck(@Param('id', new ParseUUIDPipe()) id: string): Promise<RecheckResult> {
    return this.payments.recheck(id);
  }

  @Post(':id/mark-refunded')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'REFUNDED, with an audit entry; no money moved here (D2)' })
  @ApiNotFoundResponse({ description: 'PAYMENT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PAYMENT_NOT_REFUND_REQUIRED' })
  markRefunded(
    @CurrentUser() admin: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MarkRefundedDto,
  ): Promise<AdminPayment> {
    return this.payments.markRefunded(admin.id, id, dto.note);
  }
}
