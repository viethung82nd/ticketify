import {
  type ApproveRefund,
  type BookingCase,
  bookingCaseSchema,
  type BulkScheduleApplyRequest,
  type BulkSchedulePlan,
  bulkSchedulePlanSchema,
  type BulkSchedulePreviewRequest,
  type BulkScheduleResult,
  bulkScheduleResultSchema,
  type CinemaEmployee,
  cinemaEmployeeSchema,
  type CinemaFeedbackView,
  cinemaFeedbackSchema,
  type CinemaPerformance,
  cinemaPerformanceSchema,
  type ClosePosShift,
  type CopyScheduleRequest,
  type CreateEmployeeRequest,
  type CreateFeedback,
  type CreateRefundRequest,
  type ExchangeRequest,
  type ExchangeResult,
  exchangeResultSchema,
  type FeedbackStatus,
  type InventoryItem,
  inventoryItemSchema,
  type InventoryMovement,
  type InventorySettings,
  type InventoryTransactionView,
  inventoryTransactionSchema,
  type ModerateFeedback,
  type OccupancyItem,
  occupancyItemSchema,
  type HandOverPosShift,
  type OpenPosShift,
  type PaymentIssue,
  paymentIssueSchema,
  type PaymentQueryResult,
  paymentQueryResultSchema,
  type PosShiftStatus,
  type PosShiftView,
  posShiftSchema,
  type PublicFeedback,
  publicFeedbackSchema,
  type ReassignShowtimeResult,
  reassignShowtimeResultSchema,
  type RefundRequestView,
  refundRequestSchema,
  type RefundStatus,
  type ReportPreset,
  type ReprintRequest,
  type RoomMaintenance,
  roomMaintenanceSchema,
  type SalesChannel,
  type ScheduleCopyResult,
  scheduleCopyResultSchema,
  type SeatMaintenanceRequest,
  type SetWeekShiftsRequest,
  type TicketPrint,
  ticketPrintSchema,
  type UpdateEmployeeRequest,
  type UpdateFeedback,
  type UpdateRoomStatusRequest,
  type UpdateShowtimeRequest,
  type WeekShifts,
  weekShiftsSchema,
} from '@ticketify/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

/** Every manager route of the cinema operations (UC-M01–M12) sits under this path. */
const m = (cinemaId: string) => `/manager/cinemas/${cinemaId}`;
const list =
  <T>(schema: z.ZodType<T>) =>
  (data: unknown) =>
    z.array(schema).parse(data);

export const opsKeys = {
  all: (cinemaId: string) => ['ops', cinemaId] as const,
  staff: (cinemaId: string) => ['ops', cinemaId, 'staff'] as const,
  week: (cinemaId: string, weekStart: string) => ['ops', cinemaId, 'week', weekStart] as const,
  occupancy: (cinemaId: string, date: string) => ['ops', cinemaId, 'occupancy', date] as const,
  maintenance: (cinemaId: string, roomId: string) =>
    ['ops', cinemaId, 'maintenance', roomId] as const,
  refunds: (cinemaId: string, status?: RefundStatus) =>
    ['ops', cinemaId, 'refunds', status ?? 'all'] as const,
  bookingCase: (cinemaId: string, code: string) => ['ops', cinemaId, 'case', code] as const,
  issues: (cinemaId: string, q: string) => ['ops', cinemaId, 'issues', q] as const,
  inventory: (cinemaId: string) => ['ops', cinemaId, 'inventory'] as const,
  history: (cinemaId: string) => ['ops', cinemaId, 'inventory-history'] as const,
  shifts: (cinemaId: string, status?: PosShiftStatus) =>
    ['ops', cinemaId, 'pos-shifts', status ?? 'all'] as const,
  performance: (cinemaId: string, query: PerformanceQuery) =>
    ['ops', cinemaId, 'performance', query] as const,
  feedback: (cinemaId: string, filter: FeedbackFilter) =>
    ['ops', cinemaId, 'feedback', filter] as const,
};

/** Invalidate everything of one cinema after a change: the screens are small, the data cheap. */
export function useOpsMutation<TArgs, TResult>(
  cinemaId: string,
  fn: (args: TArgs) => Promise<TResult>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => client.invalidateQueries({ queryKey: opsKeys.all(cinemaId) }),
  });
}

// ─── UC-M10 employees and weekly shifts ───

export const listEmployees = async (cinemaId: string): Promise<CinemaEmployee[]> =>
  list(cinemaEmployeeSchema)((await apiClient.get<unknown>(`${m(cinemaId)}/staff`)).data);
export const createEmployee = (cinemaId: string, body: CreateEmployeeRequest) =>
  apiClient.post(`${m(cinemaId)}/staff`, body);
