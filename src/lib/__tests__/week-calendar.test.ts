import { describe, expect, it } from "vitest";
import { buildWeekCalendar, type WcActivity, type WcEvent, type WcPlan } from "../week-calendar";

const dates = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
const ev = (o: Partial<WcEvent>): WcEvent => ({ key: "e", marker: "cal:u1@2026-12-10T15:00:00Z", day: "2026-12-10", start: "2026-12-10T15:00:00Z", allDay: false, over: true, logged: false, contactIds: ["c1"], companyIds: ["k1"], ...o });
const act = (o: Partial<WcActivity>): WcActivity => ({ id: "a", subject: null, occurred_at: "2026-12-10T16:00:00Z", day: "2026-12-10", contact_id: "c1", company_id: "k1", ...o });
const plan = (o: Partial<WcPlan>): WcPlan => ({ key: "t1", done: false, date: "2026-12-10", due_at: "2026-12-10T15:00:00Z", contact_id: "c1", company_id: null, ...o });

describe("buildWeekCalendar", () => {
  it("shows a meeting logged from the calendar once, as the meeting", () => {
    const r = buildWeekCalendar(dates, [ev({})], [act({ id: "a1", subject: "cal:u1@2026-12-10T15:00:00Z" }), act({ id: "a2", subject: "cal:u1@2026-12-10T15:00:00Z", contact_id: "c2" })], []);
    const d = r.days[3];
    expect(d.events).toHaveLength(1);
    expect(d.events[0].done).toBe(true);
    expect(d.events[0].acts).toHaveLength(2);
    expect(d.acts).toHaveLength(0);
    expect(d.doneCount).toBe(1);
    expect(r.done).toBe(1);
  });

  it("joins a call logged by hand the same day with the meeting's person", () => {
    const r = buildWeekCalendar(dates, [ev({})], [act({ id: "a1" })], []);
    expect(r.days[3].events[0].done).toBe(true);
    expect(r.days[3].acts).toHaveLength(0);
  });

  it("joins an account-level visit to a meeting at that account", () => {
    const r = buildWeekCalendar(dates, [ev({})], [act({ id: "a1", contact_id: null })], []);
    expect(r.days[3].events[0].acts).toHaveLength(1);
  });

  it("keeps work with no meeting on its own day", () => {
    const r = buildWeekCalendar(dates, [ev({})], [act({ id: "a1", contact_id: "c9", company_id: "k9", day: "2026-12-08" })], []);
    expect(r.days[1].acts).toHaveLength(1);
    expect(r.days[3].events[0].done).toBe(false);
    expect(r.done).toBe(1);
  });

  it("does not join activities to a meeting that has not happened yet", () => {
    const r = buildWeekCalendar(dates, [ev({ over: false })], [act({ id: "a1" })], []);
    expect(r.days[3].acts).toHaveLength(1);
    expect(r.days[3].events[0].done).toBe(false);
  });

  it("a booked meeting stands for its task: shown once, counted as still to do", () => {
    const r = buildWeekCalendar(dates, [ev({ over: false })], [], [plan({})]);
    const d = r.days[3];
    expect(d.open).toHaveLength(0);
    expect(d.events[0].plans).toHaveLength(1);
    expect(d.openCount).toBe(1);
  });

  it("a task at another time stays a to-do", () => {
    const r = buildWeekCalendar(dates, [ev({ over: false })], [], [plan({ due_at: "2026-12-10T18:00:00Z" })]);
    expect(r.days[3].open).toHaveLength(1);
  });

  it("a ticked task with a call that day counts once", () => {
    const r = buildWeekCalendar(dates, [], [act({ id: "a1", contact_id: "c5" })], [plan({ done: true, contact_id: "c5", due_at: null })]);
    expect(r.days[3].doneTasks).toHaveLength(0);
    expect(r.days[3].doneCount).toBe(1);
  });

  it("ignores events outside the week", () => {
    const r = buildWeekCalendar(dates, [ev({ day: "2026-12-14" })], [], []);
    expect(r.days.every((d) => d.events.length === 0)).toBe(true);
  });
});
