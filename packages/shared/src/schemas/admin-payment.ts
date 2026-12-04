/**
 * Transactions for the admin (UC-A09): the payment attempts of a booking, asking the gateway
 * again, marking a refund made outside the system (decision D2), and reconciling a gateway
 * statement (CSV) against the payments.
 */
import { z } from 'zod';
import { PaymentProvider, PaymentStatus, ReconciliationLineStatus } from '../enums.js';

export const ADMIN_PAYMENT_LIMITS = {
  noteMin: 1,
  noteMax: 1_000,
  /**
   * Characters of CSV per import. The CSV travels as JSON text, under the API's 100 kB body limit,
   * which stays as it is for every other route; a longer statement is imported in several files
   * (by day, for example).
   */
  csvMaxChars: 90_000,
  /** Statement lines per import, header excluded. */
  csvMaxLines: 2_000,
  fileNameMax: 200,
  /** Parse errors returned at most (the rest are counted). */
  csvErrorsMax: 20,
} as const;

/** Statuses in which the gateway did take the money. */
export const MONEY_RECEIVED_STATUSES: readonly PaymentStatus[] = [
  PaymentStatus.SUCCESS,
  PaymentStatus.REFUND_REQUIRED,
  PaymentStatus.REFUNDED,
];

// ─── Payments of a booking ───

export const adminPaymentSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid(),
  provider: z.enum(PaymentProvider),
  status: z.enum(PaymentStatus),
  amount: z.number().int(),
  txnRef: z.string(),
  providerTransactionId: z.string().nullable(),
  responseCode: z.string().nullable(),
  createdAt: z.string(),
  processedAt: z.string().nullable(),
  reconciledAt: z.string().nullable(),
});
export type AdminPayment = z.infer<typeof adminPaymentSchema>;

/** `POST /admin/payments/:id/recheck`: what asking the gateway again did. */
export const RecheckOutcome = {
  /** The gateway said paid: the booking was confirmed (or sent to review, or REFUND_REQUIRED). */
  PAID: 'paid',
  /** Not paid, and the hold was over: the booking expired as it would have anyway. */
  EXPIRED: 'expired',
  /** The hold is still running: the IPN or the expiry job will decide; nothing was done. */
  ON_HOLD: 'early',
  /** Another worker is settling this booking right now. */
  BUSY: 'skipped',
  /** The booking was already settled. */
  NOTHING_TO_DO: 'noop',
} as const;
export type RecheckOutcome = (typeof RecheckOutcome)[keyof typeof RecheckOutcome];

export const recheckResultSchema = z.object({
  outcome: z.enum(RecheckOutcome),
  payment: adminPaymentSchema,
});
export type RecheckResult = z.infer<typeof recheckResultSchema>;

/** `POST /admin/payments/:id/mark-refunded`. */
export const markRefundedRequestSchema = z.object({
  note: z
    .string()
    .trim()
    .min(ADMIN_PAYMENT_LIMITS.noteMin, { error: 'Vui lòng ghi chú cách đã hoàn tiền' })
    .max(ADMIN_PAYMENT_LIMITS.noteMax, {
      error: `Ghi chú tối đa ${ADMIN_PAYMENT_LIMITS.noteMax} ký tự`,
    }),
});
export type MarkRefundedRequest = z.infer<typeof markRefundedRequestSchema>;

// ─── Statement CSV ───

/** One line of a gateway statement, as parsed. */
export interface StatementLine {
  /** 1-based, header excluded. */
  lineNo: number;
  providerTransactionId: string;
  amount: number;
  paidAt: string;
}

export interface StatementParseError {
  lineNo: number;
  message: string;
}

export type StatementParseResult =
  | { ok: true; lines: StatementLine[] }
  | { ok: false; errors: StatementParseError[]; errorCount: number };

/** The columns a statement must have, in any order (header names, any case). */
export const STATEMENT_COLUMNS = ['transaction_id', 'amount', 'paid_at'] as const;

/** Splits one CSV line; a field may be wrapped in double quotes ("" inside is one quote). */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') {
      fields.push(field.trim());
      field = '';
    } else field += char;
  }
  fields.push(field.trim());
  return fields;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses a statement: a header naming `transaction_id`, `amount` (whole VND) and `paid_at`
 * (ISO 8601 with its offset, e.g. `2026-12-01T19:05:00+07:00`), then one line per transaction.
 * Blank lines are skipped. A transaction id listed twice is an error: the file is not trusted.
 */
