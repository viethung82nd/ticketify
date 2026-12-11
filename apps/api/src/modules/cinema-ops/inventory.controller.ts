import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type InventoryItem, type InventoryTransactionView, Role } from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CinemaAccessGuard } from '../cinemas/cinema-access.guard';
import {
  InventoryHistoryQueryDto,
  InventoryMovementDto,
  InventorySettingsDto,
} from './dto/inventory.dto';
import { InventoryService } from './inventory.service';

/** UC-M07: the cinema's snack stock. */
@ApiTags('manager: inventory')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND, PRODUCT_NOT_FOUND' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId/inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list(@Param('cinemaId', ParseUUIDPipe) cinemaId: string): Promise<InventoryItem[]> {
    return this.inventory.list(cinemaId);
  }

  @Get('transactions')
  history(
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Query() query: InventoryHistoryQueryDto,
  ): Promise<InventoryTransactionView[]> {
    return this.inventory.history(cinemaId, query);
  }

  /** A receipt, an adjustment after a count, or a write-off. */
  @Post('movements')
  @HttpCode(HttpStatus.OK)
  @ApiUnprocessableEntityResponse({ description: 'STOCK_INSUFFICIENT (3a)' })
  move(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Body() dto: InventoryMovementDto,
  ): Promise<InventoryItem> {
    return this.inventory.move(user.id, cinemaId, dto);
  }

  /** Pause switch and low-stock level. */
  @Patch(':productId')
  settings(
    @CurrentUser() user: AuthUser,
    @Param('cinemaId', ParseUUIDPipe) cinemaId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: InventorySettingsDto,
  ): Promise<InventoryItem> {
    return this.inventory.settings(user.id, cinemaId, productId, dto);
  }
}
