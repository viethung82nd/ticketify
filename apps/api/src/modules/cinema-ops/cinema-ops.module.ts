import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PasswordHasher } from '../auth/password/password-hasher';
import { CinemasModule } from '../cinemas/cinemas.module';
import { PricingModule } from '../pricing/pricing.module';
import { EmployeesService } from './employees.service';
import { ManagerStaffController, MyShiftsController } from './manager-staff.controller';
import { ManagerApprovalService } from './manager-approval.service';

/**
 * Cinema operations of UC-M01–M12 (docs/implementation/multi-cinema-architecture.md). Every manager
 * route here sits under `/manager/cinemas/:cinemaId` behind `CinemaAccessGuard`.
 */
@Module({
  imports: [CinemasModule, PricingModule],
  controllers: [ManagerStaffController, MyShiftsController],
  providers: [ManagerApprovalService, PasswordHasher, RateLimitService, EmployeesService],
  exports: [ManagerApprovalService],
})
export class CinemaOpsModule {}
