import { describe, expect, it } from "vitest";
import { dedupeKey, findLikelyDuplicate, isLikelyDuplicate, titleSimilarity } from "@/lib/extract/duplicates";
import { inNoisyCategory, looksUseful } from "@/lib/extract/relevance";
import { GMAIL_SCAN_QUERY, isCampusSender, labelsAllowReading, shouldRead, type GmailFilter } from "@/lib/extract/filters";
import { cleanSubject, extractHeuristic, suggestArea } from "@/lib/extract/heuristic";
import { gmailThreadUrl, htmlToText, parseGmailMessage, type ParsedEmail } from "@/lib/gmail/message";
import { localParts } from "@/lib/time";

// Friday 20 Nov 2026, 10:00 IST.
const now = new Date("2026-11-20T04:30:00Z");
const AREAS = ["academics", "clubs", "internships", "hackathons", "events", "entrepreneurship", "freelance", "admin"];
const email = (subject: string, text: string, extra: Partial<ParsedEmail> = {}): ParsedEmail => ({
  id: "m1",
  threadId: "t1",
  subject,
  from: "Someone <someone@pilani.bits-pilani.ac.in>",
  fromEmail: "someone@pilani.bits-pilani.ac.in",
  date: now,
  text,
  ...extra,
});
const at = (d: Date | null) => {
  if (!d) return null;
  const p = localParts(d);
  return `${p.date} ${p.time}`;
};
const run = (e: ParsedEmail) => extractHeuristic(e, { now, areaSlugs: AREAS });

