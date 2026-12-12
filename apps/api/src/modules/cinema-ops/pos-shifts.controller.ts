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
  ApiNotFoundResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Permission, type PosShiftView, Role, rolesWith } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  ClosePosShiftDto,
  HandOverPosShiftDto,
  OpenPosShiftDto,
  PosShiftListQueryDto,
} from './dto/pos-shift.dto';
import { PosShiftsService } from './pos-shifts.service';

/** UC-M08: the manager's side: shifts of the cinema and closing one. */
@ApiTags('manager: pos shifts')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, POS_SHIFT_NOT_FOUND' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/pos-shifts')
export class ManagerPosShiftsController {
  constructor(private readonly shifts: PosShiftsService) {}

  @Get()
  list(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Query() query: PosShiftListQueryDto,
  ): Promise<PosShiftView[]> {
    return this.shifts.list(cinemaId, query.status);
  }

  @Get(':shiftId')
  get(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Param('shiftId', ParseUUIDPipe) shiftId: string,
  ): Promise<PosShiftView> {
    return this.shifts.get(cinemaId, shiftId);
  }

  @Post(':shiftId/close')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({ description: 'POS_SHIFT_NOT_OPEN (already closed)' })
  @ApiUnprocessableEntityResponse({ description: 'POS_SHIFT_DIFF_NEEDS_EXPLANATION (6a)' })
  close(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Param('shiftId', ParseUUIDPipe) shiftId: string,
    @Body() dto: ClosePosShiftDto,
  ): Promise<PosShiftView> {
    return this.shifts.close(user, cinemaId, shiftId, dto);
  }
}

/** UC-M08: the seller's side: their open tills, opening one with a float, handing it over. */
@ApiTags('staff')
@ApiBearerAuth()
@Roles(...rolesWith(Permission.POS_SELL))
@Controller('staff/pos-shifts')
export class StaffPosShiftsController {
  constructor(private readonly shifts: PosShiftsService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser): Promise<PosShiftView[]> {
    return this.shifts.mine(user);
  }

  @Post()
  @ApiConflictResponse({ description: 'POS_SHIFT_ALREADY_OPEN' })
  open(@CurrentUser() user: AuthUser, @Body() dto: OpenPosShiftDto): Promise<PosShiftView> {
    return this.shifts.open(user, dto);
  }

  @Post(':shiftId/request-close')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({ description: 'POS_SHIFT_NOT_OPEN' })
  requestClose(
    @CurrentUser() user: AuthUser,
    @Param('shiftId', ParseUUIDPipe) shiftId: string,
    @Body() dto: HandOverPosShiftDto,
  ): Promise<PosShiftView> {
    return this.shifts.requestClose(user, shiftId, dto);
  }
}
