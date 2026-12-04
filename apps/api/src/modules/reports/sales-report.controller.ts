import { Controller, Get, Header, Query, Res, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { SalesReport } from '@ticketify/shared';
import { Role } from '@ticketify/shared';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator';
import { SalesReportQueryDto } from './dto/sales-report.dto';
import { exportFileName, salesReportPdf, salesReportXlsx } from './sales-report-export';
import { SalesReportService } from './sales-report.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The sales report and its exports (UC-A10). ADMIN only; the same figures in every format. */
@ApiTags('admin: reports')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@ApiBadRequestResponse({ description: 'VALIDATION_FAILED: dates, from <= to, at most 92 days' })
@Roles(Role.ADMIN)
@Controller('admin/reports/sales')
export class SalesReportController {
  constructor(private readonly sales: SalesReportService) {}

  @Get()
  @ApiOkResponse({ description: 'Revenue by tickets, combos and discounts; by movie and by day' })
  report(@Query() query: SalesReportQueryDto): Promise<SalesReport> {
    return this.sales.report(query);
  }

  @Get('export.xlsx')
  @ApiProduces(XLSX)
  @Header('Content-Type', XLSX)
  @Header('Cache-Control', 'no-store')
  async xlsx(
    @Query() query: SalesReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const report = await this.sales.report(query);
    res.attachment(exportFileName(report, 'xlsx'));
    return new StreamableFile(await salesReportXlsx(report));
  }

  @Get('export.pdf')
  @ApiProduces('application/pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Cache-Control', 'no-store')
  async pdf(
    @Query() query: SalesReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const report = await this.sales.report(query);
    res.attachment(exportFileName(report, 'pdf'));
    return new StreamableFile(await salesReportPdf(report));
  }
}
