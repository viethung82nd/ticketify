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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type BookingCase,
  type ExchangeResult,
  Permission,
  type RefundRequestView,
  Role,
  rolesWith,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  ApproveRefundDto,
  CreateRefundRequestDto,
  ExchangeDto,
  RefundListQueryDto,
  RefundNowDto,
  RejectRefundDto,
} from './dto/refund.dto';
import { ExchangesService } from './exchanges.service';
import { RefundsService } from './refunds.service';

const uuid = new ParseUUIDPipe();

/** UC-M04 (and the booking lookup UC-M05/M06/M09 start from), manager side. */
@ApiTags('manager: refunds')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, BOOKING_NOT_FOUND (also another cinema)' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId')
export class ManagerRefundsController {
  constructor(
    private readonly refunds: RefundsService,
    private readonly exchanges: ExchangesService,
  ) {}

  /** UC-M05: move a paid booking to other seats / another showtime of the cinema. */
  @Post('exchanges')
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({ description: 'MANAGER_PIN_INVALID' })
  @ApiConflictResponse({
    description:
      'BOOKING_NOT_EXCHANGEABLE, TICKET_CHECKED_IN, SEATS_NOT_AVAILABLE, SHOWTIME_STARTED',
  })
  @ApiUnprocessableEntityResponse({
    description: 'SEAT_COUNT_MISMATCH, ORPHAN_SEAT, PAYMENT_REQUIRED, CASH_NOT_ENOUGH',
  })
  exchange(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Body() dto: ExchangeDto,
  ): Promise<ExchangeResult> {
    return this.exchanges.exchange(actor, cinemaId, dto);
  }

  @Get('bookings/:code')
  bookingCase(
    @Param('cinemaId') cinemaId: string,
    @Param('code') code: string,
  ): Promise<BookingCase> {
    return this.refunds.bookingCase(cinemaId, code);
  }

  @Get('refund-requests')
  list(
    @Param('cinemaId') cinemaId: string,
    @Query() query: RefundListQueryDto,
  ): Promise<RefundRequestView[]> {
    return this.refunds.list(cinemaId, query.status);
  }

  @Post('refund-requests/:requestId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({ description: 'MANAGER_PIN_INVALID' })
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_ATTEMPTS' })
  @ApiConflictResponse({ description: 'BOOKING_NOT_REFUNDABLE' })
  @ApiUnprocessableEntityResponse({ description: 'REFUND_POLICY_VIOLATION (exceptionReason)' })
  approve(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('requestId', uuid) requestId: string,
    @Body() dto: ApproveRefundDto,
  ): Promise<RefundRequestView> {
    return this.refunds.approve(actor, cinemaId, requestId, dto);
  }

  @Post('refund-requests/:requestId/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('requestId', uuid) requestId: string,
    @Body() dto: RejectRefundDto,
  ): Promise<RefundRequestView> {
    return this.refunds.reject(actor, cinemaId, requestId, dto);
  }

  /** The manager refunds a booking they looked up themselves (request + approval at once). */
  @Post('refunds')
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({ description: 'MANAGER_PIN_INVALID' })
  @ApiConflictResponse({ description: 'BOOKING_NOT_REFUNDABLE' })
  @ApiUnprocessableEntityResponse({ description: 'REFUND_POLICY_VIOLATION (exceptionReason)' })
  refundNow(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Body() dto: RefundNowDto,
  ): Promise<RefundRequestView> {
    return this.refunds.refundNow(actor, cinemaId, dto);
  }
}

/** UC-M04 main flow step 1: POS staff ask for a refund of a booking of their cinema. */
@ApiTags('staff: refunds')
@ApiBearerAuth()
@Roles(...rolesWith(Permission.POS_SELL))
@Controller('staff/refund-requests')
export class StaffRefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Post()
  @ApiNotFoundResponse({ description: 'BOOKING_NOT_FOUND' })
  @ApiForbiddenResponse({ description: 'Booking of a cinema outside your scope' })
  @ApiConflictResponse({ description: 'BOOKING_NOT_REFUNDABLE, REFUND_ALREADY_REQUESTED' })
  request(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateRefundRequestDto,
  ): Promise<RefundRequestView> {
    return this.refunds.request(actor, dto);
  }
}
