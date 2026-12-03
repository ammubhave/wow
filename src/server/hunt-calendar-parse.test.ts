import {describe, expect, it} from "vite-plus/test";

import {parseHuntCalendar} from "./hunt-calendar-parse";

const feed = (...events: string[]) =>
  [
    "BEGIN:VCALENDAR",
    ...events.map(e => `BEGIN:VEVENT\r\n${e}\r\nEND:VEVENT`),
    "END:VCALENDAR",
  ].join("\r\n");

describe("parseHuntCalendar", () => {
  it("reads an all-day online hunt, its note and its link", () => {
    const [hunt] = parseHuntCalendar(
      feed(
        [
          "DTSTART;VALUE=DATE:20261212",
          "DTEND;VALUE=DATE:20261214",
          "UID:leo@google.com",
          "SUMMARY:Leo's 20th Birthday Bash (requires programming\\, cash prizes)",
          'DESCRIPTION:<a href="https://dmoj.ca/contest/leo20">https://dmoj.ca/contest/le',
          " o20</a><br> <br>Leo's 20th",
          "LOCATION:",
        ].join("\r\n")
      )
    );
    expect(hunt).toEqual({
      sourceId: "leo@google.com",
      name: "Leo's 20th Birthday Bash",
      note: "requires programming, cash prizes",
      url: "https://dmoj.ca/contest/leo20",
      location: null,
      isOnline: true,
      allDay: true,
      startsAt: new Date("2026-12-12T00:00:00Z"),
      endsAt: new Date("2026-12-14T00:00:00Z"),
    });
  });

  it("tells in-person from online, and takes a link given as the place", () => {
    const hunts = parseHuntCalendar(
      feed(
        "DTSTART;VALUE=DATE:20270320\r\nUID:a\r\nSUMMARY:WTJU Puzzle Hunt\r\nLOCATION:Charlottesville\\, VA",
        "DTSTART;VALUE=DATE:20270115\r\nUID:b\r\nSUMMARY:MIT Mystery Hunt 2027\r\nLOCATION:Cambridge\\, MA and online",
        "DTSTART;VALUE=DATE:20261114\r\nUID:c\r\nSUMMARY:Puzzle Boat 13\r\nLOCATION:https://www.pandamagazine.com/island13/"
      )
    );
    expect(hunts.map(h => [h.name, h.location, h.isOnline, h.url])).toEqual([
      ["WTJU Puzzle Hunt", "Charlottesville, VA", false, null],
      ["MIT Mystery Hunt 2027", "Cambridge, MA and online", true, null],
      ["Puzzle Boat 13", null, true, "https://www.pandamagazine.com/island13/"],
    ]);
  });

  it("converts times in a time zone, and skips edited occurrences", () => {
    const hunts = parseHuntCalendar(
      feed(
        "DTSTART;TZID=America/Los_Angeles:20261107T090000\r\nDTEND;TZID=America/Los_Angeles:20261107T170000\r\nUID:r\r\nSUMMARY:Rallye",
        "DTSTART:20261108T120000Z\r\nUID:r\r\nRECURRENCE-ID:20261108\r\nSUMMARY:Rallye (moved)"
      )
    );
    expect(hunts).toHaveLength(1);
    expect(hunts[0]).toMatchObject({
      allDay: false,
      startsAt: new Date("2026-11-07T17:00:00Z"),
      endsAt: new Date("2026-11-08T01:00:00Z"),
    });
  });

  it("gets times just after a clock change right", () => {
    const hunts = parseHuntCalendar(
      feed(
        // Clocks went forward at 2:00 that night, and back at 2:00 on the other.
        "DTSTART;TZID=America/New_York:20260308T033000\r\nDTEND;TZID=America/New_York:20261101T050000\r\nUID:dst\r\nSUMMARY:Long hunt"
      )
    );
    expect(hunts[0]).toMatchObject({
      startsAt: new Date("2026-03-08T07:30:00Z"),
      endsAt: new Date("2026-11-01T10:00:00Z"),
    });
  });

  it("unwraps Google's redirect links", () => {
    const [hunt] = parseHuntCalendar(
      feed(
        [
          "DTSTART;VALUE=DATE:20261226",
          "UID:h",
          "SUMMARY:Holiday Hoopla",
          String.raw`DESCRIPTION:<a href="https://www.google.com/url?q=https://vitamincsquad.com/&amp\;sa=D">x</a>`,
        ].join("\r\n")
      )
    );
    expect(hunt?.url).toBe("https://vitamincsquad.com/");
  });

  it("drops a Google redirect to anything but a web link", () => {
    const hunts = parseHuntCalendar(
      feed(
        [
          "DTSTART;VALUE=DATE:20261226",
          "UID:a",
          "SUMMARY:Location",
          "LOCATION:https://www.google.com/url?q=javascript:alert(document.cookie)",
        ].join("\r\n"),
        [
          "DTSTART;VALUE=DATE:20261226",
          "UID:b",
          "SUMMARY:Description",
          String.raw`DESCRIPTION:<a href="https://google.com/url?q=data:text/html,hi&amp\;sa=D">x</a>`,
        ].join("\r\n"),
        [
          "DTSTART;VALUE=DATE:20261226",
          "UID:c",
          "SUMMARY:Not Google",
          "LOCATION:https://notgoogle.com/url?q=javascript:alert(1)",
        ].join("\r\n")
      )
    );
    expect(hunts.map(hunt => [hunt.sourceId, hunt.url])).toEqual([
      ["a", null],
      ["b", null],
      // Not Google's redirect: the link itself, which is a web link.
      ["c", "https://notgoogle.com/url?q=javascript:alert(1)"],
    ]);
  });
});
