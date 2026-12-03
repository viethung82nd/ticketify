import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  DayType,
  type Holiday,
  type PriceRule,
  Role,
  type SeatPrice,
  SeatType,
} from '@ticketify/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { HolidayDto, ListHolidaysQueryDto, SeatPriceDto } from './dto/pricing.dto';
import { PriceRuleDto, UpdatePriceRuleDto } from './dto/price-rule.dto';
import { HolidaysService } from './holidays.service';
import { PriceRulesService } from './price-rules.service';
import { SeatPricesService } from './seat-prices.service';

@ApiTags('admin: pricing')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/seat-prices')
export class AdminSeatPricesController {
  constructor(private readonly prices: SeatPricesService) {}

  @Get()
  @ApiOkResponse({ description: 'The 9 cells: seat type × day type' })
  list(): Promise<SeatPrice[]> {
    return this.prices.list();
  }

  @Put(':seatType/:dayType')
  @ApiOkResponse({ description: 'Updated. Existing showtimes keep the price they locked in' })
  @ApiNotFoundResponse({ description: 'PRICE_NOT_FOUND' })
  update(
    @Param('seatType', new ParseEnumPipe(SeatType)) seatType: SeatType,
    @Param('dayType', new ParseEnumPipe(DayType)) dayType: DayType,
    @Body() dto: SeatPriceDto,
  ): Promise<SeatPrice> {
    return this.prices.update(seatType, dayType, dto.price);
  }
}

@ApiTags('admin: pricing')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/holidays')
export class AdminHolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @ApiOkResponse({ description: 'Holidays of the year, by date' })
  list(@Query() query: ListHolidaysQueryDto): Promise<Holiday[]> {
    return this.holidays.list(query.year);
  }

  @Post()
  @ApiConflictResponse({ description: 'HOLIDAY_EXISTS' })
  create(@Body() dto: HolidayDto): Promise<Holiday> {
    return this.holidays.create(dto.date);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'HOLIDAY_NOT_FOUND' })
  remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.holidays.remove(id);
  }
}

@ApiTags('admin: pricing')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/price-rules')
export class AdminPriceRulesController {
  constructor(private readonly rules: PriceRulesService) {}

  @Get()
  @ApiOkResponse({ description: 'Every rule, newest validity first' })
  list(): Promise<PriceRule[]> {
    return this.rules.list();
  }

  @Post()
  @ApiConflictResponse({ description: 'PRICE_RULE_CONFLICT: same conditions and priority overlap' })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_DATE_RANGE' })
  create(@Body() dto: PriceRuleDto): Promise<PriceRule> {
    return this.rules.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Updated. Existing showtimes keep the price they locked in' })
  @ApiNotFoundResponse({ description: 'PRICE_RULE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PRICE_RULE_CONFLICT' })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_DATE_RANGE' })
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePriceRuleDto,
  ): Promise<PriceRule> {
    return this.rules.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'PRICE_RULE_NOT_FOUND' })
  remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.rules.remove(id);
  }
}
