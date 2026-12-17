-- 30: room for long recorded calls (joe, 15 Dec 2026: calls can run an hour or more).
-- Meeting notes = summary + next steps, then the full transcript folded underneath.
-- 250,000 characters is about a 2-hour call. Nothing else changes.
alter table public.activities drop constraint if exists activities_meeting_notes_len;
alter table public.activities add constraint activities_meeting_notes_len
  check (meeting_notes is null or length(meeting_notes) <= 250000);