export const updateEmployee = (cinemaId: string, userId: string, body: UpdateEmployeeRequest) =>
  apiClient.patch(`${m(cinemaId)}/staff/${userId}`, body);
/** CINEMA_MANAGER only: rooms of this cinema; [] = the whole cinema. */
export const setEmployeeRooms = (cinemaId: string, userId: string, roomIds: string[]) =>
  apiClient.put(`${m(cinemaId)}/staff/${userId}/rooms`, { roomIds });
export const lockEmployee = (cinemaId: string, userId: string, reason: string) =>
  apiClient.post(`${m(cinemaId)}/staff/${userId}/lock`, { reason });
export const unlockEmployee = (cinemaId: string, userId: string) =>
  apiClient.post(`${m(cinemaId)}/staff/${userId}/unlock`);
export const getWeek = async (cinemaId: string, weekStart: string): Promise<WeekShifts> =>
  weekShiftsSchema.parse(
    (await apiClient.get<unknown>(`${m(cinemaId)}/shifts`, { params: { weekStart } })).data,
  );
export const setWeek = (cinemaId: string, body: SetWeekShiftsRequest) =>
  apiClient.put(`${m(cinemaId)}/shifts`, body);

export const useEmployees = (cinemaId: string) =>
  useQuery({ queryKey: opsKeys.staff(cinemaId), queryFn: () => listEmployees(cinemaId) });
export const useWeek = (cinemaId: string, weekStart: string) =>
  useQuery({
    queryKey: opsKeys.week(cinemaId, weekStart),
    queryFn: () => getWeek(cinemaId, weekStart),
  });

// ─── UC-M01 / M02 schedule ───

export const updateShowtime = (cinemaId: string, id: string, body: UpdateShowtimeRequest) =>
  apiClient.patch(`${m(cinemaId)}/showtimes/${id}`, body);
export const copySchedule = async (
  cinemaId: string,
  body: CopyScheduleRequest,
): Promise<ScheduleCopyResult> =>
  scheduleCopyResultSchema.parse(
    (await apiClient.post<unknown>(`${m(cinemaId)}/showtimes/copy`, body)).data,
  );
/** Simple scheduling: what the bulk form would create, problems marked, nothing written. */
export const previewBulkSchedule = async (
  cinemaId: string,
  body: BulkSchedulePreviewRequest,
): Promise<BulkSchedulePlan> =>
  bulkSchedulePlanSchema.parse(
    (await apiClient.post<unknown>(`${m(cinemaId)}/showtimes/bulk/preview`, body)).data,
  );
/** All or nothing: a 409 BULK_SCHEDULE_CONFLICTS carries `details.items` checked again. */
export const applyBulkSchedule = async (
  cinemaId: string,
  body: BulkScheduleApplyRequest,
): Promise<BulkScheduleResult> =>
  bulkScheduleResultSchema.parse(
    (await apiClient.post<unknown>(`${m(cinemaId)}/showtimes/bulk`, body)).data,
  );
export const getOccupancy = async (cinemaId: string, date: string): Promise<OccupancyItem[]> =>
  list(occupancyItemSchema)(
    (await apiClient.get<unknown>(`${m(cinemaId)}/showtimes/occupancy`, { params: { date } })).data,
  );
export const reassignShowtime = async (
  cinemaId: string,
  id: string,
  roomId: string,
): Promise<ReassignShowtimeResult> =>
  reassignShowtimeResultSchema.parse(
    (await apiClient.post<unknown>(`${m(cinemaId)}/showtimes/${id}/reassign`, { roomId })).data,
  );
export const useOccupancy = (cinemaId: string, date: string) =>
  useQuery({
    queryKey: opsKeys.occupancy(cinemaId, date),
    queryFn: () => getOccupancy(cinemaId, date),
    placeholderData: keepPreviousData,
  });

// ─── UC-M03 rooms ───

const room = (cinemaId: string, roomId: string) => `${m(cinemaId)}/rooms/${roomId}`;
export const getMaintenance = async (cinemaId: string, roomId: string): Promise<RoomMaintenance> =>
  roomMaintenanceSchema.parse(
    (await apiClient.get<unknown>(`${room(cinemaId, roomId)}/maintenance`)).data,
  );
export const setRoomStatus = (cinemaId: string, roomId: string, body: UpdateRoomStatusRequest) =>
  apiClient.patch(`${room(cinemaId, roomId)}/status`, body);
export const maintainSeats = (cinemaId: string, roomId: string, body: SeatMaintenanceRequest) =>
  apiClient.post(`${room(cinemaId, roomId)}/maintenance`, body);
export const restoreSeats = (cinemaId: string, roomId: string, seatIds: string[]) =>
  apiClient.post(`${room(cinemaId, roomId)}/maintenance/restore`, { seatIds });
