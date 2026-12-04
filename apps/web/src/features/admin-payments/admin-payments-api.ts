import {
  type AdminPayment,
  adminPaymentSchema,
  pageSchema,
  type Page,
  type ReconciliationBatch,
  reconciliationBatchSchema,
  type ReconciliationDetail,
  reconciliationDetailSchema,
  type ReconciliationImportRequest,
  type RecheckResult,
  recheckResultSchema,
} from '@ticketify/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

/** UC-A09: payment attempts, recheck, refunds marked by hand, statement reconciliation. */
export async function listPaymentsOf(bookingId: string): Promise<AdminPayment[]> {
  const res = await apiClient.get<unknown>('/admin/payments', { params: { bookingId } });
  return z.array(adminPaymentSchema).parse(res.data);
}

export async function recheckPayment(id: string): Promise<RecheckResult> {
  return recheckResultSchema.parse(
    (await apiClient.post<unknown>(`/admin/payments/${id}/recheck`)).data,
  );
}

export async function markPaymentRefunded(id: string, note: string): Promise<AdminPayment> {
  const res = await apiClient.post<unknown>(`/admin/payments/${id}/mark-refunded`, { note });
  return adminPaymentSchema.parse(res.data);
}

export async function importStatement(
  body: ReconciliationImportRequest,
): Promise<ReconciliationDetail> {
  return reconciliationDetailSchema.parse(
    (await apiClient.post<unknown>('/admin/reconciliation', body)).data,
  );
}

const batchPageSchema = pageSchema(reconciliationBatchSchema);

export async function listReconciliations(page: number): Promise<Page<ReconciliationBatch>> {
  const res = await apiClient.get<unknown>('/admin/reconciliation', { params: { page } });
  return batchPageSchema.parse(res.data);
}

export async function getReconciliation(id: string): Promise<ReconciliationDetail> {
  return reconciliationDetailSchema.parse(
    (await apiClient.get<unknown>(`/admin/reconciliation/${id}`)).data,
  );
}

export const adminPaymentKeys = {
  ofBooking: (bookingId: string) => ['admin', 'payments', bookingId] as const,
  reconciliations: ['admin', 'reconciliation'] as const,
  reconciliationPage: (page: number) => ['admin', 'reconciliation', 'page', page] as const,
  reconciliation: (id: string) => ['admin', 'reconciliation', id] as const,
};

export const usePaymentsOf = (bookingId: string) =>
  useQuery({
    queryKey: adminPaymentKeys.ofBooking(bookingId),
    queryFn: () => listPaymentsOf(bookingId),
  });

export const useReconciliations = (page: number) =>
  useQuery({
    queryKey: adminPaymentKeys.reconciliationPage(page),
    queryFn: () => listReconciliations(page),
    placeholderData: keepPreviousData,
  });

export const useReconciliation = (id: string | null) =>
  useQuery({
    queryKey: adminPaymentKeys.reconciliation(id ?? ''),
    queryFn: () => getReconciliation(id!),
    enabled: id !== null,
  });
