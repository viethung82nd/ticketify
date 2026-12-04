import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { MailerModule } from '../../infra/mailer/mailer.module';
import { PasswordHasher } from '../auth/password/password-hasher';
import { MeController } from './me.controller';
import { ProfileService } from './profile.service';
import { UsersService } from './users.service';

@Module({
  imports: [MailerModule],
  controllers: [MeController],
  providers: [UsersService, ProfileService, PasswordHasher, RateLimitService],
  exports: [UsersService],
})
export class UsersModule {}