export const useMaintenance = (cinemaId: string, roomId: string) =>
  useQuery({
    queryKey: opsKeys.maintenance(cinemaId, roomId),
    queryFn: () => getMaintenance(cinemaId, roomId),
    enabled: roomId !== '',
  });

// ─── UC-M04 / M05 refunds and exchanges ───

export const getBookingCase = async (cinemaId: string, code: string): Promise<BookingCase> =>
  bookingCaseSchema.parse(
    (await apiClient.get<unknown>(`${m(cinemaId)}/bookings/${encodeURIComponent(code)}`)).data,
  );
export const listRefunds = async (
  cinemaId: string,
  status?: RefundStatus,
): Promise<RefundRequestView[]> =>
  list(refundRequestSchema)(
    (await apiClient.get<unknown>(`${m(cinemaId)}/refund-requests`, { params: { status } })).data,
  );
export const approveRefund = (cinemaId: string, id: string, body: ApproveRefund) =>
  apiClient.post(`${m(cinemaId)}/refund-requests/${id}/approve`, body);
export const rejectRefund = (cinemaId: string, id: string, note: string) =>
  apiClient.post(`${m(cinemaId)}/refund-requests/${id}/reject`, { note });
export const refundNow = (cinemaId: string, body: CreateRefundRequest & ApproveRefund) =>
  apiClient.post(`${m(cinemaId)}/refunds`, body);
export const exchangeBooking = async (
  cinemaId: string,
  body: ExchangeRequest,
): Promise<ExchangeResult> =>
  exchangeResultSchema.parse(
    (await apiClient.post<unknown>(`${m(cinemaId)}/exchanges`, body)).data,
  );

export const useRefunds = (cinemaId: string, status?: RefundStatus) =>
  useQuery({
    queryKey: opsKeys.refunds(cinemaId, status),
    queryFn: () => listRefunds(cinemaId, status),
  });
export const useBookingCase = (cinemaId: string, code: string) =>
  useQuery({
    queryKey: opsKeys.bookingCase(cinemaId, code),
    queryFn: () => getBookingCase(cinemaId, code),
    enabled: code !== '',
    retry: false,
  });

// ─── UC-M09 payment issues ───

export const listIssues = async (cinemaId: string, q: string): Promise<PaymentIssue[]> =>
  list(paymentIssueSchema)(
    (
      await apiClient.get<unknown>(`${m(cinemaId)}/payment-issues`, {
        params: { q: q || undefined },
      })
    ).data,
  );
export const queryPayment = async (
  cinemaId: string,
  paymentId: string,
): Promise<PaymentQueryResult> =>
  paymentQueryResultSchema.parse(
    (await apiClient.post<unknown>(`${m(cinemaId)}/payment-issues/${paymentId}/query`)).data,
  );
export const useIssues = (cinemaId: string, q: string) =>
  useQuery({
    queryKey: opsKeys.issues(cinemaId, q),
    queryFn: () => listIssues(cinemaId, q),
    placeholderData: keepPreviousData,
  });

// ─── UC-M07 inventory ───

export const listInventory = async (cinemaId: string): Promise<InventoryItem[]> =>
  list(inventoryItemSchema)((await apiClient.get<unknown>(`${m(cinemaId)}/inventory`)).data);
export const listInventoryHistory = async (cinemaId: string): Promise<InventoryTransactionView[]> =>
  list(inventoryTransactionSchema)(
    (await apiClient.get<unknown>(`${m(cinemaId)}/inventory/transactions`)).data,
  );
export const moveStock = (cinemaId: string, body: InventoryMovement) =>
  apiClient.post(`${m(cinemaId)}/inventory/movements`, body);
export const setInventory = (cinemaId: string, productId: string, body: InventorySettings) =>
  apiClient.patch(`${m(cinemaId)}/inventory/${productId}`, body);
export const useInventory = (cinemaId: string) =>
  useQuery({ queryKey: opsKeys.inventory(cinemaId), queryFn: () => listInventory(cinemaId) });
export const useInventoryHistory = (cinemaId: string) =>
  useQuery({ queryKey: opsKeys.history(cinemaId), queryFn: () => listInventoryHistory(cinemaId) });

// ─── UC-M08 counter shifts ───

export const listShifts = async (
  cinemaId: string,
  status?: PosShiftStatus,
): Promise<PosShiftView[]> =>
  list(posShiftSchema)(
    (await apiClient.get<unknown>(`${m(cinemaId)}/pos-shifts`, { params: { status } })).data,
  );
export const closeShift = (cinemaId: string, shiftId: string, body: ClosePosShift) =>
  apiClient.post(`${m(cinemaId)}/pos-shifts/${shiftId}/close`, body);
