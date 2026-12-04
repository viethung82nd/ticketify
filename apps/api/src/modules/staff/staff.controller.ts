import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  type AdminShowtime,
  type CheckInProgress,
  Permission,
  rolesWith,
  STAFF_AREA_ROLES,
  type StaffScope,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminShowtimesQueryDto } from '../showtimes/dto/showtime.dto';
import { BOOKING_ID as UUID_ID } from './pos.controller';
import { StaffService } from './staff.service';

/** The frame of the staff area (`/staff/*`, docs/STAFF_PLAN.md). */
@ApiTags('staff')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a role of the staff area' })
@Roles(...STAFF_AREA_ROLES)
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get('scope')
  @ApiOkResponse({
    description: 'The rooms the member of staff works in; allRooms for ADMIN/STAFF',
  })
  scope(@CurrentUser() user: AuthUser): Promise<StaffScope> {
    return this.staff.scope(user);
  }

  @Get('showtimes')
  @ApiOkResponse({
    description: 'Scheduled showtimes of that day (cinema time zone) in the rooms of the scope',
  })
  showtimes(
    @CurrentUser() user: AuthUser,
    @Query() query: AdminShowtimesQueryDto,
  ): Promise<AdminShowtime[]> {
    return this.staff.showtimes(user, query.date);
  }

  @Get('showtimes/:id/check-in')
  @Roles(...rolesWith(Permission.CHECK_IN))
  @ApiOkResponse({ description: 'Valid tickets of the showtime and how many have gone in' })
  checkInProgress(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_ID) id: string,
  ): Promise<CheckInProgress> {
    return this.staff.checkInProgress(user, id);
  }
}