export function parseStatementCsv(text: string): StatementParseResult {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = splitCsvLine(rows[0] ?? '').map((name) => name.toLowerCase());
  const column = Object.fromEntries(STATEMENT_COLUMNS.map((name) => [name, header.indexOf(name)]));
  const missing = STATEMENT_COLUMNS.filter((name) => column[name] === -1);
  if (missing.length > 0) {
    return {
      ok: false,
      errorCount: 1,
      errors: [{ lineNo: 0, message: `Dòng tiêu đề thiếu cột: ${missing.join(', ')}` }],
    };
  }
  const lines: StatementLine[] = [];
  const errors: StatementParseError[] = [];
  const seen = new Set<string>();
  let lineNo = 0;
  for (const row of rows.slice(1)) {
    if (row.trim() === '') continue;
    lineNo += 1;
    const fields = splitCsvLine(row);
    const id = fields[column.transaction_id!] ?? '';
    const amountText = fields[column.amount!] ?? '';
    const paidAt = fields[column.paid_at!] ?? '';
    const problems: string[] = [];
    if (id === '' || id.length > 64) problems.push('mã giao dịch trống hoặc quá dài');
    else if (seen.has(id)) problems.push(`mã giao dịch ${id} lặp lại`);
    if (!/^\d{1,10}$/.test(amountText) || Number(amountText) > 2_000_000_000) {
      problems.push('số tiền phải là số nguyên VND');
    }
    if (!ISO_INSTANT.test(paidAt) || Number.isNaN(Date.parse(paidAt))) {
      problems.push('paid_at phải có dạng ISO 8601 kèm múi giờ');
    }
    if (problems.length > 0) {
      errors.push({ lineNo, message: problems.join('; ') });
      continue;
    }
    seen.add(id);
    lines.push({
      lineNo,
      providerTransactionId: id,
      amount: Number(amountText),
      paidAt: new Date(paidAt).toISOString(),
    });
  }
  if (lines.length + errors.length === 0) {
    errors.push({ lineNo: 0, message: 'Tệp không có dòng giao dịch nào' });
  } else if (lineNo > ADMIN_PAYMENT_LIMITS.csvMaxLines) {
    errors.unshift({
      lineNo: 0,
      message: `Tối đa ${ADMIN_PAYMENT_LIMITS.csvMaxLines} dòng mỗi lần nhập`,
    });
  }
  if (errors.length > 0) {
    return {
      ok: false,
      errorCount: errors.length,
      errors: errors.slice(0, ADMIN_PAYMENT_LIMITS.csvErrorsMax),
    };
  }
  return { ok: true, lines };
}

// ─── Reconciliation ───

/** `POST /admin/reconciliation`. */
export const reconciliationImportRequestSchema = z.object({
  provider: z.enum(PaymentProvider),
  fileName: z.string().trim().max(ADMIN_PAYMENT_LIMITS.fileNameMax).optional(),
  csv: z
    .string()
    .min(1, { error: 'Vui lòng chọn tệp sao kê' })
    .max(ADMIN_PAYMENT_LIMITS.csvMaxChars, {
      error: `Tệp quá lớn (tối đa ${ADMIN_PAYMENT_LIMITS.csvMaxChars / 1000} 000 ký tự): hãy tách theo ngày`,
    }),
});
export type ReconciliationImportRequest = z.infer<typeof reconciliationImportRequestSchema>;

export const reconciliationBatchSchema = z.object({
  id: z.uuid(),
  provider: z.enum(PaymentProvider),
  fileName: z.string().nullable(),
  periodFrom: z.string(),
  periodTo: z.string(),
  lineCount: z.number().int(),
  reconciledCount: z.number().int(),
  missingInSystemCount: z.number().int(),
  missingInStatementCount: z.number().int(),
  amountMismatchCount: z.number().int(),
  importedBy: z.object({ id: z.uuid(), fullName: z.string() }).nullable(),
  createdAt: z.string(),
});
export type ReconciliationBatch = z.infer<typeof reconciliationBatchSchema>;

export const reconciliationLineSchema = z.object({
  id: z.uuid(),
  status: z.enum(ReconciliationLineStatus),
  lineNo: z.number().int().nullable(),
  providerTransactionId: z.string().nullable(),
  statementAmount: z.number().int().nullable(),
  paidAt: z.string().nullable(),
  paymentId: z.uuid().nullable(),
  systemAmount: z.number().int().nullable(),
  bookingCode: z.string().nullable(),
});
export type ReconciliationLine = z.infer<typeof reconciliationLineSchema>;

export const reconciliationDetailSchema = reconciliationBatchSchema.extend({
  lines: z.array(reconciliationLineSchema),
  /** True when this file had been imported before: the earlier result is returned unchanged. */
  alreadyImported: z.boolean(),
});
export type ReconciliationDetail = z.infer<typeof reconciliationDetailSchema>;

/** Machine-readable `code` values of the admin transaction API errors. */
export const AdminPaymentErrorCode = {
  PAYMENT_NOT_FOUND: 'PAYMENT_NOT_FOUND',
  /** 409: recheck is for a PENDING attempt only. */
  PAYMENT_NOT_PENDING: 'PAYMENT_NOT_PENDING',
  /** 409: only a REFUND_REQUIRED attempt can be marked refunded. */
  PAYMENT_NOT_REFUND_REQUIRED: 'PAYMENT_NOT_REFUND_REQUIRED',
  /** 400: the statement could not be read; `details` lists the lines. */
  STATEMENT_INVALID: 'STATEMENT_INVALID',
  BATCH_NOT_FOUND: 'BATCH_NOT_FOUND',
} as const;
export type AdminPaymentErrorCode =
  (typeof AdminPaymentErrorCode)[keyof typeof AdminPaymentErrorCode];
