import {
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
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type PaymentIssue, type PaymentQueryResult, Role } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import { PaymentIssueQueryDto } from './dto/payment-issues.dto';
import { PaymentIssuesService } from './payment-issues.service';

/** UC-M09: payments of the cinema that did not finish, and asking their gateway. */
@ApiTags('manager: payment issues')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, PAYMENT_NOT_FOUND (also another cinema)' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/payment-issues')
export class ManagerPaymentIssuesController {
  constructor(private readonly issues: PaymentIssuesService) {}

  @Get()
  list(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Query() query: PaymentIssueQueryDto,
  ): Promise<PaymentIssue[]> {
    return this.issues.list(cinemaId, query);
  }

  /** Tickets are issued only on the gateway's verified "paid" (MC-43). */
  @Post(':paymentId/query')
  @HttpCode(HttpStatus.OK)
  @ApiUnprocessableEntityResponse({ description: 'GATEWAY_QUERY_UNSUPPORTED (SePay)' })
  @ApiServiceUnavailableResponse({ description: 'GATEWAY_NOT_CONFIGURED' })
  query(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ): Promise<PaymentQueryResult> {
    return this.issues.query(user.id, cinemaId, paymentId);
  }
}
