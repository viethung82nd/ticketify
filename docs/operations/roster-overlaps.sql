-- Roster overlaps (UC-M10): pairs of ACTIVE assignments of one employee whose hours overlap.
-- Read-only. The roster save refuses new overlaps, but rows written before migration
-- 20261217100000_shift_templates were per slot, and ticking both Chiều (14:00–20:00) and Tối
-- (18:00–01:00) on one day gives two assignments sharing 18:00–20:00. Nothing here fixes them:
-- a manager cancels one of each pair (roster page) or an admin decides case by case.

-- 1. After the migration: real hours.
SELECT u.email, c.code AS cinema, a.date::text AS day,
       ta.name AS first_shift, tb.name AS second_shift,
       greatest(a.start_at, b.start_at) AS overlap_from, least(a.end_at, b.end_at) AS overlap_to,
       a.id AS first_id, b.id AS second_id,
       EXISTS (SELECT 1 FROM pos_shifts p WHERE p.shift_assignment_id IN (a.id, b.id)) AS has_till
FROM staff_shifts a
JOIN staff_shifts b ON b.user_id = a.user_id AND b.id > a.id
JOIN users u ON u.id = a.user_id
JOIN cinemas c ON c.id = a.cinema_id
JOIN shift_templates ta ON ta.id = a.shift_id
JOIN shift_templates tb ON tb.id = b.shift_id
WHERE a.status = 'ACTIVE' AND b.status = 'ACTIVE'
  AND a.start_at < b.end_at AND b.start_at < a.end_at
ORDER BY a.date, u.email;

-- 2. Before the migration (staff_shifts still has `slot`): the hours the migration will give each
-- row (MORNING Sáng 08–14, AFTERNOON Chiều 14–20, EVENING Tối 18–01 next day), same check.
-- WITH planned AS (
--   SELECT s.id, s.user_id, s.cinema_id, s.date, s.slot,
--     (s.date + h.start_time) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS start_at,
--     (s.date + h.end_time + CASE WHEN h.end_time > h.start_time THEN interval '0' ELSE interval '1 day' END)
--       AT TIME ZONE 'Asia/Ho_Chi_Minh' AS end_at
--   FROM staff_shifts s
--   JOIN (VALUES ('MORNING', time '08:00', time '14:00'), ('AFTERNOON', time '14:00', time '20:00'),
--                ('EVENING', time '18:00', time '01:00')) AS h(slot, start_time, end_time)
--     ON h.slot = s.slot::text
-- )
-- SELECT u.email, a.date::text AS day, a.slot AS first_slot, b.slot AS second_slot
-- FROM planned a JOIN planned b ON b.user_id = a.user_id AND b.id > a.id
-- JOIN users u ON u.id = a.user_id
-- WHERE a.start_at < b.end_at AND b.start_at < a.end_at
-- ORDER BY a.date, u.email;
