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
import { type AdminUser, type Page, Permission, rolesWith } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminUsersService } from './admin-users.service';
import {
  AdminUsersQueryDto,
  LockUserDto,
  SetRoomScopeDto,
  UpdateUserRoleDto,
} from './dto/admin-users.dto';

const uuid = new ParseUUIDPipe();

@ApiTags('admin: users')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: users.manage (ADMIN)' })
@Roles(...rolesWith(Permission.USERS_MANAGE))
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOkResponse({ description: 'Users, newest first; q searches email, name and phone' })
  list(@Query() query: AdminUsersQueryDto): Promise<Page<AdminUser>> {
    return this.users.list(query);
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
    return this.users.setRole(actor.id, id, dto.role);
  }

  @Put(':id/rooms')
  @ApiOkResponse({ description: 'Room scope replaced (audited)' })
  @ApiUnprocessableEntityResponse({ description: 'NOT_SCOPED_ROLE or INVALID_ROOMS' })
  setRooms(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetRoomScopeDto,
  ): Promise<AdminUser> {
    return this.users.setRooms(actor.id, id, dto.roomIds);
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
    return this.users.lock(actor.id, id, dto.reason);
  }

  @Post(':id/unlock')
  @ApiOkResponse({ description: 'Unlocked (audited). Idempotent' })
  unlock(@CurrentUser() actor: AuthUser, @Param('id', uuid) id: string): Promise<AdminUser> {
    return this.users.unlock(actor.id, id);
  }
}
