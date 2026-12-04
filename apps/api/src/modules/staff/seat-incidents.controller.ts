import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Permission, rolesWith, type SeatIncident } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { IncidentsQueryDto, SeatIncidentDto } from './dto/pos.dto';
import { BOOKING_ID as UUID_ID } from './pos.controller';
import { SeatIncidentsService } from './seat-incidents.service';

/** Broken seats taken out of sale at short notice (UC-S06). */
@ApiTags('staff')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN, or ROOM_OUT_OF_SCOPE for a room not on duty' })
@Roles(...rolesWith(Permission.SEAT_INCIDENT))
@Controller('staff/incidents')
export class SeatIncidentsController {
  constructor(private readonly incidents: SeatIncidentsService) {}

  @Get()
  @ApiOkResponse({ description: 'Open incidents of the staff rooms (showtime ones not over yet)' })
  list(@CurrentUser() user: AuthUser, @Query() query: IncidentsQueryDto): Promise<SeatIncident[]> {
    return this.incidents.listOpen(user, query.roomId);
  }

  @Post()
  @ApiOkResponse({ description: 'The incidents opened (201); seats already open are skipped' })
  @ApiConflictResponse({ description: 'SEAT_NOT_BLOCKABLE: HELD/SOLD seats (details.seatLabels)' })
  @ApiNotFoundResponse({
    description: 'SHOWTIME_NOT_FOUND: not a showtime of the room still to come',
  })
  open(@CurrentUser() user: AuthUser, @Body() dto: SeatIncidentDto): Promise<SeatIncident[]> {
    return this.incidents.open(user, dto);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Seat back on sale where nothing else blocks it' })
  @ApiNotFoundResponse({ description: 'SEAT_INCIDENT_NOT_FOUND' })
  resolve(@CurrentUser() user: AuthUser, @Param('id', UUID_ID) id: string): Promise<void> {
    return this.incidents.resolve(user, id);
  }
}
