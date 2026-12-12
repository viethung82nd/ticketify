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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type CinemaEmployee,
  Role,
  STAFF_AREA_ROLES,
  type StaffShiftEntry,
  type WeekShifts,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  CreateEmployeeDto,
  LockEmployeeDto,
  SetRoomScopeDto,
  SetWeekShiftsDto,
  UpdateEmployeeDto,
  WeekQueryDto,
} from './dto/staff.dto';
import { EmployeesService } from './employees.service';

const uuid = new ParseUUIDPipe();

/** UC-M10: employees and weekly shifts of one cinema. */
@ApiTags('manager: staff')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN, ROLE_NOT_ALLOWED (ADMIN / CINEMA_MANAGER asked)' })
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, STAFF_NOT_FOUND (also another cinema)' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId')
export class ManagerStaffController {
  constructor(private readonly employees: EmployeesService) {}

  @Get('staff')
  @ApiOkResponse({ description: 'POS_STAFF and TICKET_CHECKER of the cinema, by name' })
  list(@Param('cinemaId') cinemaId: string): Promise<CinemaEmployee[]> {
    return this.employees.list(cinemaId);
  }

  @Post('staff')
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  create(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Body() dto: CreateEmployeeDto,
  ): Promise<CinemaEmployee> {
    return this.employees.create(actor.id, cinemaId, dto);
  }

  @Patch('staff/:userId')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('userId', uuid) userId: string,
    @Body() dto: UpdateEmployeeDto,
  ): Promise<CinemaEmployee> {
    return this.employees.update(actor.id, cinemaId, userId, dto);
  }

  @Put('staff/:userId/rooms')
  @Roles(Role.CINEMA_MANAGER)
  @ApiOkResponse({ description: 'Rooms the employee works in (audited); [] = the whole cinema' })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_ROOMS: unknown or of another cinema' })
  setRooms(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('userId', uuid) userId: string,
    @Body() dto: SetRoomScopeDto,
  ): Promise<CinemaEmployee> {
    return this.employees.setRooms(actor.id, cinemaId, userId, dto.roomIds);
  }

  @Post('staff/:userId/lock')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Suspended at once: POS and check-in refused from now on' })
  lock(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('userId', uuid) userId: string,
    @Body() dto: LockEmployeeDto,
  ): Promise<CinemaEmployee> {
    return this.employees.lock(actor.id, cinemaId, userId, dto);
  }

  @Post('staff/:userId/unlock')
  @HttpCode(HttpStatus.OK)
  unlock(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('userId', uuid) userId: string,
  ): Promise<CinemaEmployee> {
    return this.employees.unlock(actor.id, cinemaId, userId);
  }

  @Get('shifts')
  @ApiOkResponse({ description: 'Shifts of the week starting on weekStart (a Monday)' })
  weekShifts(
    @Param('cinemaId') cinemaId: string,
    @Query() query: WeekQueryDto,
  ): Promise<WeekShifts> {
    return this.employees.weekShifts(cinemaId, query.weekStart);
  }

  @Put('shifts')
  @ApiUnprocessableEntityResponse({ description: 'INVALID_SHIFTS' })
  setWeekShifts(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Body() dto: SetWeekShiftsDto,
  ): Promise<WeekShifts> {
    return this.employees.setWeekShifts(actor.id, cinemaId, dto);
  }
}

/** UC-M10: a member of staff sees their own shifts. */
@ApiTags('staff')
@ApiBearerAuth()
@Roles(...STAFF_AREA_ROLES)
@Controller('staff')
export class MyShiftsController {
  constructor(private readonly employees: EmployeesService) {}

  @Get('my-shifts')
  @ApiOkResponse({ description: 'The next 14 cinema days' })
  mine(@CurrentUser() actor: AuthUser): Promise<StaffShiftEntry[]> {
    return this.employees.myShifts(actor.id);
  }
}
