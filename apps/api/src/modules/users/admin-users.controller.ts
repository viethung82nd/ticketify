import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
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
import { type AdminUser, type Page, Role } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminUsersService } from './admin-users.service';
import {
  AdminUsersQueryDto,
  LockUserDto,
  SetUserCinemaDto,
  UpdateUserRoleDto,
} from './dto/admin-users.dto';

const uuid = new ParseUUIDPipe();

@ApiTags('admin: users')
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    'FORBIDDEN (ADMIN or CINEMA_MANAGER); USER_OUT_OF_SCOPE, ROLE_NOT_ALLOWED: a manager acts ' +
    'only on POS_STAFF and TICKET_CHECKER of the cinemas they run',
})
@Roles(Role.ADMIN, Role.CINEMA_MANAGER)
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOkResponse({
    description:
      'Users, newest first; q searches email, name and phone. A manager gets only the employees ' +
      'of their cinemas',
  })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: AdminUsersQueryDto,
  ): Promise<Page<AdminUser>> {
    return this.users.list(actor, query);
  }

  @Patch(':id/role')
  @ApiOkResponse({ description: 'Role changed (audited); a role without scope loses its rooms' })
  @ApiNotFoundResponse({ description: 'USER_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({ description: 'CANNOT_CHANGE_SELF' })
  @ApiConflictResponse({ description: 'LAST_ADMIN' })
  setRole(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateUserRoleDto,
  ): Promise<AdminUser> {
    return this.users.setRole(actor, id, dto.role);
  }

  @Put(':id/cinema')
  @Roles(Role.ADMIN)
  @ApiOkResponse({ description: 'Employee without a cinema assigned to one (audited)' })
  @ApiNotFoundResponse({ description: 'USER_NOT_FOUND, CINEMA_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({ description: 'NOT_SCOPED_ROLE' })
  @ApiConflictResponse({ description: 'STAFF_HAS_CINEMA' })
  setCinema(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetUserCinemaDto,
  ): Promise<AdminUser> {
    return this.users.setCinema(actor, id, dto.cinemaId);
  }

  @Post(':id/lock')
  @ApiOkResponse({ description: 'Locked; refresh tokens revoked (audited). Idempotent' })
  @ApiUnprocessableEntityResponse({ description: 'CANNOT_CHANGE_SELF' })
  @ApiConflictResponse({ description: 'LAST_ADMIN' })
  lock(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: LockUserDto,
  ): Promise<AdminUser> {
    return this.users.lock(actor, id, dto.reason);
  }

  @Post(':id/unlock')
  @ApiOkResponse({ description: 'Unlocked (audited). Idempotent' })
  unlock(@CurrentUser() actor: AuthUser, @Param('id', uuid) id: string): Promise<AdminUser> {
    return this.users.unlock(actor, id);
  }
}
