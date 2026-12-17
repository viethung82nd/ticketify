import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type Counter,
  Permission,
  type PosShiftView,
  Role,
  rolesWith,
  type TillOptions,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  ClosePosShiftDto,
  CreateCounterDto,
  HandOverPosShiftDto,
  OpenPosShiftDto,
  PosShiftListQueryDto,
  TillOptionsQueryDto,
  UpdateCounterDto,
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
    return this.shifts.list(cinemaId, query.status, query.counterId);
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

/** UC-M08: the counters of a cinema (quầy): list, add, rename, switch on or off. */
@ApiTags('manager: pos shifts')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, COUNTER_NOT_FOUND' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/counters')
export class ManagerCountersController {
  constructor(private readonly shifts: PosShiftsService) {}

  @Get()
  list(@Param('cinemaId', ParseUUIDPipe) cinemaId: string): Promise<Counter[]> {
    return this.shifts.counters(cinemaId);
  }

  @Post()
  @ApiConflictResponse({ description: 'COUNTER_CODE_TAKEN' })
  create(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Body() dto: CreateCounterDto,
  ): Promise<Counter[]> {
    return this.shifts.createCounter(cinemaId, dto);
  }

  @Patch(':counterId')
  @ApiConflictResponse({ description: 'COUNTER_IN_USE (switching off a counter with a till open)' })
  update(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Param('counterId', ParseUUIDPipe) counterId: string,
    @Body() dto: UpdateCounterDto,
  ): Promise<Counter[]> {
    return this.shifts.updateCounter(cinemaId, counterId, dto);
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

  @Get('options')
  @ApiForbiddenResponse({ description: 'ROOM_OUT_OF_SCOPE (not working at this cinema)' })
  options(
    @CurrentUser() user: AuthUser,
    @Query() query: TillOptionsQueryDto,
  ): Promise<TillOptions> {
    return this.shifts.options(user, query.cinemaId);
  }

  @Post()
  @ApiConflictResponse({
    description:
      'POS_SHIFT_ALREADY_OPEN; SHIFT_ASSIGNMENT_REQUIRED (POS_STAFF not rostered now); ' +
      'COUNTER_INACTIVE, COUNTER_BUSY',
  })
  @ApiNotFoundResponse({ description: 'COUNTER_NOT_FOUND' })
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
