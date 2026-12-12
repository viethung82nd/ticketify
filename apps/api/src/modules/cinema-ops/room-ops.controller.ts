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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiTags } from '@nestjs/swagger';
import { Role, type RoomMaintenance } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import { RestoreSeatsDto, SeatMaintenanceDto, UpdateRoomStatusDto } from './dto/room-ops.dto';
import { RoomOpsService } from './room-ops.service';

const uuid = new ParseUUIDPipe();

/** UC-M03: room status and long-term seat maintenance. */
@ApiTags('manager: rooms')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, ROOM_NOT_FOUND (also another cinema)' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/rooms/:roomId')
export class RoomOpsController {
  constructor(private readonly rooms: RoomOpsService) {}

  @Get('maintenance')
  get(
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
  ): Promise<RoomMaintenance> {
    return this.rooms.get(cinemaId, roomId);
  }

  @Patch('status')
  @ApiConflictResponse({ description: 'ROOM_HAS_UPCOMING_SHOWTIMES (details.showtimes)' })
  setStatus(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
    @Body() dto: UpdateRoomStatusDto,
  ): Promise<RoomMaintenance> {
    return this.rooms.setStatus(cinemaId, roomId, dto, actor.id);
  }

  @Post('maintenance')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({ description: 'SEATS_HAVE_BOOKINGS (details.affected, nothing changed)' })
  maintain(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
    @Body() dto: SeatMaintenanceDto,
  ): Promise<RoomMaintenance> {
    return this.rooms.maintain(cinemaId, roomId, dto, actor.id);
  }

  @Post('maintenance/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
    @Body() dto: RestoreSeatsDto,
  ): Promise<RoomMaintenance> {
    return this.rooms.restore(cinemaId, roomId, dto, actor.id);
  }
}
