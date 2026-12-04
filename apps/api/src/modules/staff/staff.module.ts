import { Module } from '@nestjs/common';
import { ShowtimesModule } from '../showtimes/showtimes.module';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Counter staff: point of sale, check-in desk, broken seats (UC-S01–S06). */
@Module({
  imports: [ShowtimesModule],
  controllers: [StaffController],
  providers: [StaffService],
})
export class StaffModule {}
