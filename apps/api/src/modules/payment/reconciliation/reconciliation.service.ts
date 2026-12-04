import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AdminPaymentErrorCode,
  MONEY_RECEIVED_STATUSES,
  type Page,
  type PaymentProvider,
  parseStatementCsv,
  type ReconciliationBatch,
  type ReconciliationDetail,
  type ReconciliationImportRequest,
  ReconciliationLineStatus,
  type StatementLine,
} from '@ticketify/shared';
import { apiException } from '../../../common/errors/api-error';
import type { Prisma } from '../../../generated/prisma/client';
import { ClockService } from '../../../infra/clock/clock.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';

/** One import reads a few thousand rows at most; generous bounds, nothing waits on a gateway. */
const IMPORT_TX = { maxWait: 10_000, timeout: 30_000 } as const;
const PAGE_SIZE = 20;

const BATCH_INCLUDE = {
  importer: { select: { id: true, fullName: true } },
} satisfies Prisma.ReconciliationBatchInclude;
type BatchRow = Prisma.ReconciliationBatchGetPayload<{ include: typeof BATCH_INCLUDE }>;

/**
 * Same file, same hash: the BOM and line endings do not count, nor do trailing blank lines. The
 * provider is part of it, so one CSV imported as MoMo and as VNPay is two reconciliations.
 */
export function statementHash(provider: PaymentProvider, csv: string): string {
  const normalized = csv
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trimEnd();
  return createHash('sha256').update(`${provider}\n${normalized}`).digest('hex');
}

interface Verdict {
  status: ReconciliationLineStatus;
  lineNo: number | null;
  providerTransactionId: string | null;
  statementAmount: number | null;
  paidAt: Date | null;
  paymentId: string | null;
  systemAmount: number | null;
}

