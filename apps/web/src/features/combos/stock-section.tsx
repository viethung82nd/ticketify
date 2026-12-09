import {
  type AdminCombo,
  COMBO_LIMITS,
  type ComboItemInput,
  type Product,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Package, Plus, Trash2, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { catalogErrorMessage } from '@/features/catalog/catalog-errors';
import {
  comboKeys,
  createProduct,
  deleteProduct,
  productKeys,
  updateCombo,
  updateProduct,
  useProducts,
} from './combos-api';

function useRefreshStock() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: productKeys.all }),
      queryClient.invalidateQueries({ queryKey: comboKeys.admin }),
    ]);
}

/** Whole number from text, or `undefined` (sign allowed when `signed`). */
const parseInteger = (text: string, signed = false): number | undefined => {
  const trimmed = text.trim();
  if (!(signed ? /^[+-]?\d+$/ : /^\d+$/).test(trimmed)) return undefined;
  return Number(trimmed);
};

function AddProductForm({ cinemaId }: { cinemaId: string }) {
  const refresh = useRefreshStock();
  const [name, setName] = useState('');
  const [stock, setStock] = useState('0');
  const create = useMutation({
    mutationFn: () =>
      createProduct(cinemaId, { name: name.trim(), stockQuantity: parseInteger(stock) ?? 0 }),
    onSuccess: async () => {
      setName('');
      setStock('0');
      await refresh();
    },
  });
  const stockValue = parseInteger(stock);
  const valid =
    name.trim().length > 0 && stockValue !== undefined && stockValue <= COMBO_LIMITS.stockMax;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) create.mutate();
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Tên sản phẩm</span>
        <Input
          value={name}
          maxLength={COMBO_LIMITS.productNameMax}
          onChange={(e) => setName(e.target.value)}
          className="h-9 w-56"
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Tồn kho ban đầu tại rạp này</span>
        <Input
          inputMode="numeric"
          value={stock}
          onChange={(e) => setStock(e.target.value)}
          className="h-9 w-28 text-right tabular-nums"
        />
      </label>
      <Button type="submit" size="sm" className="rounded-lg" disabled={!valid || create.isPending}>
        {create.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
        Thêm sản phẩm
      </Button>
      {create.error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {catalogErrorMessage(create.error)}
        </p>
      )}
    </form>
  );
}

