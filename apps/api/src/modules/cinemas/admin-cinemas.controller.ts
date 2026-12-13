import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type AdminCinema, type AdminCinemaDetail, Role } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemasService } from './cinemas.service';
import {
  AssignCinemaManagerDto,
  CreateCinemaDto,
  SetCinemaStatusDto,
  UpdateCinemaDto,
} from './dto/cinema.dto';

const uuid = new ParseUUIDPipe();

/** Platform admin: every cinema, its status and its manager (docs/product/multi-cinema.md). */
@ApiTags('admin: cinemas')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/cinemas')
export class AdminCinemasController {
  constructor(private readonly cinemas: CinemasService) {}

  @Get()
  @ApiOkResponse({ description: 'Every cinema by name, with its manager and room count' })
  list(): Promise<AdminCinema[]> {
    return this.cinemas.list();
  }

  @Post()
  @ApiCreatedResponse({ description: 'ACTIVE with managerId, INACTIVE without' })
  @ApiConflictResponse({ description: 'CINEMA_CODE_TAKEN' })
  @ApiUnprocessableEntityResponse({ description: 'NOT_A_CINEMA_MANAGER' })
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateCinemaDto): Promise<AdminCinema> {
    return this.cinemas.create(actor.id, dto);
  }

  @Get(':cinemaId')
  @ApiOkResponse({ description: 'The cinema and every manager it has had, newest first' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  get(@Param('cinemaId', uuid) id: string): Promise<AdminCinemaDetail> {
    return this.cinemas.getDetail(id);
  }

  @Patch(':cinemaId')
  @ApiOkResponse({ description: 'Contact details changed; the code never changes' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  update(@Param('cinemaId', uuid) id: string, @Body() dto: UpdateCinemaDto): Promise<AdminCinema> {
    return this.cinemas.update(id, dto);
  }

  @Patch(':cinemaId/status')
  @ApiOkResponse({ description: 'Status set (audited); the same status again changes nothing' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  @ApiConflictResponse({ description: 'CINEMA_HAS_NO_MANAGER' })
  setStatus(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId', uuid) id: string,
    @Body() dto: SetCinemaStatusDto,
  ): Promise<AdminCinema> {
    return this.cinemas.setStatus(actor.id, id, dto.status);
  }

  @Put(':cinemaId/manager')
  @ApiOkResponse({ description: 'Assigned, or replaced (the previous assignment is closed)' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({ description: 'NOT_A_CINEMA_MANAGER' })
  assignManager(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId', uuid) id: string,
    @Body() dto: AssignCinemaManagerDto,
  ): Promise<AdminCinema> {
    return this.cinemas.assignManager(actor.id, id, dto.userId);
  }

  @Delete(':cinemaId/manager')
  @ApiOkResponse({ description: 'Nobody manages the cinema any more (no-op when nobody did)' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  @ApiConflictResponse({ description: 'CINEMA_MANAGER_REQUIRED: the cinema is ACTIVE' })
  removeManager(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId', uuid) id: string,
  ): Promise<AdminCinema> {
    return this.cinemas.removeManager(actor.id, id);
  }
}