/**
 * Reconciles a gateway statement against the payments (UC-A09). Read-only on money: the only
 * write outside the batch is `payments.reconciled_at`, set once, the first time a statement line
 * matches the payment exactly.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  /**
   * Imports one statement. The same file again (same provider and content) returns the first
   * result unchanged, with `alreadyImported`: an advisory lock on the hash makes two imports of
   * one file run one after the other, and the second finds the first one's batch (UNIQUE
   * file_hash is the backstop).
   *
   * Verdict of each line, by the gateway's transaction id (`payments.provider_transaction_id`):
   * - a payment that took the money (SUCCESS, REFUND_REQUIRED, REFUNDED) and the same amount:
   *   RECONCILED;
   * - such a payment with another amount: AMOUNT_MISMATCH;
   * - no such payment (unknown id, or an attempt the system recorded as not paid):
   *   MISSING_IN_SYSTEM.
   * Then every payment of that provider that took the money in the statement's period (its
   * `processed_at` between the first and the last `paid_at`) and is absent from the file:
   * MISSING_IN_STATEMENT.
   */
  async import(
    adminId: string,
    request: ReconciliationImportRequest,
  ): Promise<ReconciliationDetail> {
    const parsed = parseStatementCsv(request.csv);
    if (!parsed.ok) {
      throw apiException(
        HttpStatus.BAD_REQUEST,
        AdminPaymentErrorCode.STATEMENT_INVALID,
        'The statement could not be read',
        { errors: parsed.errors, errorCount: parsed.errorCount },
      );
    }
    const fileHash = statementHash(request.provider, request.csv);
    const now = this.clock.now();

    const { batchId, alreadyImported } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reconciliation:${fileHash}`}))`;
      const existing = await tx.reconciliationBatch.findUnique({
        where: { fileHash },
        select: { id: true },
      });
      if (existing) return { batchId: existing.id, alreadyImported: true };

      const verdicts = await this.verdicts(tx, request.provider, parsed.lines);
      const count = (status: ReconciliationLineStatus) =>
        verdicts.filter((verdict) => verdict.status === status).length;
      const times = parsed.lines.map((line) => line.paidAt).sort();
      const batch = await tx.reconciliationBatch.create({
        data: {
          provider: request.provider,
          fileHash,
          fileName: request.fileName || null,
          importedBy: adminId,
          periodFrom: new Date(times[0]!),
          periodTo: new Date(times[times.length - 1]!),
          lineCount: verdicts.length,
          reconciledCount: count(ReconciliationLineStatus.RECONCILED),
          missingInSystemCount: count(ReconciliationLineStatus.MISSING_IN_SYSTEM),
          missingInStatementCount: count(ReconciliationLineStatus.MISSING_IN_STATEMENT),
          amountMismatchCount: count(ReconciliationLineStatus.AMOUNT_MISMATCH),
          createdAt: now,
        },
        select: { id: true },
      });
      await tx.reconciliationLine.createMany({
        data: verdicts.map((verdict) => ({ ...verdict, batchId: batch.id })),
      });
      const matched = verdicts
        .filter((verdict) => verdict.status === ReconciliationLineStatus.RECONCILED)
        .map((verdict) => verdict.paymentId!);
      if (matched.length > 0) {
        await tx.payment.updateMany({
          where: { id: { in: matched }, reconciledAt: null },
          data: { reconciledAt: now },
        });
      }
      return { batchId: batch.id, alreadyImported: false };
    }, IMPORT_TX);

    return this.detail(batchId, alreadyImported);
  }

  private async verdicts(
    tx: Prisma.TransactionClient,
    provider: PaymentProvider,
    lines: StatementLine[],
  ): Promise<Verdict[]> {
    const ids = lines.map((line) => line.providerTransactionId);
    const payments = await tx.payment.findMany({
      where: { provider, providerTransactionId: { in: ids } },
      select: { id: true, amount: true, status: true, providerTransactionId: true },
    });
    const byTransaction = new Map(payments.map((p) => [p.providerTransactionId!, p]));
    const verdicts: Verdict[] = lines.map((line) => {
      const payment = byTransaction.get(line.providerTransactionId);
      const received = payment && MONEY_RECEIVED_STATUSES.includes(payment.status);
      return {
        status: !received
          ? ReconciliationLineStatus.MISSING_IN_SYSTEM
          : payment.amount === line.amount
            ? ReconciliationLineStatus.RECONCILED
            : ReconciliationLineStatus.AMOUNT_MISMATCH,
        lineNo: line.lineNo,
        providerTransactionId: line.providerTransactionId,
        statementAmount: line.amount,
        paidAt: new Date(line.paidAt),
        paymentId: payment?.id ?? null,
        systemAmount: payment?.amount ?? null,
      };
    });

    const times = lines.map((line) => line.paidAt).sort();
    const absent = await tx.payment.findMany({
      where: {
        provider,
        status: { in: [...MONEY_RECEIVED_STATUSES] },
        processedAt: { gte: new Date(times[0]!), lte: new Date(times[times.length - 1]!) },
        OR: [{ providerTransactionId: null }, { providerTransactionId: { notIn: ids } }],
      },
      select: { id: true, amount: true, providerTransactionId: true, processedAt: true },
      orderBy: [{ processedAt: 'asc' }, { id: 'asc' }],
    });
    for (const payment of absent) {
      verdicts.push({
        status: ReconciliationLineStatus.MISSING_IN_STATEMENT,
        lineNo: null,
        providerTransactionId: payment.providerTransactionId,
        statementAmount: null,
        paidAt: payment.processedAt,
        paymentId: payment.id,
        systemAmount: payment.amount,
      });
    }
    return verdicts;
  }

  /** Imports, newest first. */
  async list(page = 1): Promise<Page<ReconciliationBatch>> {
    const [total, rows] = await Promise.all([
      this.prisma.reconciliationBatch.count(),
      this.prisma.reconciliationBatch.findMany({
        include: BATCH_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    return { items: rows.map((row) => this.batchView(row)), total, page, pageSize: PAGE_SIZE };
  }

  /** One import with every verdict: problems first, then the reconciled lines in file order. */
  async detail(id: string, alreadyImported = false): Promise<ReconciliationDetail> {
    const batch = await this.prisma.reconciliationBatch.findUnique({
      where: { id },
      include: BATCH_INCLUDE,
    });
    if (!batch) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        AdminPaymentErrorCode.BATCH_NOT_FOUND,
        'Reconciliation not found',
      );
    }
    const lines = await this.prisma.reconciliationLine.findMany({
      where: { batchId: id },
      include: { payment: { select: { booking: { select: { code: true } } } } },
    });
    const rank = (status: ReconciliationLineStatus) =>
      status === ReconciliationLineStatus.RECONCILED ? 1 : 0;
    lines.sort(
      (a, b) =>
        rank(a.status) - rank(b.status) ||
        (a.lineNo ?? Number.MAX_SAFE_INTEGER) - (b.lineNo ?? Number.MAX_SAFE_INTEGER) ||
        (a.paidAt?.getTime() ?? 0) - (b.paidAt?.getTime() ?? 0) ||
        a.id.localeCompare(b.id),
    );
    return {
      ...this.batchView(batch),
      alreadyImported,
      lines: lines.map((line) => ({
        id: line.id,
        status: line.status,
        lineNo: line.lineNo,
        providerTransactionId: line.providerTransactionId,
        statementAmount: line.statementAmount,
        paidAt: line.paidAt?.toISOString() ?? null,
        paymentId: line.paymentId,
        systemAmount: line.systemAmount,
        bookingCode: line.payment?.booking.code ?? null,
      })),
    };
  }

  private batchView(row: BatchRow): ReconciliationBatch {
    return {
      id: row.id,
      provider: row.provider,
      fileName: row.fileName,
      periodFrom: row.periodFrom.toISOString(),
      periodTo: row.periodTo.toISOString(),
      lineCount: row.lineCount,
      reconciledCount: row.reconciledCount,
      missingInSystemCount: row.missingInSystemCount,
      missingInStatementCount: row.missingInStatementCount,
      amountMismatchCount: row.amountMismatchCount,
      importedBy: row.importer ? { id: row.importer.id, fullName: row.importer.fullName } : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
