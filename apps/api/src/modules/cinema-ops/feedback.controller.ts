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
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiTags } from '@nestjs/swagger';
import { type CinemaFeedbackView, type PublicFeedback, Role } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  CreateFeedbackDto,
  FeedbackListQueryDto,
  FeedbackNoteDto,
  ModerateFeedbackDto,
  UpdateFeedbackDto,
} from './dto/feedback.dto';
import { FeedbackService } from './feedback.service';

const uuid = new ParseUUIDPipe();

/** UC-M12, customers: their own feedback; and the public list of a cinema. */
@ApiTags('cinema feedback')
@Controller()
export class CustomerFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Public()
  @Get('cinemas/:cinemaId/feedback')
  publicList(@Param('cinemaId', uuid) cinemaId: string): Promise<PublicFeedback[]> {
    return this.feedback.publicList(cinemaId);
  }

  @ApiBearerAuth()
  @Post('cinema-feedback')
  @ApiConflictResponse({ description: 'FEEDBACK_EXISTS' })
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateFeedbackDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.create(user.id, dto);
  }

  @ApiBearerAuth()
  @Get('me/cinema-feedback')
  mine(@CurrentUser() user: AuthUser): Promise<CinemaFeedbackView[]> {
    return this.feedback.mine(user.id);
  }

  @ApiBearerAuth()
  @Patch('me/cinema-feedback/:id')
  @ApiNotFoundResponse({ description: 'FEEDBACK_NOT_FOUND (also another customer’s)' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateFeedbackDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.update(user.id, id, dto);
  }
}

/** UC-M12, the cinema's manager. */
@ApiTags('manager: feedback')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, FEEDBACK_NOT_FOUND (also another cinema)' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/feedback')
export class ManagerFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  list(
    @Param('cinemaId', uuid) cinemaId: string,
    @Query() query: FeedbackListQueryDto,
  ): Promise<CinemaFeedbackView[]> {
    return this.feedback.list(cinemaId, query);
  }

  @Post(':id/respond')
  @HttpCode(HttpStatus.OK)
  respond(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', uuid) cinemaId: string,
    @Param('id', uuid) id: string,
    @Body() dto: FeedbackNoteDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.respond(user.id, cinemaId, id, dto.note);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', uuid) cinemaId: string,
    @Param('id', uuid) id: string,
    @Body() dto: FeedbackNoteDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.resolve(user.id, cinemaId, id, dto.note);
  }

  @Post(':id/incident')
  @HttpCode(HttpStatus.OK)
  incident(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', uuid) cinemaId: string,
    @Param('id', uuid) id: string,
    @Body() dto: FeedbackNoteDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.flagIncident(user.id, cinemaId, id, dto.note);
  }

  @Post(':id/report')
  @HttpCode(HttpStatus.OK)
  report(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', uuid) cinemaId: string,
    @Param('id', uuid) id: string,
    @Body() dto: FeedbackNoteDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.report(user.id, cinemaId, id, dto.note);
  }

  @Post(':id/hide')
  @HttpCode(HttpStatus.OK)
  hide(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', uuid) cinemaId: string,
    @Param('id', uuid) id: string,
    @Body() dto: FeedbackNoteDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.hide(user.id, cinemaId, id, dto.note);
  }
}

/** UC-M12, the platform admin: reported and hide-requested feedback of every cinema. */
@ApiTags('admin: feedback')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/cinema-feedback')
export class AdminFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get('moderation')
  queue(): Promise<CinemaFeedbackView[]> {
    return this.feedback.moderationQueue();
  }

  @Post(':id/moderate')
  @HttpCode(HttpStatus.OK)
  moderate(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ModerateFeedbackDto,
  ): Promise<CinemaFeedbackView> {
    return this.feedback.moderate(user.id, id, dto);
  }
}
