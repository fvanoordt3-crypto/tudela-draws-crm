import { describe, expect, it } from "vitest";
import { meetingPrefsFrom, startingVideo } from "@/lib/meeting-link";

const TEAMS = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d";

describe("rep video-meeting default", () => {
  it("nothing saved = no video", () => {
    expect(meetingPrefsFrom(undefined)).toEqual({ video: "none", link: null });
    expect(startingVideo(meetingPrefsFrom({}), "google")).toEqual({ url: "", auto: false });
  });
  it("saved Teams link is used in every new call/meeting, with or without a calendar", () => {
    const p = meetingPrefsFrom({ meeting_video: "link", meeting_link: TEAMS });
    expect(p.link).toBe(TEAMS);
    expect(startingVideo(p, null)).toEqual({ url: TEAMS, auto: false });
    expect(startingVideo(p, "google")).toEqual({ url: TEAMS, auto: false });
  });
  it("an older save with only a link means use the link", () => {
    expect(meetingPrefsFrom({ meeting_link: TEAMS }).video).toBe("link");
  });
  it("link default without a valid link falls back to none", () => {
    expect(meetingPrefsFrom({ meeting_video: "link", meeting_link: "teams please" })).toEqual({ video: "none", link: null });
  });
  it("auto ticks the box only when a calendar is connected", () => {
    const p = meetingPrefsFrom({ meeting_video: "auto", meeting_link: TEAMS });
    expect(startingVideo(p, "google")).toEqual({ url: "", auto: true });
    expect(startingVideo(p, null)).toEqual({ url: "", auto: false });
    expect(p.link).toBe(TEAMS);
  });
});
