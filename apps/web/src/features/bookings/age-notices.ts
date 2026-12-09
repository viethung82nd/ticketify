import { AgeRating } from '@ticketify/shared';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';

/** Ratings that need an ID check at the door. */
const ID_CHECK: ReadonlySet<AgeRating> = new Set([AgeRating.T13, AgeRating.T16, AgeRating.T18]);
/** Ratings a child may be taken to, so the late-night rule for children matters. */
const FOR_CHILDREN: ReadonlySet<AgeRating> = new Set([AgeRating.P, AgeRating.K, AgeRating.T13]);

const CURFEW = '22:00';
/** A showtime starting before this hour is a night one, even if it ends before the curfew. */
const NIGHT_END = '05:00';

const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Whether the showtime ends after 22:00 on the cinema's clock (or runs past midnight). */
export function endsAfterCurfew(startsAt: string, endsAt: string): boolean {
  if (cinemaDate(endsAt) !== cinemaDate(startsAt)) return true;
  return (
    minutes(cinemaTime(endsAt)) > minutes(CURFEW) ||
    minutes(cinemaTime(startsAt)) < minutes(NIGHT_END)
  );
}

/** The reminders shown before holding seats (ROADMAP C.6); empty for most showtimes. */
export function ageNotices(
  ageRating: AgeRating,
  showtime: { startsAt: string; endsAt: string },
): string[] {
  const notices: string[] = [];
  if (ID_CHECK.has(ageRating)) {
    notices.push(
      `Phim ${ageRating}: vui lòng mang theo giấy tờ tùy thân hoặc thẻ học sinh, sinh viên để đối chiếu độ tuổi khi vào rạp.`,
    );
  }
  if (FOR_CHILDREN.has(ageRating) && endsAfterCurfew(showtime.startsAt, showtime.endsAt)) {
    notices.push(
      `Suất này kết thúc sau ${CURFEW}. Theo quy định, trẻ em dưới 13 tuổi không được xem suất chiếu kết thúc sau ${CURFEW}.`,
    );
  }
  return notices;
}
