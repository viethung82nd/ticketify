import { type MiddlewareConsumer, Module, type NestModule, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { validationExceptionFactory } from './common/errors/api-error';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfigModule } from './config/app-config.module';
import { pinoLoggerModule } from './config/logger.module';
import { TrustProxySetup } from './config/trust-proxy';
import { ClockModule } from './infra/clock/clock.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { StorageModule } from './infra/storage/storage.module';
import { AuthModule } from './modules/auth/auth.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CinemasModule } from './modules/cinemas/cinemas.module';
import { CinemaOpsModule } from './modules/cinema-ops/cinema-ops.module';
import { CombosModule } from './modules/combos/combos.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { HealthModule } from './modules/health/health.module';
import { MoviesModule } from './modules/movies/movies.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payment/payments.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { ReportsModule } from './modules/reports/reports.module';
import { RoomsModule } from './modules/rooms/rooms.module';
import { ShowtimesModule } from './modules/showtimes/showtimes.module';
import { StaffModule } from './modules/staff/staff.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { UsersModule } from './modules/users/users.module';
import { VouchersModule } from './modules/vouchers/vouchers.module';

/**
 * Everything the API runs on but the clock. The demo tools (main.demo.ts) boot the same modules
 * with their own clock (DemoAppModule).
 */
export const API_MODULES = [
  AppConfigModule,
  pinoLoggerModule(),
  PrismaModule,
  RedisModule,
  QueueModule,
  StorageModule,
  HealthModule,
  AuthModule,
  UsersModule,
  MoviesModule,
  ReviewsModule,
  RoomsModule,
  CinemasModule,
  CinemaOpsModule,
  PricingModule,
  ShowtimesModule,
  StaffModule,
  CombosModule,
  VouchersModule,
  ReportsModule,
  BookingsModule,
  PaymentsModule,
  RealtimeModule,
  NotificationsModule,
  TicketsModule,
];

@Module({
  imports: [ClockModule, ...API_MODULES],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: validationExceptionFactory,
      }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    TrustProxySetup,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Needed for the refresh-token cookie. '*path' is the path-to-regexp v8 catch-all.
    consumer.apply(cookieParser()).forRoutes('*path');
  }
}
