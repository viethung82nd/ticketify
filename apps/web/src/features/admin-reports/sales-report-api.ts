import { type SalesReport, type SalesReportQuery, salesReportSchema } from '@ticketify/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

/** `GET /admin/reports/sales` (UC-A10). */
export async function getSalesReport(query: SalesReportQuery): Promise<SalesReport> {
  return salesReportSchema.parse(
    (await apiClient.get<unknown>('/admin/reports/sales', { params: query })).data,
  );
}

export const useSalesReport = (query: SalesReportQuery) =>
  useQuery({
    queryKey: ['admin', 'reports', 'sales', query],
    queryFn: () => getSalesReport(query),
    placeholderData: keepPreviousData,
  });

/**
 * Downloads an export with the admin's token (a plain link would carry no Authorization header):
 * fetched as a blob, then saved under the name the API gave it.
 */
export async function downloadSalesExport(query: SalesReportQuery, format: 'xlsx' | 'pdf') {
  const res = await apiClient.get<Blob>(`/admin/reports/sales/export.${format}`, {
    params: query,
    responseType: 'blob',
  });
  const disposition = String(res.headers['content-disposition'] ?? '');
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? `doanh-thu.${format}`;
  const url = URL.createObjectURL(res.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
