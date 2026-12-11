import { InventoryTxnType, type InventoryItem, ManualInventoryType } from '@ticketify/shared';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import {
  moveStock,
  setInventory,
  useInventory,
  useInventoryHistory,
  useOpsMutation,
} from '@/features/cinema-ops/ops-api';
import { Panel, td, th, useAction, when } from '@/features/cinema-ops/ops-ui';

const TYPE_LABELS: Record<InventoryTxnType, string> = {
  [InventoryTxnType.RECEIPT]: 'Nhập kho',
  [InventoryTxnType.ADJUSTMENT]: 'Kiểm kê',
  [InventoryTxnType.WRITE_OFF]: 'Hủy hàng',
  [InventoryTxnType.SALE]: 'Bán',
  [InventoryTxnType.RETURN]: 'Trả lại',
};

function MovementForm({ cinemaId, items }: { cinemaId: string; items: InventoryItem[] }) {
  const [productId, setProductId] = useState('');
  const [type, setType] = useState<ManualInventoryType>(ManualInventoryType.RECEIPT);
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const action = useAction();
  const move = useOpsMutation(cinemaId, () =>
    moveStock(cinemaId, { productId, type, quantity: Number(quantity), reason: reason.trim() }),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await action.run(() => move.mutateAsync(undefined))) {
      setQuantity('');
      setReason('');
      toast({ tone: 'success', title: 'Đã ghi phiếu kho' });
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Sản phẩm</span>
        <Select
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
          required
          className="w-56"
        >
          <option value="">Chọn…</option>
          {items.map((item) => (
            <option key={item.productId} value={item.productId}>
              {item.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Loại phiếu</span>
        <Select
          value={type}
          onChange={(e) => setType(e.target.value as ManualInventoryType)}
          className="w-40"
        >
          {Object.values(ManualInventoryType).map((value) => (
            <option key={value} value={value}>
              {TYPE_LABELS[value]}
            </option>
          ))}
        </Select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">
          {type === ManualInventoryType.ADJUSTMENT ? 'Chênh lệch (±)' : 'Số lượng'}
        </span>
        <Input
          type="number"
          required
          min={type === ManualInventoryType.ADJUSTMENT ? undefined : 1}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="w-28"
        />
      </label>
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Lý do</span>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          minLength={3}
          className="w-64"
        />
      </label>
      <Button type="submit" disabled={action.busy}>
        Ghi phiếu
      </Button>
      <div className="w-full">
        <FormAlert message={action.error} />
      </div>
    </form>
  );
}

/** `/manager/cinemas/:cinemaId/inventory` (UC-M07). */
export function ManagerInventoryPage() {
  const { cinemaId = '' } = useParams();
  const { data, error, refetch } = useInventory(cinemaId);
  const { data: history } = useInventoryHistory(cinemaId);
  const action = useAction();
  const settings = useOpsMutation(
    cinemaId,
    (args: { productId: string; salePaused?: boolean; minQuantity?: number }) =>
      setInventory(cinemaId, args.productId, {
        salePaused: args.salePaused,
        minQuantity: args.minQuantity,
      }),
  );

  return (
    <AdminShell
      title="Kho bắp nước"
      description="Tồn kho tại rạp, phiếu nhập/kiểm kê/hủy và lịch sử biến động."
    >
      <div className="space-y-6 pb-10">
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <>
            <Panel title="Ghi phiếu kho">
              <MovementForm cinemaId={cinemaId} items={data ?? []} />
            </Panel>
            <Panel title="Tồn kho">
              <FormAlert message={action.error} />
              <TableScroll label="Tồn kho" busy={!data}>
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr>
                      <th className={th}>Sản phẩm</th>
                      <th className={th}>Tồn</th>
                      <th className={th}>Đang giữ</th>
                      <th className={th}>Mức cảnh báo</th>
                      <th className={th}>Bán</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.map((item) => (
                      <tr key={item.productId} className="border-t border-line/10">
                        <td className={`${td} text-cream`}>
                          {item.name}
                          {!item.isActive && (
                            <span className="block text-xs text-muted-foreground">
                              Admin đã tắt
                            </span>
                          )}
                        </td>
                        <td
                          className={`${td} tabular-nums ${item.lowStock ? 'font-semibold text-destructive' : ''}`}
                        >
                          {item.stockQuantity}
                          {item.lowStock && <span className="sr-only"> (sắp hết)</span>}
                        </td>
                        <td className={`${td} tabular-nums`}>{item.reservedQuantity}</td>
                        <td className={td}>
                          <Input
                            type="number"
                            min={0}
                            aria-label={`Mức cảnh báo ${item.name}`}
                            defaultValue={item.minQuantity}
                            onBlur={(e) => {
                              const minQuantity = Number(e.target.value);
                              if (minQuantity !== item.minQuantity)
                                void action.run(() =>
                                  settings.mutateAsync({ productId: item.productId, minQuantity }),
                                );
                            }}
                            className="h-9 w-24"
                          />
                        </td>
                        <td className={td}>
                          <Button
                            size="sm"
                            variant={item.salePaused ? 'outline' : 'secondary'}
                            disabled={action.busy}
                            onClick={() =>
                              void action.run(() =>
                                settings.mutateAsync({
                                  productId: item.productId,
                                  salePaused: !item.salePaused,
                                }),
                              )
                            }
                          >
                            {item.salePaused ? 'Mở bán lại' : 'Tạm ngưng bán'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </Panel>
            <Panel title="Lịch sử kho">
              <TableScroll label="Lịch sử kho" busy={!history}>
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr>
                      <th className={th}>Lúc</th>
                      <th className={th}>Sản phẩm</th>
                      <th className={th}>Loại</th>
                      <th className={th}>Số lượng</th>
                      <th className={th}>Còn lại</th>
                      <th className={th}>Người ghi · lý do</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history?.map((row) => (
                      <tr key={row.id} className="border-t border-line/10">
                        <td className={`${td} tabular-nums`}>{when(row.createdAt)}</td>
                        <td className={td}>{row.productName}</td>
                        <td className={td}>{TYPE_LABELS[row.type]}</td>
                        <td className={`${td} tabular-nums`}>
                          {row.quantity > 0 ? `+${row.quantity}` : row.quantity}
                        </td>
                        <td className={`${td} tabular-nums`}>{row.balanceAfter}</td>
                        <td className={td}>
                          {row.actorName ?? 'Hệ thống'}
                          {(row.reason ?? row.reference) && (
                            <span className="block text-xs text-muted-foreground">
                              {row.reason ?? row.reference}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </Panel>
          </>
        )}
      </div>
    </AdminShell>
  );
}
