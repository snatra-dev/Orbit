import type { ParsedEmail } from "@/lib/gmail/message";
import { isCampusSender } from "./filters";

/**
 * Gmail files a lot of mail under Promotions / Social / Forums. Orbit reads those, but only
 * keeps (lists in All mail, looks for dates in) the ones that look useful to a student:
 * courses, internships, competitions, scholarships, events, deadlines. Sales, deals and
 * social-network notifications are dropped. Mail outside those categories, and anything from
 * a campus address, is always kept (user, 2026-12-05).
 */

const NOISY_CATEGORIES = new Set(["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS"]);

/** Signs an email is worth a student's attention. Matched as whole words, case-insensitive. */
const USEFUL = [
  // learning
  "course", "courses", "certification", "certificate", "workshop", "webinar", "bootcamp", "seminar", "lecture",
  "masterclass", "training", "tutorial", "learn", "learning", "curriculum", "syllabus", "exam", "exams", "quiz",
  "assignment", "research", "conference", "paper", "journal", "academic", "university", "campus", "students", "student",
  // careers
  "internship", "internships", "intern", "job", "jobs", "hiring", "placement", "placements", "interview", "career",
  "careers", "fellowship", "scholarship", "scholarships", "stipend", "mentorship", "mentor", "grant", "ambassador",
  "recruitment", "opportunity", "opportunities", "resume",
  // competitions & events
  "hackathon", "hackathons", "competition", "competitions", "contest", "challenge", "olympiad", "ideathon", "ideation",
  "case study", "coding", "prize", "prizes", "win", "event", "summit", "fest", "meetup", "talk",
  // action & dates
  "register", "registration", "registrations", "apply", "application", "applications", "deadline", "last date",
  "submission", "submit", "rsvp", "shortlisted", "selected",
];

/** Signs it's shopping, a deal or a social-network ping. */
const NOISE = [
  "sale", "discount", "discounts", "coupon", "coupons", "cashback", "deal", "deals", "flat off", "buy now",
  "shop now", "order now", "add to cart", "your order", "shipped", "delivery", "free delivery", "limited time", "offer ends",
  "lowest price", "best price", "price drop", "clearance", "black friday", "cyber monday", "rewards points", "reward points",
  "liked your", "commented on", "new follower", "followed you", "friend request", "tagged you", "reacted to",
  "viewed your profile", "people you may know", "trending posts", "subscription renewal", "renew your", "premium plan",
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (words: string[]) => new RegExp(`(?<![a-z0-9])(${words.map(escape).join("|")})(?![a-z0-9])`, "gi");
const USEFUL_RE = pattern(USEFUL);
const NOISE_RE = pattern(NOISE);

/** "50% off", "Up to 70 % OFF". */
const PERCENT_OFF = /\d\s*%\s*off(?![a-z])/i;

function hits(re: RegExp, text: string): Set<string> {
  const found = new Set([...text.matchAll(re)].map((m) => m[1]!.toLowerCase()));
  if (re === NOISE_RE && PERCENT_OFF.test(text)) found.add("% off");
  return found;
}

/** Whether Gmail filed it under Promotions, Social or Forums. */
export function inNoisyCategory(labelIds: readonly string[]): boolean {
  return labelIds.some((l) => NOISY_CATEGORIES.has(l));
}

/**
 * Should Orbit keep this email? Everything outside the noisy categories and everything from a
 * campus address: yes. Otherwise it needs more useful signs than noise; words in the subject
 * count twice, since it says what the email is about.
 */
export function looksUseful(email: Pick<ParsedEmail, "subject" | "text" | "fromEmail">, labelIds: readonly string[]): boolean {
  if (!inNoisyCategory(labelIds) || isCampusSender(email.fromEmail)) return true;
  const body = email.text.slice(0, 2000);
  const useful = hits(USEFUL_RE, email.subject).size * 2 + hits(USEFUL_RE, body).size;
  const noise = hits(NOISE_RE, email.subject).size * 2 + hits(NOISE_RE, body).size;
  return useful >= 2 && useful > noise;
}
