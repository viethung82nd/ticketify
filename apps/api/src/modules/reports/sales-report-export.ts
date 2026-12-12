import {
  formatVnd,
  SALES_CHANNEL_LABELS,
  type SalesFigures,
  type SalesReport,
} from '@ticketify/shared';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { TicketFont, ticketFonts } from '../delivery/ticket-fonts';

/** File name of an export, e.g. `doanh-thu_2026-11-01_2026-11-30.xlsx`. */
export const exportFileName = (report: SalesReport, extension: 'xlsx' | 'pdf'): string =>
  `doanh-thu_${report.from}_${report.to}.${extension}`;

const dmy = (date: string) => date.split('-').reverse().join('/');

/** The filters of a report, in words, for the heading of an export. */
export function filterLine(report: SalesReport): string {
  const parts = [`Từ ${dmy(report.from)} đến ${dmy(report.to)} (${report.timeZone})`];
  if (report.filters.movieTitle) parts.push(`Phim: ${report.filters.movieTitle}`);
  if (report.filters.roomName) parts.push(`Phòng: ${report.filters.roomName}`);
  if (report.filters.roomFormat) parts.push(`Định dạng: ${report.filters.roomFormat}`);
  if (report.filters.channel) parts.push(`Kênh: ${SALES_CHANNEL_LABELS[report.filters.channel]}`);
  return parts.join(' · ');
}

const FIGURE_COLUMNS: { header: string; key: keyof SalesFigures }[] = [
  { header: 'Số đơn', key: 'bookings' },
  { header: 'Số vé', key: 'tickets' },
  { header: 'Doanh thu vé', key: 'ticketRevenue' },
  { header: 'Doanh thu combo', key: 'comboRevenue' },
  { header: 'Giảm giá voucher', key: 'voucherDiscount' },
  { header: 'Doanh thu thuần', key: 'revenue' },
];
const MONEY_FORMAT = '#,##0" ₫"';

/**
 * The report as an Excel workbook: a summary sheet, then one row per movie and one per day. Every
 * amount is a number cell (VND), so the sheet can be summed and checked; the rows of each sheet add
 * up to the summary.
 */
/** UC-M11: a cinema's own export: its name in the title and the extra performance lines. */
export interface ReportExtra {
  title: string;
  lines: [string, string | number][];
}

export async function salesReportXlsx(report: SalesReport, extra?: ReportExtra): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'Ticketify';

  const summary = book.addWorksheet('Tổng quan');
  summary.columns = [{ width: 34 }, { width: 22 }];
  summary.addRow([extra?.title ?? 'Báo cáo doanh thu Ticketify']).font = { bold: true, size: 14 };
  summary.addRow([filterLine(report)]);
  summary.addRow([]);
  const lines: [string, number, boolean][] = [
    ['Số đơn', report.totals.bookings, false],
    ['Số vé', report.totals.tickets, false],
    ['Doanh thu vé', report.totals.ticketRevenue, true],
    ['Doanh thu combo', report.totals.comboRevenue, true],
    ['Giảm giá voucher', report.totals.voucherDiscount, true],
    ['Doanh thu thuần', report.totals.revenue, true],
    ['Đã hoàn (thanh toán trùng)', report.totals.refunded, true],
    ['Còn phải hoàn (thanh toán trùng)', report.totals.refundOwed, true],
    ['Suất chiếu', report.occupancy.showtimes, false],
    ['Ghế đã bán', report.occupancy.soldSeats, false],
    ['Ghế bán được', report.occupancy.totalSeats, false],
  ];
  for (const [label, value, money] of lines) {
    const row = summary.addRow([label, value]);
    if (money) row.getCell(2).numFmt = MONEY_FORMAT;
  }
  const rate = summary.addRow(['Tỷ lệ lấp đầy', report.occupancy.rate ?? '']);
  rate.getCell(2).numFmt = '0.00%';
  for (const [label, value] of extra?.lines ?? []) summary.addRow([label, value]);

  const table = (
    name: string,
    first: { header: string; width: number },
    rows: (SalesFigures & { label: string })[],
  ) => {
    const sheet = book.addWorksheet(name);
    sheet.columns = [
      { header: first.header, key: 'label', width: first.width },
      ...FIGURE_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: 18 })),
    ];
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) sheet.addRow(row);
    for (const key of ['ticketRevenue', 'comboRevenue', 'voucherDiscount', 'revenue']) {
      sheet.getColumn(key).numFmt = MONEY_FORMAT;
    }
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
  };
  table(
    'Theo phim',
    { header: 'Phim', width: 40 },
    report.byMovie.map((movie) => ({ ...movie, label: movie.movieTitle })),
  );
  table(
    'Theo ngày',
    { header: 'Ngày', width: 14 },
    report.byDay.map((day) => ({ ...day, label: day.date })),
  );

  return Buffer.from(await book.xlsx.writeBuffer());
}

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

