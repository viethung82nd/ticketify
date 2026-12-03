import { Module } from '@nestjs/common';
import {
  AdminHolidaysController,
  AdminPriceRulesController,
  AdminSeatPricesController,
} from './admin-pricing.controller';
import { HolidayCalendar, PrismaHolidayCalendar } from './holiday-calendar';
import { HolidaysService } from './holidays.service';
import { PriceRulesService } from './price-rules.service';
import { PricingService } from './pricing.service';
import { SeatPricesService } from './seat-prices.service';

/** Seat prices, holidays, the day-type rule (ROADMAP 1.10–1.11) and price rules (UC-A06). */
@Module({
  controllers: [AdminSeatPricesController, AdminHolidaysController, AdminPriceRulesController],
  providers: [
    { provide: HolidayCalendar, useClass: PrismaHolidayCalendar },
    PricingService,
    SeatPricesService,
    HolidaysService,
    PriceRulesService,
  ],
  exports: [PricingService, PriceRulesService],
})
export class PricingModule {}
