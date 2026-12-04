import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Page, ReconciliationBatch, ReconciliationDetail } from '@ticketify/shared';
import { Role } from '@ticketify/shared';
import type { Response } from 'express';
import { type AuthUser, CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { ReconciliationImportDto, ReconciliationListQueryDto } from '../dto/admin-payments.dto';
import { ReconciliationService } from './reconciliation.service';

/** Gateway statements reconciled against the payments (UC-A09). ADMIN only. */
@ApiTags('admin: reconciliation')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  @Post()
  @ApiCreatedResponse({ description: 'Imported: every verdict, problems first' })
  @ApiOkResponse({ description: 'This file was imported before: that result, unchanged' })
  @ApiBadRequestResponse({ description: 'STATEMENT_INVALID (details.errors lists the lines)' })
  async import(
    @CurrentUser() admin: AuthUser,
    @Body() dto: ReconciliationImportDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReconciliationDetail> {
    const detail = await this.reconciliation.import(admin.id, dto);
    if (detail.alreadyImported) res.status(200);
    return detail;
  }

  @Get()
  @ApiOkResponse({ description: 'Imports, newest first' })
  list(@Query() query: ReconciliationListQueryDto): Promise<Page<ReconciliationBatch>> {
    return this.reconciliation.list(query.page);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'One import with every verdict' })
  @ApiNotFoundResponse({ description: 'BATCH_NOT_FOUND' })
  detail(@Param('id', new ParseUUIDPipe()) id: string): Promise<ReconciliationDetail> {
    return this.reconciliation.detail(id);
  }
}