describe("heuristic extractor", () => {
  it("finds a quiz with its time, as an academics event", () => {
    const [c, ...rest] = run(
      email("DBMS Quiz 2", "Dear students,\nQuiz 2 will be held on 27 Nov 2026 at 5:30 PM in F102.\nSyllabus: chapters 6-8."),
    );
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ type: "event", title: "DBMS Quiz 2", allDay: false, areaSlug: "academics" });
    expect(at(c!.startAt)).toBe("2026-11-27 17:30");
    expect(c!.snippet).toBe("Quiz 2 will be held on 27 Nov 2026 at 5:30 PM in F102.");
    expect(c!.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it("splits a registration deadline from the event itself", () => {
    const found = run(
      email(
        "Re: [CodeClub] HackBITS 2026 - registrations open!",
        "Register by 30th November, 11:59 PM on Devfolio.\nThe hackathon runs 5-6 December at the auditorium.",
      ),
    );
    const deadline = found.find((c) => c.type === "task")!;
    const event = found.find((c) => c.type === "event")!;
    expect(deadline.title).toBe("HackBITS 2026 - registrations open! — Registration");
    expect(at(deadline.dueAt)).toBe("2026-11-30 23:59");
    expect(event.title).toBe("HackBITS 2026 - registrations open! — Competition");
    expect(event).toMatchObject({ allDay: true, areaSlug: "hackathons" });
    expect(at(event.startAt)).toBe("2026-12-05 00:00");
    expect(at(event.endAt)).toBe("2026-12-06 00:00");
  });

  it("reads an interview invitation", () => {
    const [c] = run(email("Interview schedule - Summer internship", "Your interview is scheduled for Monday, 23 November at 10:00 AM (IST)."));
    expect(c).toMatchObject({ type: "event", areaSlug: "internships" });
    expect(at(c!.startAt)).toBe("2026-11-23 10:00");
  });

  it("treats 'by <date>' as a deadline even without a stronger keyword", () => {
    const [c] = run(email("Mess menu feedback", "Please send your feedback by 25 Nov."));
    expect(c).toMatchObject({ type: "task", allDay: true });
    expect(at(c!.dueAt)).toBe("2026-11-25 00:00");
  });

  it("ignores dates without a keyword, past dates and quoted replies", () => {
    expect(run(email("Newsletter", "Published on 2 Dec 2026. Thanks for reading."))).toEqual([]);
    expect(run(email("Quiz results", "The quiz held on 10 Nov has been graded."))).toEqual([]);
    expect(run(email("Re: assignment", "Thanks!"))).toEqual([]); // the quoted part is stripped by the parser
  });

  it("is less sure about a bare weekday", () => {
    const [weekday] = run(email("Lab", "Lab session this Friday at 2pm in the physics lab."));
    const [dated] = run(email("Lab", "Lab session on 27 Nov at 2pm in the physics lab."));
    expect(weekday!.confidence).toBeLessThan(dated!.confidence);
  });

  // Real campus emails (2026-11-23…27) that lost their time or date before the fix.
  it("keeps the time when the date is in brackets: 'Saturday (28/11/2026), 10 AM'", () => {
    const subject = "Engineering Design and Prototype Project Exhibition – Saturday (28/11/2026), 10 AM, Central Workshop";
    const [c] = run(email(subject, "All are invited to the exhibition.", { date: new Date("2026-11-27T05:50:46Z") }));
    expect(c).toMatchObject({ type: "event", allDay: false });
    expect(at(c!.startAt)).toBe("2026-11-28 10:00");
  });

  it("reads dates and times written in bold (*…*), keeping the original wording as the snippet", () => {
    const sent = new Date("2026-11-21T06:00:00Z");
    const form = run(email("Cancellation Form | Equilibrium", "The tentative deadline to fill the form is *10**:30pm*, November 25, 2026.", { date: sent }));
    expect(form[0]).toMatchObject({ type: "task", allDay: false, snippet: "The tentative deadline to fill the form is *10**:30pm*, November 25, 2026." });
    expect(at(form[0]!.dueAt)).toBe("2026-11-25 22:30");

    const meeting = run(email("BOSM Review Meeting 2026", "The Review Meeting will be held on *Monday**, 23rd November at 6 PM in the auditorium.", { date: sent }));
    expect(meeting).toHaveLength(1);
    expect(at(meeting[0]!.startAt)).toBe("2026-11-23 18:00");
  });

  it("joins a date with the time written right after it", () => {
    const [c] = run(email("Design workshop", "The workshop is on 28 Nov – 10:30 am in LTC 5101."));
    expect(at(c!.startAt)).toBe("2026-11-28 10:30");
  });

  it("keeps up to eight finds per email, in date order, named by the words before each date", () => {
    const text = Array.from({ length: 10 }, (_, i) => `Quiz ${i + 1} on ${21 + i} Nov.`).join("\n");
    const found = run(email("Quizzes", text));
    expect(found).toHaveLength(8);
    expect(found.slice(0, 2).map((c) => c.title)).toEqual(["Quizzes — Quiz 1", "Quizzes — Quiz 2"]);
  });

  // A real call for papers (2026-12-08): "Feb 5–7" lost its range and "Dec 20" was read as 2020.
  it("finds every important date in a call for papers, each named", () => {
    const sent = new Date("2026-12-08T08:58:25Z");
    const subject = "Call for Papers: ISDD 2027, International Seminar on Digital Dreamscapes (Feb 5–7, 2027) | Submission deadline: Dec 20";
    const text = [
      "Dear all,",
      "Important dates:",
      "Abstract submission: Dec 20, 2026",
      "Notification of acceptance: 5 January 2027",
      "Full paper submission – Jan 15",
      "Camera ready: 25 Jan 2027",
      "Regards, ISDD team, 8 Dec 2026",
    ].join("\n");
    const found = extractHeuristic(email(subject, text, { date: sent }), { now: sent, areaSlugs: AREAS });
    expect(found.map((c) => [c.type, at(c.dueAt ?? c.startAt)!.slice(0, 10), c.title.split(" — ")[1]])).toEqual([
      ["task", "2026-12-20", "Submission deadline"],
      ["event", "2027-01-05", "Notification of acceptance"],
      ["task", "2027-01-15", "Full paper submission"],
      ["task", "2027-01-25", "Camera ready"],
      ["event", "2027-02-05", "Event"],
    ]);
    expect(at(found[4]!.endAt)).toBe("2027-02-07 00:00");
  });

  // The same email's "Important dates" table (2026-12-09): rows have no keyword and no colon.
  it("reads a table of dates, whether a row is one line or one line per cell", () => {
    const sent = new Date("2026-12-08T08:58:25Z");
    const rows = [
      ["Manuscript submission deadline", "December 20, 2026"],
      ["Author notification", "December 30, 2026"],
      ["Author registration", "January 22, 2027"],
      ["Final manuscript", "January 30, 2027"],
      ["Seminar", "February 5–7, 2027"],
    ];
    const layouts = [
      `Dear all,\nImportant dates\nMilestone Date\n${rows.map((r) => r.join(" ")).join("\n")}\nRegards`,
      `Dear all,\nImportant dates\nMilestone\nDate\n${rows.flat().join("\n")}\nRegards`,
    ];
    for (const text of layouts) {
      const found = extractHeuristic(email("ISDD 2027: Important dates", text, { date: sent }), { now: sent, areaSlugs: AREAS });
      expect(found.map((c) => [c.type, at(c.dueAt ?? c.startAt)!.slice(0, 10), c.title.split(" — ")[1]])).toEqual([
        ["task", "2026-12-20", "Manuscript submission deadline"],
        ["task", "2026-12-30", "Author notification"],
        ["task", "2027-01-22", "Author registration"],
        ["task", "2027-01-30", "Final manuscript"],
        ["event", "2027-02-05", "Seminar"],
      ]);
    }
    // Ordinary sentences without a keyword still don't count.
    expect(run(email("Newsletter", "Thanks for reading\nPublished on 2 Dec 2026"))).toEqual([]);
  });

  it("reads 'Dec 20' as a day, not the year 2020, and 'Feb 5–7' as a range", () => {
    const [c] = run(email("Fee payment", "Pay the fee by Dec 2."));
    expect(at(c!.dueAt)).toBe("2026-12-02 00:00");
    const [w] = run(email("Workshop", "The workshop runs Nov 27–28."));
    expect([at(w!.startAt), at(w!.endAt)]).toEqual(["2026-11-27 00:00", "2026-11-28 00:00"]);
  });
});

describe("helpers", () => {
  it("cleans subjects and suggests areas", () => {
    expect(cleanSubject("Re: Fwd: [EECS-Dept] Tutorial test   moved")).toBe("Tutorial test moved");
    expect(suggestArea("Startup pitch night with investors", AREAS)).toBe("entrepreneurship");
    expect(suggestArea("Hello there", AREAS)).toBeNull();
    expect(suggestArea("hostel mess fee", ["academics"])).toBeNull();
  });
});

describe("Gmail message parsing", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  it("prefers plain text, falls back to HTML, strips quoted replies", () => {
    const parsed = parseGmailMessage({
      id: "abc",
      threadId: "thr",
      internalDate: String(now.getTime()),
      payload: {
        mimeType: "multipart/alternative",
        headers: [
          { name: "Subject", value: "Quiz 2" },
          { name: "From", value: "Prof X <ProfX@Pilani.bits-pilani.ac.in>" },
        ],
        parts: [{ mimeType: "text/plain", body: { data: b64("Quiz on 27 Nov.\n\nOn Mon, 16 Nov 2026 Prof wrote:\n> old stuff due 18 Nov") } }],
      },
    });
    expect(parsed).toMatchObject({ subject: "Quiz 2", fromEmail: "profx@pilani.bits-pilani.ac.in", text: "Quiz on 27 Nov.\n" });
    expect(parsed.date.toISOString()).toBe(now.toISOString());

    const html = parseGmailMessage({
      id: "h",
      threadId: "t",
      payload: {
        mimeType: "multipart/mixed",
        headers: [{ name: "Subject", value: "S" }, { name: "From", value: "a@b.c" }],
        parts: [
          { mimeType: "text/html", body: { data: b64("<p>Register&nbsp;by <b>30 Nov</b></p><style>x{}</style>") } },
          { mimeType: "application/pdf", filename: "x.pdf", body: { size: 10 } },
        ],
      },
    });
    expect(html.text).toBe("Register by 30 Nov");
    expect(html.fromEmail).toBe("a@b.c");
  });

  it("converts HTML lists and entities, and links to the thread", () => {
    expect(htmlToText("<ul><li>One</li><li>Two &amp; three</li></ul>")).toBe("• One\n• Two & three");
    expect(gmailThreadUrl("t1", "me@gmail.com")).toBe("https://mail.google.com/mail/?authuser=me%40gmail.com#all/t1");
  });
});

