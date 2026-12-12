import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  FEEDBACK_LIMITS,
  FeedbackCategory,
  FeedbackModeration,
  FeedbackStatus,
} from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';

/** Mirrors `createFeedbackSchema`. */
export class CreateFeedbackDto {
  @ApiProperty()
  @IsUUID()
  bookingId: string;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiProperty({ enum: FeedbackCategory })
  @IsIn(Object.values(FeedbackCategory))
  category: FeedbackCategory;

  @ApiProperty()
  @Transform(trimNfcValue)
  @IsString()
  @Length(FEEDBACK_LIMITS.contentMin, FEEDBACK_LIMITS.contentMax)
  content: string;
}

/** Mirrors `updateFeedbackSchema`. */
export class UpdateFeedbackDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ enum: FeedbackCategory })
  @IsOptional()
  @IsIn(Object.values(FeedbackCategory))
  category?: FeedbackCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @Length(FEEDBACK_LIMITS.contentMin, FEEDBACK_LIMITS.contentMax)
  content?: string;
}

/** Mirrors `feedbackNoteSchema`. */
export class FeedbackNoteDto {
  @ApiProperty()
  @Transform(trimNfcValue)
  @IsString()
  @Length(FEEDBACK_LIMITS.noteMin, FEEDBACK_LIMITS.noteMax)
  note: string;
}

/** Mirrors `moderateFeedbackSchema`. */
export class ModerateFeedbackDto extends FeedbackNoteDto {
  @ApiProperty({ enum: FeedbackModeration })
  @IsIn(Object.values(FeedbackModeration))
  action: FeedbackModeration;
}

export class FeedbackListQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ enum: FeedbackStatus })
  @IsOptional()
  @IsIn(Object.values(FeedbackStatus))
  status?: FeedbackStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  incident?: boolean;
}
