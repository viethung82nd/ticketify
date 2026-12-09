import { z } from 'zod';
import { ComboCategory } from '../enums.js';
import { formatVnd } from './pricing.js';

/** Limits shared by the API DTOs and the web forms so both validate the same way. */
export const COMBO_LIMITS = {
  nameMax: 100,
  descriptionMax: 500,
  /** VND. */
  priceMin: 1_000,
  priceMax: 500_000,
  /** Products in one combo (UC-A04). */
  itemsMax: 10,
  itemQuantityMax: 20,
  productNameMax: 100,
  /** Units of one product; also the largest single stock adjustment. */
  stockMax: 1_000_000,
} as const;

const priceRangeMessage = `Giá từ ${formatVnd(COMBO_LIMITS.priceMin)} ₫ đến ${formatVnd(COMBO_LIMITS.priceMax)} ₫`;

// ─── Requests ───

const nameSchema = z
  .string({ error: 'Vui lòng nhập tên combo' })
  .trim()
  .min(1, { error: 'Vui lòng nhập tên combo' })
  .max(COMBO_LIMITS.nameMax, { error: `Tên combo tối đa ${COMBO_LIMITS.nameMax} ký tự` });

const priceSchema = z
  .number({ error: 'Vui lòng nhập giá' })
  .int({ error: 'Giá phải là số nguyên (VND)' })
  .min(COMBO_LIMITS.priceMin, { error: priceRangeMessage })
  .max(COMBO_LIMITS.priceMax, { error: priceRangeMessage });

/** Optional free text; blank becomes `null`. */
const descriptionSchema = z
  .string()
  .trim()
  .max(COMBO_LIMITS.descriptionMax, {
    error: `Mô tả tối đa ${COMBO_LIMITS.descriptionMax} ký tự`,
  })
  .transform((value) => (value === '' ? null : value))
  .nullable();

/** One product of a combo and how many of it (UC-A04). */
export const comboItemInputSchema = z.object({
  productId: z.uuid({ error: 'Sản phẩm không hợp lệ' }),
  quantity: z
    .number()
    .int()
    .min(1, { error: 'Số lượng tối thiểu 1' })
    .max(COMBO_LIMITS.itemQuantityMax, { error: `Tối đa ${COMBO_LIMITS.itemQuantityMax}` }),
});
export type ComboItemInput = z.infer<typeof comboItemInputSchema>;

/** What a combo is made of; empty = no stock limit. Each product at most once. */
const comboItemsSchema = z
  .array(comboItemInputSchema)
  .max(COMBO_LIMITS.itemsMax, { error: `Tối đa ${COMBO_LIMITS.itemsMax} sản phẩm` })
  .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, {
    error: 'Một sản phẩm chỉ được chọn một lần',
  });

/**
 * `POST /admin/combos`. Names are unique ignoring case and Vietnamese diacritics
 * ("Bắp rang" = "bap RANG", `409 COMBO_NAME_TAKEN`).
 */
export const createComboRequestSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional(),
  price: priceSchema,
  /** Left out: `COMBO`. */
  category: z.enum(ComboCategory).optional(),
  isActive: z.boolean().optional(),
  items: comboItemsSchema.optional(),
});
export type CreateComboRequest = z.input<typeof createComboRequestSchema>;

/** `PATCH /admin/combos/:id`: only the fields sent change. */
export const updateComboRequestSchema = z.object({
  name: nameSchema.optional(),
  description: descriptionSchema.optional(),
  price: priceSchema.optional(),
  category: z.enum(ComboCategory).optional(),
  isActive: z.boolean().optional(),
  /** Replaces the whole list when sent. */
  items: comboItemsSchema.optional(),
});
export type UpdateComboRequest = z.input<typeof updateComboRequestSchema>;

// ─── Responses ───

/** `GET /combos`: active combos only, by Vietnamese name order. */
export const comboSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  /** VND. Bookings copy name and price, so later edits never change an existing order. */
  price: z.number().int(),
  /** A combo, or a drink or snack sold on its own (ROADMAP C.8). */
  category: z.enum(ComboCategory),
  /** `false` when a product it contains is switched off or has too little stock (UC-A04). */
  inStock: z.boolean(),
});
export type Combo = z.infer<typeof comboSchema>;

/** `GET /admin/combos`: every combo. */
export const adminComboSchema = comboSchema.extend({
  isActive: z.boolean(),
  /** Booking lines that reference the combo; a combo with any cannot be deleted. */
  bookingCount: z.number().int(),
  items: z.array(
    z.object({ productId: z.uuid(), productName: z.string(), quantity: z.number().int() }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminCombo = z.infer<typeof adminComboSchema>;

// ─── Products and stock (UC-A04) ───

const productNameSchema = z
  .string({ error: 'Vui lòng nhập tên sản phẩm' })
  .trim()
  .min(1, { error: 'Vui lòng nhập tên sản phẩm' })
  .max(COMBO_LIMITS.productNameMax, {
    error: `Tên sản phẩm tối đa ${COMBO_LIMITS.productNameMax} ký tự`,
  });

/** `POST /admin/products`. */
export const createProductRequestSchema = z.object({
  name: productNameSchema,
  stockQuantity: z.number().int().min(0).max(COMBO_LIMITS.stockMax),
  isActive: z.boolean().optional(),
});
export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;

/**
 * `PATCH /admin/products/:id`. Stock changes by `stockDelta` (e.g. +50 after a delivery, -3 for
 * spoilage), never by setting a number: holds take units at the same time, and a delta cannot
 * overwrite what they took. The result may not go below 0 (`422 STOCK_NEGATIVE`).
 */
export const updateProductRequestSchema = z.object({
  name: productNameSchema.optional(),
  isActive: z.boolean().optional(),
  stockDelta: z.number().int().min(-COMBO_LIMITS.stockMax).max(COMBO_LIMITS.stockMax).optional(),
});
export type UpdateProductRequest = z.infer<typeof updateProductRequestSchema>;

export const productSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Units left to sell. */
  stockQuantity: z.number().int(),
  /** Units held by unpaid bookings (already taken out of `stockQuantity`). */
  reservedQuantity: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Product = z.infer<typeof productSchema>;

/** Machine-readable `code` values of combo API errors. */
export const ComboErrorCode = {
  COMBO_NOT_FOUND: 'COMBO_NOT_FOUND',
  /** 409: same name ignoring case and diacritics. */
  COMBO_NAME_TAKEN: 'COMBO_NAME_TAKEN',
  /** 409: referenced by bookings; switch it off (`isActive: false`) instead. */
  COMBO_IN_USE: 'COMBO_IN_USE',
  /** 422: `items` names products that do not exist; `details.productIds`. */
  INVALID_ITEMS: 'INVALID_ITEMS',
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  /** 409: another product has this name. */
  PRODUCT_NAME_TAKEN: 'PRODUCT_NAME_TAKEN',
  /** 409: the product is part of a combo or of a booking; switch it off instead. */
  PRODUCT_IN_USE: 'PRODUCT_IN_USE',
  /** 422: `stockDelta` would take the stock below 0; `details.stockQuantity` is what is left. */
  STOCK_NEGATIVE: 'STOCK_NEGATIVE',
} as const;
export type ComboErrorCode = (typeof ComboErrorCode)[keyof typeof ComboErrorCode];