/**
 * The report as an A4 PDF: the summary and the per-movie table (the per-day table is in the xlsx;
 * 92 rows do not make a useful printout). Drawn with the ticket's Unicode font, so Vietnamese
 * titles print as written.
 */
export function salesReportPdf(report: SalesReport, extra?: ReportExtra): Promise<Buffer> {
  const fonts = ticketFonts();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    info: { Title: `Ticketify — doanh thu ${report.from} – ${report.to}`, Author: 'Ticketify' },
  });
  doc.registerFont(TicketFont.REGULAR, fonts[TicketFont.REGULAR]);
  doc.registerFont(TicketFont.SEMIBOLD, fonts[TicketFont.SEMIBOLD]);
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc
    .font(TicketFont.SEMIBOLD)
    .fontSize(16)
    .text(extra?.title ?? 'Báo cáo doanh thu Ticketify');
  doc.font(TicketFont.REGULAR).fontSize(9).fillColor('#555').text(filterLine(report));
  doc.moveDown().fillColor('#000').fontSize(10);
  const summary: [string, string][] = [
    ['Doanh thu thuần', vnd(report.totals.revenue)],
    ['Doanh thu vé', vnd(report.totals.ticketRevenue)],
    ['Doanh thu combo', vnd(report.totals.comboRevenue)],
    ['Giảm giá voucher', `−${vnd(report.totals.voucherDiscount)}`],
    ['Số đơn / số vé', `${report.totals.bookings} / ${report.totals.tickets}`],
    [
      'Tỷ lệ lấp đầy',
      report.occupancy.rate === null
        ? '—'
        : `${(report.occupancy.rate * 100).toFixed(1)}% (${report.occupancy.soldSeats}/${report.occupancy.totalSeats} ghế, ${report.occupancy.showtimes} suất)`,
    ],
    [
      'Đã hoàn / còn phải hoàn',
      `${vnd(report.totals.refunded)} / ${vnd(report.totals.refundOwed)}`,
    ],
    ...(extra?.lines ?? []).map(([label, value]): [string, string] => [label, String(value)]),
  ];
  for (const [label, value] of summary) {
    const y = doc.y;
    doc.font(TicketFont.REGULAR).text(label, 40, y, { width: 200 });
    doc.font(TicketFont.SEMIBOLD).text(value, 240, y, { width: 315 });
  }

  doc.moveDown(1.5).font(TicketFont.SEMIBOLD).fontSize(12).text('Theo phim', 40);
  doc.moveDown(0.5).fontSize(9);
  const columns = [
    { title: 'Phim', x: 40, width: 190, align: 'left' as const },
    { title: 'Vé', x: 230, width: 40, align: 'right' as const },
    { title: 'Doanh thu vé', x: 275, width: 90, align: 'right' as const },
    { title: 'Combo', x: 370, width: 80, align: 'right' as const },
    { title: 'Doanh thu thuần', x: 455, width: 100, align: 'right' as const },
  ];
  const row = (cells: string[], bold: boolean) => {
    if (doc.y > 780) doc.addPage();
    const y = doc.y;
    doc.font(bold ? TicketFont.SEMIBOLD : TicketFont.REGULAR);
    columns.forEach((column, i) =>
      doc.text(cells[i] ?? '', column.x, y, { width: column.width, align: column.align }),
    );
    doc.moveDown(0.3);
  };
  row(
    columns.map((column) => column.title),
    true,
  );
  if (report.byMovie.length === 0) row(['Không có doanh thu trong kỳ'], false);
  for (const movie of report.byMovie) {
    row(
      [
        movie.movieTitle,
        String(movie.tickets),
        vnd(movie.ticketRevenue),
        vnd(movie.comboRevenue),
        vnd(movie.revenue),
      ],
      false,
    );
  }
  doc.end();
  return done;
}
