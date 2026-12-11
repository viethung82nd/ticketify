import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type AdminCombo, type Combo, type Product, Role } from '@ticketify/shared';
import { Public } from '../../common/decorators/public.decorator';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CombosService } from './combos.service';
import { CreateComboDto, UpdateComboDto } from './dto/combo.dto';
import { CinemaFilterDto } from '../cinemas/dto/cinema.dto';
import { CreateProductDto, ProductCinemaDto, UpdateProductDto } from './dto/product.dto';
import { ProductsService } from './products.service';

const uuid = new ParseUUIDPipe();

@ApiTags('combos')
@Public()
@Controller('combos')
export class CombosController {
  constructor(private readonly combos: CombosService) {}

  @Get()
  @ApiOkResponse({
    description: 'Active combos, by name; inStock is about the stock of ?cinemaId= when given',
  })
  list(@Query() query: CinemaFilterDto): Promise<Combo[]> {
    return this.combos.listPublic(query.cinemaId);
  }
}

@ApiTags('admin: combos')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/combos')
export class AdminCombosController {
  constructor(private readonly combos: CombosService) {}

  @Get()
  @ApiOkResponse({
    description:
      'Every combo (active or not), by name, with booking counts; inStock as in GET /combos',
  })
  list(@Query() query: CinemaFilterDto): Promise<AdminCombo[]> {
    return this.combos.listAdmin(query.cinemaId);
  }

  @Post()
  @ApiCreatedResponse({ description: 'Created' })
  @ApiConflictResponse({ description: 'COMBO_NAME_TAKEN (ignoring case and diacritics)' })
  create(@Body() dto: CreateComboDto): Promise<AdminCombo> {
    return this.combos.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Updated; existing bookings keep their name/price snapshot' })
  @ApiNotFoundResponse({ description: 'COMBO_NOT_FOUND' })
  @ApiConflictResponse({ description: 'COMBO_NAME_TAKEN' })
  update(@Param('id', uuid) id: string, @Body() dto: UpdateComboDto): Promise<AdminCombo> {
    return this.combos.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'COMBO_NOT_FOUND' })
  @ApiConflictResponse({ description: 'COMBO_IN_USE: referenced by bookings, switch it off' })
  remove(@Param('id', uuid) id: string): Promise<void> {
    return this.combos.remove(id);
  }
}

@ApiTags('admin: combos')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/products')
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ApiOkResponse({
    description:
      'Every product, by name, with its stock at ?cinemaId= and units held by unpaid bookings there',
  })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  list(@Query() query: ProductCinemaDto): Promise<Product[]> {
    return this.products.list(query.cinemaId);
  }

  @Post()
  @ApiCreatedResponse({ description: 'Created, with stockQuantity at ?cinemaId=' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PRODUCT_NAME_TAKEN' })
  create(
    @CurrentUser() user: AuthUser,
    @Query() query: ProductCinemaDto,
    @Body() dto: CreateProductDto,
  ): Promise<Product> {
    return this.products.create(query.cinemaId, dto, user.id);
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Updated; stock at ?cinemaId= changes by stockDelta' })
  @ApiNotFoundResponse({ description: 'PRODUCT_NOT_FOUND, CINEMA_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PRODUCT_NAME_TAKEN' })
  @ApiUnprocessableEntityResponse({ description: 'STOCK_NEGATIVE' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Query() query: ProductCinemaDto,
    @Body() dto: UpdateProductDto,
  ): Promise<Product> {
    return this.products.update(id, query.cinemaId, dto, user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'PRODUCT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PRODUCT_IN_USE: in a combo or a booking, switch it off' })
  remove(@Param('id', uuid) id: string): Promise<void> {
    return this.products.remove(id);
  }
}