export const useShifts = (cinemaId: string, status?: PosShiftStatus) =>
  useQuery({
    queryKey: opsKeys.shifts(cinemaId, status),
    queryFn: () => listShifts(cinemaId, status),
  });

// ─── UC-M11 performance report ───

export interface PerformanceQuery {
  preset: ReportPreset;
  from?: string;
  to?: string;
  movieId?: string;
  channel?: SalesChannel;
}
export const getPerformance = async (
  cinemaId: string,
  query: PerformanceQuery,
): Promise<CinemaPerformance> =>
  cinemaPerformanceSchema.parse(
    (await apiClient.get<unknown>(`${m(cinemaId)}/performance`, { params: query })).data,
  );
/** Downloads an export with the session's token (a plain link would not carry it). */
export async function downloadPerformance(
  cinemaId: string,
  query: PerformanceQuery,
  format: 'xlsx' | 'pdf',
): Promise<void> {
  const res = await apiClient.get<Blob>(`${m(cinemaId)}/performance/export.${format}`, {
    params: query,
    responseType: 'blob',
  });
  const url = URL.createObjectURL(res.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = `bao-cao-rap.${format}`;
  link.click();
  URL.revokeObjectURL(url);
}
export const usePerformance = (cinemaId: string, query: PerformanceQuery) =>
  useQuery({
    queryKey: opsKeys.performance(cinemaId, query),
    queryFn: () => getPerformance(cinemaId, query),
    placeholderData: keepPreviousData,
  });

// ─── UC-M12 feedback ───

export interface FeedbackFilter {
  rating?: number;
  status?: FeedbackStatus;
  incident?: boolean;
}
export const listFeedback = async (
  cinemaId: string,
  filter: FeedbackFilter,
): Promise<CinemaFeedbackView[]> =>
  list(cinemaFeedbackSchema)(
    (await apiClient.get<unknown>(`${m(cinemaId)}/feedback`, { params: filter })).data,
  );
export type FeedbackAction = 'respond' | 'resolve' | 'incident' | 'report' | 'hide';
export const actOnFeedback = (cinemaId: string, id: string, action: FeedbackAction, note: string) =>
  apiClient.post(`${m(cinemaId)}/feedback/${id}/${action}`, { note });
export const useFeedback = (cinemaId: string, filter: FeedbackFilter) =>
  useQuery({
    queryKey: opsKeys.feedback(cinemaId, filter),
    queryFn: () => listFeedback(cinemaId, filter),
  });

/** Platform admin. */
export const listModeration = async (): Promise<CinemaFeedbackView[]> =>
  list(cinemaFeedbackSchema)(
    (await apiClient.get<unknown>('/admin/cinema-feedback/moderation')).data,
  );
export const moderateFeedback = (id: string, body: ModerateFeedback) =>
  apiClient.post(`/admin/cinema-feedback/${id}/moderate`, body);
export const useModeration = () =>
  useQuery({ queryKey: ['admin', 'feedback-moderation'], queryFn: listModeration });

/** Customers. */
export const listCinemaFeedback = async (cinemaId: string): Promise<PublicFeedback[]> =>
  list(publicFeedbackSchema)((await apiClient.get<unknown>(`/cinemas/${cinemaId}/feedback`)).data);
export const listMyFeedback = async (): Promise<CinemaFeedbackView[]> =>
  list(cinemaFeedbackSchema)((await apiClient.get<unknown>('/me/cinema-feedback')).data);
export const writeFeedback = (body: CreateFeedback) => apiClient.post('/cinema-feedback', body);
export const editFeedback = (id: string, body: UpdateFeedback) =>
  apiClient.patch(`/me/cinema-feedback/${id}`, body);

// ─── Counter (staff) ───

export const requestRefund = (body: CreateRefundRequest) =>
  apiClient.post('/staff/refund-requests', body);
export const reprintTickets = async (
  bookingId: string,
  body: ReprintRequest,
): Promise<TicketPrint> =>
  ticketPrintSchema.parse(
    (await apiClient.post<unknown>(`/staff/bookings/${bookingId}/reprint`, body)).data,
  );
export const listMyTills = async (): Promise<PosShiftView[]> =>
  list(posShiftSchema)((await apiClient.get<unknown>('/staff/pos-shifts')).data);
export const openTill = (body: OpenPosShift) => apiClient.post('/staff/pos-shifts', body);
export const handOverTill = (shiftId: string, body: HandOverPosShift) =>
  apiClient.post(`/staff/pos-shifts/${shiftId}/request-close`, body);
export const useMyTills = () => useQuery({ queryKey: ['staff', 'tills'], queryFn: listMyTills });