function ProductRow({ product, cinemaId }: { product: Product; cinemaId: string }) {
  const refresh = useRefreshStock();
  const [delta, setDelta] = useState('');
  const deltaValue = parseInteger(delta, true);
  const adjust = useMutation({
    mutationFn: (stockDelta: number) => updateProduct(product.id, cinemaId, { stockDelta }),
    onSuccess: async () => {
      setDelta('');
      await refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: () => updateProduct(product.id, cinemaId, { isActive: !product.isActive }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: () => deleteProduct(product.id), onSuccess: refresh });
  const error = adjust.error ?? toggle.error ?? remove.error;

  const onAdjust = (event: FormEvent) => {
    event.preventDefault();
    if (deltaValue !== undefined && deltaValue !== 0) adjust.mutate(deltaValue);
  };

  return (
    <tr className="align-top">
      <td className="px-4 py-3">
        <span className="font-medium text-cream">{product.name}</span>
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {catalogErrorMessage(error)}
          </p>
        )}
      </td>
      <td className="px-4 py-3 text-right text-cream tabular-nums">
        {product.stockQuantity.toLocaleString('vi-VN')}
      </td>
      <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
        {product.reservedQuantity.toLocaleString('vi-VN')}
      </td>
      <td className="px-4 py-3">
        <form onSubmit={onAdjust} noValidate className="flex gap-1">
          <Input
            value={delta}
            inputMode="numeric"
            placeholder="+50 / -3"
            aria-label={`Nhập thêm hoặc trừ tồn kho ${product.name}`}
            onChange={(e) => setDelta(e.target.value)}
            className="h-9 w-24 text-right tabular-nums"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="rounded-lg"
            disabled={deltaValue === undefined || deltaValue === 0 || adjust.isPending}
          >
            {adjust.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Cập nhật
          </Button>
        </form>
      </td>
      <td className="px-4 py-3">
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={product.isActive}
          aria-label={`${product.isActive ? 'Đang bán' : 'Đã tắt'}: sản phẩm ${product.name}`}
          disabled={toggle.isPending}
          onClick={() => toggle.mutate()}
          className="rounded-full border border-line/15 px-3"
        >
          {product.isActive ? 'Đang bán' : 'Đã tắt'}
        </Button>
      </td>
      <td className="px-4 py-3 text-right">
        <Button
          variant="ghost"
          size="sm"
          className="rounded-lg text-destructive hover:text-destructive"
          aria-label={`Xóa sản phẩm ${product.name}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          <Trash2 aria-hidden />
          Xóa
        </Button>
      </td>
    </tr>
  );
}

/**
 * Products and their stock at one cinema (UC-A04, ROADMAP C.2). Stock changes by a signed amount
 * (a delivery, spoilage): unpaid bookings hold units at the same time, so the page never sets an
 * absolute number.
 */
export function ProductsSection({ cinemaId }: { cinemaId: string }) {
  const { data, isPending, error, refetch } = useProducts(cinemaId);
  return (
    <section aria-labelledby="products-heading" className="mt-10 space-y-4">
      <div>
        <h2
          id="products-heading"
          className="flex items-center gap-2 text-lg font-semibold text-cream"
        >
          <Package className="size-5" aria-hidden />
          Sản phẩm và tồn kho
        </h2>
        <p className="text-sm text-muted-foreground">
          Mỗi combo gồm các sản phẩm bên dưới. Tồn kho tính riêng cho từng rạp: khách giữ ghế ở rạp
          nào thì trừ kho rạp đó ngay; đơn hết hạn hoặc bị hủy sẽ trả lại. “Đang giữ” là số đã trừ
          cho các đơn chưa thanh toán.
        </p>
      </div>
      <AddProductForm cinemaId={cinemaId} />
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-32 animate-pulse rounded-2xl bg-line/5"
        />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState title="Chưa có sản phẩm nào" />
      ) : (
        <TableScroll label="Danh sách sản phẩm">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Danh sách sản phẩm</caption>
            <thead className="border-b border-line/10 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Sản phẩm
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Tồn kho
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Đang giữ
                </th>
                <th scope="col" className="px-4 py-3">
                  Nhập / trừ
                </th>
                <th scope="col" className="px-4 py-3">
                  Trạng thái
                </th>
                <th scope="col" className="px-4 py-3">
                  <span className="sr-only">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/5">
              {data.map((product) => (
                <ProductRow
                  key={`${product.id}:${product.updatedAt}:${product.stockQuantity}`}
                  product={product}
                  cinemaId={cinemaId}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </section>
  );
}

/** What a combo is made of, with an inline editor (UC-A04). Empty = no stock limit. */
export function ComboItemsCell({ combo, cinemaId }: { combo: AdminCombo; cinemaId: string }) {
  const refresh = useRefreshStock();
  const products = useProducts(cinemaId);
  const [editing, setEditing] = useState(false);
  const [items, setItems] = useState<ComboItemInput[]>(() =>
    combo.items.map(({ productId, quantity }) => ({ productId, quantity })),
  );
  const save = useMutation({
    mutationFn: () => updateCombo(combo.id, { items }),
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
  });
  const unused = (products.data ?? []).filter(
    (product) => !items.some((item) => item.productId === product.id),
  );

  if (!editing) {
    return (
      <div className="space-y-1 text-xs">
        {combo.items.length === 0 ? (
          <span className="text-muted-foreground">Không giới hạn</span>
        ) : (
          <ul>
            {combo.items.map((item) => (
              <li key={item.productId} className="text-cream">
                {item.quantity} × {item.productName}
              </li>
            ))}
          </ul>
        )}
        {!combo.inStock && <span className="font-medium text-destructive">Hết hàng</span>}
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs"
          aria-label={`Sửa thành phần combo ${combo.name}`}
          onClick={() => setEditing(true)}
        >
          Sửa thành phần
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2 text-xs">
      {items.map((item, index) => {
        const name = products.data?.find((p) => p.id === item.productId)?.name ?? '…';
        return (
          <div key={item.productId} className="flex items-center gap-1">
            <Input
              inputMode="numeric"
              value={String(item.quantity)}
              aria-label={`Số lượng ${name}`}
              onChange={(e) => {
                const quantity = Math.min(
                  Math.max(parseInteger(e.target.value) ?? 1, 1),
                  COMBO_LIMITS.itemQuantityMax,
                );
                setItems((current) =>
                  current.map((other, i) => (i === index ? { ...other, quantity } : other)),
                );
              }}
              className="h-8 w-14 text-right tabular-nums"
            />
            <span className="flex-1 text-cream">× {name}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Bỏ ${name}`}
              onClick={() => setItems((current) => current.filter((_, i) => i !== index))}
            >
              <X aria-hidden />
            </Button>
          </div>
        );
      })}
      {unused.length > 0 && items.length < COMBO_LIMITS.itemsMax && (
        <Select
          value=""
          aria-label="Thêm sản phẩm vào combo"
          className="h-8 text-xs"
          onChange={(e) => {
            const productId = e.target.value;
            if (productId) setItems((current) => [...current, { productId, quantity: 1 }]);
          }}
        >
          <option value="">+ Thêm sản phẩm…</option>
          {unused.map((product) => (
            <option key={product.id} value={product.id}>
              {product.name}
            </option>
          ))}
        </Select>
      )}
      <div className="flex gap-1">
        <Button
          size="sm"
          className="rounded-lg"
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
          Lưu
        </Button>
        <Button size="sm" variant="ghost" className="rounded-lg" onClick={() => setEditing(false)}>
          Hủy
        </Button>
      </div>
      {save.error && (
        <p role="alert" className="text-destructive">
          {catalogErrorMessage(save.error)}
        </p>
      )}
    </div>
  );
}