describe("duplicate detection", () => {
  const d = (iso: string) => new Date(`${iso}+05:30`);
  it("matches similar titles within a day", () => {
    expect(titleSimilarity("DBMS Quiz 2", "Quiz 2 — DBMS")).toBe(1);
    expect(isLikelyDuplicate({ title: "DBMS Quiz 2", at: d("2026-11-27T17:30") }, { title: "Quiz 2 DBMS (F102)", at: d("2026-11-27T00:00") })).toBe(true);
    expect(isLikelyDuplicate({ title: "DBMS Quiz 2", at: d("2026-11-27T17:30") }, { title: "DBMS Quiz 2", at: d("2026-11-30T17:30") })).toBe(false);
    expect(isLikelyDuplicate({ title: "DBMS Quiz 2", at: d("2026-11-27T17:30") }, { title: "OS assignment", at: d("2026-11-27T17:30") })).toBe(false);
  });

  it("picks the closest of several", () => {
    const pool = [
      { id: "a", title: "HackBITS registration", at: d("2026-11-30T23:59") },
      { id: "b", title: "HackBITS 2026 registration deadline", at: d("2026-11-30T23:59") },
    ];
    expect(findLikelyDuplicate({ title: "HackBITS 2026 registration", at: d("2026-11-30T23:00") }, pool)?.id).toBe("b");
    expect(findLikelyDuplicate({ title: "Something else", at: d("2026-11-30T23:00") }, pool)).toBeNull();
  });

  it("gives a stable key per message, title and date", () => {
    const k = dedupeKey("m1", "DBMS Quiz 2", d("2026-11-27T17:30"));
    expect(dedupeKey("m1", "quiz 2 dbms", d("2026-11-27T17:30"))).toBe(k);
    expect(dedupeKey("m2", "DBMS Quiz 2", d("2026-11-27T17:30"))).not.toBe(k);
  });
});

