import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ROOM_OPS_LIMITS, RoomStatus } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateIf,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';
import { IsIsoInstant } from '../../../common/dto/validators';

/** Mirrors `updateRoomStatusRequestSchema`. */
export class UpdateRoomStatusDto {
  @ApiProperty({ enum: RoomStatus })
  @IsIn(Object.values(RoomStatus))
  status: RoomStatus;

  @ApiPropertyOptional({ description: 'Required unless ACTIVE' })
  @ValidateIf(
    (dto: UpdateRoomStatusDto) => dto.status !== RoomStatus.ACTIVE || dto.reason !== undefined,
  )
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, ROOM_OPS_LIMITS.reasonMax)
  reason?: string;

  @ApiPropertyOptional({ example: '2026-12-20T00:00:00+07:00' })
  @IsOptional()
  @IsIsoInstant()
  until?: string;
}

/** Mirrors `seatMaintenanceRequestSchema`. */
export class SeatMaintenanceDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ROOM_OPS_LIMITS.seatsMax)
  @IsUUID('all', { each: true })
  seatIds: string[];

  @ApiProperty({ example: 'Gãy tay vịn' })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, ROOM_OPS_LIMITS.reasonMax)
  reason: string;

  @ApiPropertyOptional({ description: 'Lock the free seats even though some have bookings (3a)' })
  @IsOptional()
  @IsBoolean()
  acknowledgeBookings?: boolean;
}

/** Mirrors `restoreSeatsRequestSchema`. */
export class RestoreSeatsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ROOM_OPS_LIMITS.seatsMax)
  @IsUUID('all', { each: true })
  seatIds: string[];
}
