import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiTags } from '@nestjs/swagger';
import { type CinemaPerformance, formatVnd, Role } from '@ticketify/shared';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  exportFileName,
  type ReportExtra,
  salesReportPdf,
  salesReportXlsx,
} from '../reports/sales-report-export';
import { PerformanceQueryDto } from './dto/performance.dto';
import { PerformanceService } from './performance.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The cinema's own lines in an export: its name, counter snacks, SPP, peak hours. */
function extraOf(performance: CinemaPerformance): ReportExtra {
  const peak = performance.peakHours
    .slice(0, 3)
    .map((row) => `${String(row.hour).padStart(2, '0')}h (${row.tickets} vé)`)
    .join(', ');
  return {
    title: `Báo cáo hiệu suất — ${performance.cinemaName}`,
    lines: [
      ['Bắp nước bán lẻ tại quầy', `${formatVnd(performance.concessionRevenue)} ₫`],
      [
        'Combo trung bình mỗi vé (SPP)',
        performance.spp === null ? '—' : `${formatVnd(performance.spp)} ₫`,
      ],
      ['Khung giờ cao điểm', peak || 'Không có giao dịch trong kỳ'],
    ],
  };
}

/** UC-M11: the cinema's performance report and its exports. */
@ApiTags('manager: reports')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/performance')
export class PerformanceController {
  constructor(private readonly performance: PerformanceService) {}

  @Get()
  report(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Query() query: PerformanceQueryDto,
  ): Promise<CinemaPerformance> {
    return this.performance.report(cinemaId, query);
  }

  @Get('export.xlsx')
  @Header('Content-Type', XLSX)
  @Header('Cache-Control', 'no-store')
  async xlsx(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Query() query: PerformanceQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const performance = await this.performance.report(cinemaId, query);
    res.attachment(exportFileName(performance.report, 'xlsx'));
    return new StreamableFile(await salesReportXlsx(performance.report, extraOf(performance)));
  }

  @Get('export.pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Cache-Control', 'no-store')
  async pdf(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Query() query: PerformanceQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const performance = await this.performance.report(cinemaId, query);
    res.attachment(exportFileName(performance.report, 'pdf'));
    return new StreamableFile(await salesReportPdf(performance.report, extraOf(performance)));
  }
}
