import { Module } from '@nestjs/common';
import {
  AdminCombosController,
  AdminProductsController,
  CombosController,
} from './combos.controller';
import { CombosService } from './combos.service';
import { ProductsService } from './products.service';

/** Combos sold with tickets (ROADMAP 1.16), their products and stock (UC-A04). */
@Module({
  controllers: [CombosController, AdminCombosController, AdminProductsController],
  providers: [CombosService, ProductsService],
})
export class CombosModule {}