describe("filters", () => {
  const e = email("Weekly digest", "Hackathon news", { fromEmail: "news@clubs.bits-pilani.ac.in" });
  const f = (kind: GmailFilter["kind"], matchType: GmailFilter["matchType"], value: string): GmailFilter => ({ kind, matchType, value });
  it("reads everything by default, block wins, allow restricts", () => {
    expect(shouldRead(e, [])).toBe(true);
    expect(shouldRead(e, [f("block", "keyword", "weekly digest")])).toBe(false);
    expect(shouldRead(e, [f("allow", "domain", "bits-pilani.ac.in")])).toBe(true);
    expect(shouldRead(e, [f("allow", "sender", "prof@bits-pilani.ac.in")])).toBe(false);
    expect(shouldRead(e, [f("allow", "domain", "@bits-pilani.ac.in"), f("block", "sender", "news@clubs.bits-pilani.ac.in")])).toBe(false);
  });

  it("reads every Gmail category; never spam, sent or trash", () => {
    expect(isCampusSender("nalanda@pilani.bits-pilani.ac.in")).toBe(true);
    expect(isCampusSender("x@notbits-pilani.ac.in")).toBe(false);
    expect(labelsAllowReading(["CATEGORY_FORUMS"])).toBe(true);
    expect(labelsAllowReading(["INBOX", "CATEGORY_PROMOTIONS"])).toBe(true);
    expect(labelsAllowReading(["SPAM"])).toBe(false);
    expect(labelsAllowReading(["SENT"])).toBe(false);
    expect(GMAIL_SCAN_QUERY).toBe("-in:spam -in:trash -from:me");
  });
});

describe("usefulness of Promotions/Social/Forums mail", () => {
  const PROMO = ["INBOX", "CATEGORY_PROMOTIONS"];
  const mail = (subject: string, text: string, fromEmail = "news@example.com") => ({ subject, text, fromEmail });

  it("keeps mail outside those categories and anything from campus, whatever it says", () => {
    expect(inNoisyCategory(["INBOX", "CATEGORY_UPDATES"])).toBe(false);
    expect(looksUseful(mail("50% off everything", "Shop now!"), ["INBOX", "CATEGORY_UPDATES"])).toBe(true);
    expect(looksUseful(mail("Snacks at your hostel doorstep", "Order now, free delivery", "someone@pilani.bits-pilani.ac.in"), PROMO)).toBe(true);
  });

  it("keeps courses, competitions and opportunities", () => {
    expect(looksUseful(mail("150+ Hours of Free Self-Paced Courses Available for BITS Pilani Portal", "Explore MATLAB and Simulink training."), PROMO)).toBe(true);
    expect(looksUseful(mail("[Big opportunity] Win INR 1 Million with SBI Life IdeationX 3.0", "Apply today. Register by 28 Nov."), PROMO)).toBe(true);
    expect(looksUseful(mail("Trending opportunities you shouldn't miss!", "Apply Now!"), PROMO)).toBe(true);
    expect(looksUseful(mail("Gemini for Bharat: one week to go", "Challenge Day is one week away: Saturday 12 December. Register on the website."), PROMO)).toBe(true);
    expect(looksUseful(mail("Summer internship at Acme", "Applications close on 20 Dec."), ["CATEGORY_FORUMS"])).toBe(true);
  });

  it("drops sales, deals and social notifications", () => {
    expect(looksUseful(mail("Mega Sale: up to 70% OFF", "Shop now. Limited time deal on headphones."), PROMO)).toBe(false);
    expect(looksUseful(mail("Your order has shipped", "Track your delivery."), PROMO)).toBe(false);
    expect(looksUseful(mail("Rahul liked your post", "See who else reacted to your update."), ["CATEGORY_SOCIAL"])).toBe(false);
    expect(looksUseful(mail("Weekly digest", "Here's what happened this week."), PROMO)).toBe(false);
    // A deal on a course is still mostly a deal.
    expect(looksUseful(mail("Flat 60% off on our course bundle", "Sale ends tonight, buy now."), PROMO)).toBe(false);
  });
});
