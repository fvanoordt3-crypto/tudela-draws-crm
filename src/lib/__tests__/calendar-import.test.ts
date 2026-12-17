import { describe, expect, it } from "vitest";
import { eventDay, guessType, matchContact, normalizeIcsUrl, parseCalendar } from "@/lib/calendar-import";

const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN",
  "BEGIN:VTIMEZONE", "TZID:America/New_York",
  "BEGIN:STANDARD", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "END:STANDARD",
  "BEGIN:DAYLIGHT", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "END:DAYLIGHT",
  "END:VTIMEZONE",
  "BEGIN:VEVENT", "UID:one@x", "DTSTART;TZID=America/New_York:20261204T140000", "DTEND;TZID=America/New_York:20261204T143000", "SUMMARY:Call Tom Okafor", "ATTENDEE;CN=Tom:mailto:Tom@Example.com", "END:VEVENT",
  "BEGIN:VEVENT", "UID:weekly@x", "DTSTART;TZID=America/New_York:20261130T100000", "DTEND;TZID=America/New_York:20261130T110000", "RRULE:FREQ=WEEKLY;BYDAY=MO", "SUMMARY:Team pipeline review", "END:VEVENT",
  "BEGIN:VEVENT", "UID:weekly@x", "RECURRENCE-ID;TZID=America/New_York:20261207T100000", "DTSTART;TZID=America/New_York:20261207T150000", "DTEND;TZID=America/New_York:20261207T160000", "SUMMARY:Team pipeline review (moved)", "END:VEVENT",
  "BEGIN:VEVENT", "UID:allday@x", "DTSTART;VALUE=DATE:20261205", "DTEND;VALUE=DATE:20261206", "SUMMARY:Winter Fancy Food Show", "END:VEVENT",
  "BEGIN:VEVENT", "UID:gone@x", "DTSTART:20261204T150000Z", "DTEND:20261204T160000Z", "STATUS:CANCELLED", "SUMMARY:Cancelled", "END:VEVENT",
  "BEGIN:VEVENT", "UID:old@x", "DTSTART:20200101T150000Z", "DTEND:20200101T160000Z", "SUMMARY:Ancient", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("calendar import", () => {
  const evs = parseCalendar(ICS, Date.parse("2026-11-30T00:00:00Z"), Date.parse("2026-12-12T00:00:00Z"));
  it("reads events in the window in the right time zone, with recurrence, moves and cancellations", () => {
    const titles = evs.map((e) => e.title);
    expect(titles).toContain("Call Tom Okafor");
    expect(titles).not.toContain("Cancelled");
    expect(titles).not.toContain("Ancient");
    const call = evs.find((e) => e.uid === "one@x")!;
    expect(call.start).toBe("2026-12-04T19:00:00.000Z"); // 2 PM Eastern in winter
    expect(call.attendees).toEqual(["tom@example.com"]);
    const weekly = evs.filter((e) => e.uid === "weekly@x");
    expect(weekly.map((e) => e.title)).toEqual(["Team pipeline review", "Team pipeline review (moved)"]);
    expect(weekly[1].start).toBe("2026-12-07T20:00:00.000Z");
    const show = evs.find((e) => e.uid === "allday@x")!;
    expect(show.allDay).toBe(true);
    expect(eventDay(show)).toBe("2026-12-05");
  });
  it("matches an event to a contact by attendee email or by full name", () => {
    const contacts = [
      { id: "1", full_name: "Tom Okafor", email: "tom@example.com", company_name: "Bella", company_id: null },
      { id: "2", full_name: "Sara Lindqvist", email: null, company_name: null, company_id: null },
    ];
    expect(matchContact(evs.find((e) => e.uid === "one@x")!, contacts)?.id).toBe("1");
    expect(matchContact({ uid: "z", title: "Lunch with Sara Lindqvist", start: "", end: "", allDay: false, location: "", attendees: [], description: "" }, contacts)?.id).toBe("2");
    expect(matchContact({ uid: "z", title: "Dentist", start: "", end: "", allDay: false, location: "", attendees: [], description: "" }, contacts)).toBeNull();
  });
  it("only accepts calendar-provider addresses over https", () => {
    expect(normalizeIcsUrl("webcal://calendar.google.com/calendar/ical/a%40gmail.com/private-x/basic.ics")).toMatch(/^https:\/\/calendar\.google\.com\//);
    for (const bad of ["http://calendar.google.com/x.ics", "https://evil.example.com/x.ics", "https://localhost/x", "https://169.254.169.254/latest", "https://calendar.google.com.evil.com/x.ics", "https://user:pw@calendar.google.com/x"]) expect(normalizeIcsUrl(bad)).toBeNull();
  });
  it("guesses what kind of activity it was", () => {
    expect(guessType("Call Tom")).toBe("call");
    expect(guessType("Store visit - Eataly")).toBe("visit");
    expect(guessType("Lunch")).toBe("meeting");
  });
});
