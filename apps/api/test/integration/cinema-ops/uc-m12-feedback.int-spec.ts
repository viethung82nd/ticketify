import {
  type CinemaFeedbackView,
  FeedbackErrorCode,
  type PublicFeedback,
  Role,
} from '@ticketify/shared';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;
const AFTER_START = '2026-12-03T13:30:00.000Z';

/** UC-M12: customers' feedback about a cinema, handled by its manager and the platform admin. */
describe('UC-M12 cinema feedback (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 4 });
    const movie = await h.movie({ duration: 100 });
    const show = await h.showtime(a.manager.id, a.cinema.id, {
      movieId: movie.id,
      roomId: a.room.id,
      startsAt: at('2026-12-03', '19:00'),
    });
    const alice = await h.newUser(Role.USER);
    const bob = await h.newUser(Role.USER);
    const aliceBooking = (await h.webPaidBooking(alice.id, show.id, [show.seats[0]!.seatId]))
      .booking;
    const bobBooking = (await h.webPaidBooking(bob.id, show.id, [show.seats[1]!.seatId])).booking;
    const base = `/manager/cinemas/${a.cinema.id}/feedback`;
    return { ...a, show, alice, bob, aliceBooking, bobBooking, base };
  }
  const write = (userId: string, body: object) => h.as(userId, 'post', '/cinema-feedback', body);
  const publicList = async (cinemaId: string) =>
    bodyOf<PublicFeedback[]>(
      await h.as((await h.newUser(Role.USER)).id, 'get', `/cinemas/${cinemaId}/feedback`),
    );

  it('customers write about a visit of their own, once, and edit only their own', async () => {
    const a = await setup();
    const body = {
      bookingId: a.aliceBooking.id,
      rating: 2,
      category: 'FACILITY',
      content: 'Ghế G5 bị hỏng, điều hòa quá lạnh',
    };
    const early = await write(a.alice.id, body);
    expect(early.status).toBe(422);
    expect(errorOf(early).code).toBe(FeedbackErrorCode.FEEDBACK_NOT_ALLOWED);

    h.clock.set(AFTER_START);
    const created = await write(a.alice.id, body);
    expect(created.status).toBe(201);
    const feedback = bodyOf<CinemaFeedbackView>(created);
    expect(feedback).toMatchObject({
      cinemaId: a.cinema.id,
      rating: 2,
      status: 'OPEN',
      visibility: 'VISIBLE',
    });
    expect((await write(a.alice.id, body)).status).toBe(409);
    // Bob cannot write about Alice's booking, nor edit her feedback.
    expect((await write(a.bob.id, body)).status).toBe(422);
    const hijack = await h.as(a.bob.id, 'patch', `/me/cinema-feedback/${feedback.id}`, {
      rating: 5,
    });
    expect(hijack.status).toBe(404);
    const edited = await h.as(a.alice.id, 'patch', `/me/cinema-feedback/${feedback.id}`, {
      rating: 1,
    });
    expect(bodyOf<CinemaFeedbackView>(edited).rating).toBe(1);
    expect(
      (await prisma().cinemaFeedback.findUniqueOrThrow({ where: { id: feedback.id } })).rating,
    ).toBe(1);
  });

  it('the manager sees low ratings first, responds, flags an incident and resolves; all audited', async () => {
    const a = await setup();
    h.clock.set(AFTER_START);
    const low = bodyOf<CinemaFeedbackView>(
      await write(a.alice.id, {
        bookingId: a.aliceBooking.id,
        rating: 1,
        category: 'CLEANLINESS',
        content: 'Sàn phòng chiếu dính nước ngọt',
      }),
    );
    await write(a.bob.id, {
      bookingId: a.bobBooking.id,
      rating: 5,
      category: 'SERVICE',
      content: 'Nhân viên rất nhiệt tình',
    });

    const list = bodyOf<CinemaFeedbackView[]>(await h.as(a.manager.id, 'get', a.base));
    expect(list.map((row) => row.rating)).toEqual([1, 5]);
    const fives = bodyOf<CinemaFeedbackView[]>(
      await h.as(a.manager.id, 'get', `${a.base}?rating=5`),
    );
    expect(fives).toHaveLength(1);

    const responded = await h.as(a.manager.id, 'post', `${a.base}/${low.id}/respond`, {
      note: 'Rạp xin lỗi, đã tăng cường dọn vệ sinh giữa các suất.',
    });
    expect(bodyOf<CinemaFeedbackView>(responded).status).toBe('RESPONDED');
    expect(bodyOf<CinemaFeedbackView>(responded).respondedByName).not.toBeNull();
    const shown = (await publicList(a.cinema.id)).find((row) => row.id === low.id)!;
    expect(shown.response).toContain('Rạp xin lỗi');

    await h.as(a.manager.id, 'post', `${a.base}/${low.id}/incident`, {
      note: 'Phòng 1: thảm cần thay',
    });
    const incidents = bodyOf<CinemaFeedbackView[]>(
      await h.as(a.manager.id, 'get', `${a.base}?incident=true`),
    );
    expect(incidents.map((row) => row.id)).toEqual([low.id]);
    const resolved = await h.as(a.manager.id, 'post', `${a.base}/${low.id}/resolve`, {
      note: 'Đã thay thảm',
    });
    expect(bodyOf<CinemaFeedbackView>(resolved).status).toBe('RESOLVED');
    expect(
      (await h.as(a.manager.id, 'post', `${a.base}/${low.id}/respond`, { note: 'Thêm' })).status,
    ).toBe(409);

    const audits = await prisma().auditLog.findMany({
      where: { entityId: low.id, cinemaId: a.cinema.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((row) => row.action)).toEqual(
      expect.arrayContaining(['feedback.responded', 'feedback.incident', 'feedback.resolved']),
    );
    expect(audits.every((row) => row.actorId === a.manager.id)).toBe(true);
  });

  it('report and temporary hide go to the platform admin, who confirms or restores', async () => {
    const a = await setup();
    h.clock.set(AFTER_START);
    const spam = bodyOf<CinemaFeedbackView>(
      await write(a.alice.id, {
        bookingId: a.aliceBooking.id,
        rating: 1,
        category: 'OTHER',
        content: 'Quảng cáo: mua vé rẻ tại trang khác!!!',
      }),
    );
    await h.as(a.manager.id, 'post', `${a.base}/${spam.id}/report`, { note: 'Spam quảng cáo' });
    const hidden = await h.as(a.manager.id, 'post', `${a.base}/${spam.id}/hide`, {
      note: 'Nội dung quảng cáo',
    });
    expect(bodyOf<CinemaFeedbackView>(hidden).visibility).toBe('HIDE_REQUESTED');
    expect((await publicList(a.cinema.id)).some((row) => row.id === spam.id)).toBe(false);
    // The author can no longer edit it.
    const edit = await h.as(a.alice.id, 'patch', `/me/cinema-feedback/${spam.id}`, { rating: 3 });
    expect(edit.status).toBe(409);

    // A manager is not the platform admin.
    expect((await h.as(a.manager.id, 'get', '/admin/cinema-feedback/moderation')).status).toBe(403);
    const queue = bodyOf<CinemaFeedbackView[]>(
      await h.as(h.ctx.admin, 'get', '/admin/cinema-feedback/moderation'),
    );
    expect(queue.find((row) => row.id === spam.id)).toMatchObject({
      reportReason: 'Spam quảng cáo',
    });

    const restored = await h.as(h.ctx.admin, 'post', `/admin/cinema-feedback/${spam.id}/moderate`, {
      action: 'RESTORE',
      note: 'Không vi phạm',
    });
    expect(bodyOf<CinemaFeedbackView>(restored).visibility).toBe('VISIBLE');
    expect((await publicList(a.cinema.id)).some((row) => row.id === spam.id)).toBe(true);
    const confirmed = await h.as(
      h.ctx.admin,
      'post',
      `/admin/cinema-feedback/${spam.id}/moderate`,
      {
        action: 'HIDE',
        note: 'Xác nhận spam',
      },
    );
    expect(bodyOf<CinemaFeedbackView>(confirmed).visibility).toBe('HIDDEN');
    const moderated = await prisma().auditLog.count({
      where: { entityId: spam.id, action: 'feedback.moderated', actorId: h.ctx.admin },
    });
    expect(moderated).toBe(2);
  });

  it('another cinema’s manager sees and touches none of it', async () => {
    const a = await setup();
    h.clock.set(AFTER_START);
    const own = bodyOf<CinemaFeedbackView>(
      await write(a.alice.id, {
        bookingId: a.aliceBooking.id,
        rating: 3,
        category: 'SERVICE',
        content: 'Xếp hàng mua bắp hơi lâu',
      }),
    );
    const b = await h.cinemaWithManager();
    expect((await h.as(b.manager.id, 'get', a.base)).status).toBe(404);
    const viaOwn = await h.as(
      b.manager.id,
      'post',
      `/manager/cinemas/${b.cinema.id}/feedback/${own.id}/hide`,
      {
        note: 'Ẩn chéo',
      },
    );
    expect(viaOwn.status).toBe(404);
    expect(
      (await prisma().cinemaFeedback.findUniqueOrThrow({ where: { id: own.id } })).visibility,
    ).toBe('VISIBLE');
  });
});
