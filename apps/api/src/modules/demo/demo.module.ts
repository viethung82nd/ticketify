import { Global, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { API_MODULES } from '../../app.module';
import { ClockService } from '../../infra/clock/clock.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RealtimeWorkerModule } from '../realtime/realtime.module';
import { RealtimeTransport } from '../realtime/realtime-transport';
import { DemoClock } from './demo-clock';
import { DemoRunner } from './demo-runner';

/** `DemoRunner`. Needs the API's modules and a `DemoClock` as the ClockService. */
@Module({ providers: [DemoRunner], exports: [DemoRunner] })
export class DemoModule {}

@Global()
@Module({
  providers: [{ provide: ClockService, useClass: DemoClock }],
  exports: [ClockService],
})
class DemoClockModule {}

/**
 * The demo process has no Socket.IO server: the API's gateway publishes through Redis instead, as
 * the worker does, so browsers watching a seat map see the simulator's sales live.
 */
@Injectable()
class RealtimeBridge implements OnModuleInit {
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly emitter: RealtimeTransport,
  ) {}

  onModuleInit(): void {
    const gateway = this.moduleRef.get(RealtimeGateway, { strict: false });
    gateway.server ??= {
      to: (room: string) => ({
        emit: (event: never, payload: never) => this.emitter.emit(room, event, payload),
      }),
    } as unknown as RealtimeGateway['server'];
  }
}

/** Root module of main.demo.ts: the API's modules with DemoClock, and the demo runner. */
@Module({
  imports: [DemoClockModule, ...API_MODULES, RealtimeWorkerModule, DemoModule],
  providers: [RealtimeBridge],
})
export class DemoAppModule {}
