import { ADMIN_PAYMENT_LIMITS, parseStatementCsv } from '@ticketify/shared';
import { statementHash } from './reconciliation.service';

describe('parseStatementCsv (UC-A09)', () => {
  it('reads the columns in any order, quoted fields, blank lines and a BOM', () => {
    const bom = String.fromCharCode(0xfeff);
    const result = parseStatementCsv(
      `${bom}Amount,PAID_AT,transaction_id\r\n90000,2026-12-01T10:00:00+07:00,"T-1"\r\n\r\n` +
        '120000,2026-12-01T03:05:00Z,"T,""2"""\n',
    );
    expect(result).toEqual({
      ok: true,
      lines: [
        {
          lineNo: 1,
          providerTransactionId: 'T-1',
          amount: 90_000,
          paidAt: '2026-12-01T03:00:00.000Z',
        },
        {
          lineNo: 2,
          providerTransactionId: 'T,"2"',
          amount: 120_000,
          paidAt: '2026-12-01T03:05:00.000Z',
        },
      ],
    });
  });

  it('names every bad line: amount, date without offset, duplicate id', () => {
    const result = parseStatementCsv(
      'transaction_id,amount,paid_at\n' +
        'A,90.000,2026-12-01T10:00:00+07:00\n' +
        'B,1,2026-12-01 10:00\n' +
        'C,1,2026-12-01T10:00:00+07:00\n' +
        'C,1,2026-12-01T10:00:00+07:00\n',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((error) => error.lineNo)).toEqual([1, 2, 4]);
  });

  it('refuses a header without the required columns, an empty file, and too many lines', () => {
    expect(parseStatementCsv('id,amount\n1,2').ok).toBe(false);
    expect(parseStatementCsv('transaction_id,amount,paid_at\n\n').ok).toBe(false);
    const many = Array.from(
      { length: ADMIN_PAYMENT_LIMITS.csvMaxLines + 1 },
      (_, i) => `T${i},1,2026-12-01T10:00:00Z`,
    );
    const result = parseStatementCsv(['transaction_id,amount,paid_at', ...many].join('\n'));
    expect(result.ok).toBe(false);
  });
});

describe('statementHash', () => {
  it('ignores line endings, a BOM and trailing blank lines, not the provider', () => {
    const csv = 'transaction_id,amount,paid_at\nT,1,2026-12-01T10:00:00Z';
    const bom = String.fromCharCode(0xfeff);
    expect(statementHash('MOMO', `${bom}${csv.replace('\n', '\r\n')}\r\n\r\n`)).toBe(
      statementHash('MOMO', csv),
    );
    expect(statementHash('SEPAY', csv)).not.toBe(statementHash('MOMO', csv));
  });
});
