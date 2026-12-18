import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PasswordHasher } from '../auth/password/password-hasher';
import { CinemasModule } from '../cinemas/cinemas.module';
import { PricingModule } from '../pricing/pricing.module';
import { ReportsModule } from '../reports/reports.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { EmployeesService } from './employees.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import {
  ManagerCountersController,
  ManagerPosShiftsController,
  StaffPosShiftsController,
} from './pos-shifts.controller';
import { PosShiftsService } from './pos-shifts.service';
import { PerformanceController } from './performance.controller';
import {
  AdminFeedbackController,
  CustomerFeedbackController,
  ManagerFeedbackController,
} from './feedback.controller';
import { FeedbackService } from './feedback.service';
import { PerformanceService } from './performance.service';
import { ManagerStaffController, MyShiftsController } from './manager-staff.controller';
import { ManagerApprovalService } from './manager-approval.service';
import { ManagerRefundsController, StaffRefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { ExchangesService } from './exchanges.service';
import { TicketCodes } from '../payment/seat-settlement';
import { RoomOpsController } from './room-ops.controller';
import { RoomOpsService } from './room-ops.service';

/**
 * Cinema operations of UC-M01–M12 (docs/archive/implementation/multi-cinema-architecture.md). Every manager
 * route here sits under `/manager/cinemas/:cinemaId` behind `CinemaAccessGuard`.
 */
@Module({
  imports: [CinemasModule, PricingModule, RealtimeModule, ReportsModule],
  controllers: [
    ManagerStaffController,
    MyShiftsController,
    RoomOpsController,
    ManagerRefundsController,
    StaffRefundsController,
    InventoryController,
    ManagerPosShiftsController,
    ManagerCountersController,
    StaffPosShiftsController,
    PerformanceController,
    CustomerFeedbackController,
    ManagerFeedbackController,
    AdminFeedbackController,
  ],
  providers: [
    ManagerApprovalService,
    PasswordHasher,
    RateLimitService,
    EmployeesService,
    RoomOpsService,
    RefundsService,
    ExchangesService,
    TicketCodes,
    InventoryService,
    PosShiftsService,
    PerformanceService,
    FeedbackService,
  ],
  exports: [ManagerApprovalService],
})
export class CinemaOpsModule {}
