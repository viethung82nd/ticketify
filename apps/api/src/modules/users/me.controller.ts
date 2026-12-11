import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type CurrentUser as CurrentUserView,
  type EmailOtpSent,
  type PointsSummary,
  type Profile,
  Role,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  ChangePasswordDto,
  RequestEmailChangeDto,
  SetManagerPinDto,
  UpdateProfileDto,
  VerifyEmailChangeDto,
} from './dto/profile.dto';
import { ProfileService } from './profile.service';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('me')
export class MeController {
  constructor(
    private readonly users: UsersService,
    private readonly profiles: ProfileService,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'Profile of the authenticated user' })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED, TOKEN_EXPIRED or TOKEN_INVALID' })
  @ApiNotFoundResponse({ description: 'USER_NOT_FOUND: the account was deleted' })
  me(@CurrentUser() user: AuthUser): Promise<CurrentUserView> {
    return this.users.getProfile(user.id);
  }

  @Get('profile')
  @ApiOkResponse({
    description: 'Full profile: date of birth, tier, lifetime spend, points (UC-C02)',
  })
  profile(@CurrentUser() user: AuthUser): Promise<Profile> {
    return this.profiles.profile(user.id);
  }

  @Patch()
  @ApiOkResponse({ description: 'Updated profile' })
  @ApiUnprocessableEntityResponse({
    description: 'PASSWORD_REQUIRED or WRONG_PASSWORD (changing the phone)',
  })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto): Promise<Profile> {
    return this.profiles.update(user.id, dto);
  }

  @Post('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Changed; every refresh token of the user is revoked' })
  @ApiUnprocessableEntityResponse({ description: 'WRONG_PASSWORD' })
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto): Promise<void> {
    return this.profiles.changePassword(user.id, dto);
  }

  /** MC-5: the PIN a manager approves privileged cinema actions with. */
  @Put('manager-pin')
  @Roles(Role.CINEMA_MANAGER, Role.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'PIN set (or replaced)' })
  @ApiUnprocessableEntityResponse({ description: 'WRONG_PASSWORD' })
  setManagerPin(@CurrentUser() user: AuthUser, @Body() dto: SetManagerPinDto): Promise<void> {
    return this.profiles.setManagerPin(user.id, dto);
  }

  @Post('email/otp')
  @ApiOkResponse({ description: 'A 6-digit code was mailed to newEmail' })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  @ApiUnprocessableEntityResponse({ description: 'WRONG_PASSWORD' })
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_ATTEMPTS' })
  @HttpCode(HttpStatus.OK)
  requestEmailChange(
    @CurrentUser() user: AuthUser,
    @Body() dto: RequestEmailChangeDto,
  ): Promise<EmailOtpSent> {
    return this.profiles.requestEmailChange(user.id, dto);
  }

  @Post('email/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Email changed' })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN (taken since the code was sent)' })
  @ApiUnprocessableEntityResponse({ description: 'OTP_INVALID' })
  verifyEmailChange(
    @CurrentUser() user: AuthUser,
    @Body() dto: VerifyEmailChangeDto,
  ): Promise<Profile> {
    return this.profiles.verifyEmailChange(user.id, dto);
  }

  @Get('points')
  @ApiOkResponse({ description: 'Points balance, tier, next tier and the latest ledger entries' })
  points(@CurrentUser() user: AuthUser): Promise<PointsSummary> {
    return this.profiles.points(user.id);
  }
}
