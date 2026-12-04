import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { MailerModule } from '../../infra/mailer/mailer.module';
import { PasswordHasher } from '../auth/password/password-hasher';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { MeController } from './me.controller';
import { ProfileService } from './profile.service';
import { UsersService } from './users.service';

@Module({
  imports: [MailerModule],
  controllers: [MeController, AdminUsersController],
  providers: [UsersService, ProfileService, PasswordHasher, RateLimitService, AdminUsersService],
  exports: [UsersService],
})
export class UsersModule {}
