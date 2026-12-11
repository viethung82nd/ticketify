import { Module } from '@nestjs/common';
import { AdminBookingsService } from './admin-bookings.service';
import { DashboardService } from './dashboard.service';
import { AdminBookingsController, DashboardController } from './reports.controller';
import { SalesReportController } from './sales-report.controller';
import { SalesReportService } from './sales-report.service';

/**
 * Read-only admin views over bookings (ROADMAP 5.5): the booking list and the dashboard; and the
 * sales report with its xlsx and PDF exports (UC-A10).
 */
@Module({
  controllers: [AdminBookingsController, DashboardController, SalesReportController],
  providers: [AdminBookingsService, DashboardService, SalesReportService],
  exports: [AdminBookingsService, DashboardService, SalesReportService],
})
export class ReportsModule {}
