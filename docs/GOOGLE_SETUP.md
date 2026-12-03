# Google setup for Calendar (and later Gmail)

This guide connects Orbit to Google Calendar. Phase 7 reuses the same setup for Gmail.
Do it after `docs/SETUP.md` (sign-in and database). Allow about 15 minutes.

Checked against Google's documentation on 2026-11-20. Google renames console screens
often. If a button has moved, look for the same word nearby.

---

## The short version

| | What you do |
|---|---|
| **Which account** | Use your **personal Gmail** for the Calendar connection. Your college account can still sign in to Orbit. |
| **Project type** | Create a second, small Google Cloud project in **Personal mode**: no "unverified app" warning, no 7-day expiry, no review by Google. |
| **Values for `.env.local`** | `GOOGLE_INTEGRATION_CLIENT_ID`, `GOOGLE_INTEGRATION_CLIENT_SECRET`, `ENCRYPTION_KEY` |
| **In the app** | Settings → Google Calendar → **Connect** → choose the personal Gmail → Allow. |

---

## Why two Google projects?

Orbit talks to Google for two separate things:

1. **Signing in** ("Continue with Google"). This asks only who you are: name, email and
   picture. You set it up in `docs/SETUP.md`. Leave it as it is. Apps that ask only for these
   basic details have no 7-day expiry, and either of your accounts can sign in. The
   `ALLOWED_EMAILS` list decides who gets in.
2. **Using your Calendar and Gmail.** This needs much more trust, so Google adds rules: the
   7-day expiry, warning screens and app review. Google's **Personal mode** avoids all three
   for an app that only its creator uses. The catch is that only the Google account that created
   the Personal-mode project can connect it, and a project can't be changed back to normal
   later. That fits Orbit: one person, one Google account for the integrations.

So the integrations get their own Personal-mode project, made with the account whose
Calendar Orbit will write to.

---

## Step 1 — Which account: college or personal?

**Recommendation: your personal Gmail.**

College (BITS) Google Workspace accounts are controlled by the college IT admins. Three
things can get in the way:

- **Creating Google Cloud projects.** Many universities turn this off for students. Check it:
  open <https://console.cloud.google.com> while signed in with the college account. If you
  see "You don't have permission" or "Google Cloud is not available for your account", it's
  off.
- **The "Internal" option.** It skips verification and has no 7-day expiry, but only for a
  project inside the college's own Cloud organisation. You'd need IT to create it or give you
  rights there, which students almost never get. Personal mode gives you the same benefits
  without asking anyone.
- **Third-party access to college Gmail and Calendar.** Admins can block apps they haven't
  approved, especially for Gmail, which Google classes as "high-risk". When that happens,
  Google shows "Access blocked: *your institution*'s admin needs to review…" or
  `admin_policy_enforced`. You can't fix that yourself. Only IT can approve the app.

**What the personal Gmail route means in practice:**

- **Calendar.** Orbit creates a calendar called **"Orbit"** in your personal Gmail's Google
  Calendar. To see it on your phone, add the personal account in the Google Calendar app
  (Settings → Add account) and tick "Orbit". To also see it inside your college calendar,
  share it with your college account. On the web, in the personal account's Google Calendar:
  hover "Orbit" → ⋮ → **Settings and sharing** → **Share with specific people** → add the
  college address with "See all event details".
- **Gmail.** Orbit can only read the inbox of the account it is connected to. To scan
  college mail too, forward it to the personal Gmail. The steps are in **Gmail (Phase 7)** near
  the end of this guide.

If you'd still like to try the college account, follow the same steps signed in with it.
If any of them fails with one of the messages above, start again with the personal Gmail.

✅ **Check:** you know which account you're using. The rest of this guide calls it *the
integration account*.

---

## Step 2 — Create the Personal-mode project

1. In a desktop browser, sign in to Google with **the integration account only**. A private
   or incognito window is easiest, so the college account can't be picked by mistake.
2. Open the Personal mode page: <https://console.cloud.google.com/auth/overview/personal>
   - If asked, accept the Google Cloud terms of service.
3. **Project.** Choose **Create a new project**. If it suggests the name `personal-mode-app`,
   you can rename it to `orbit-integrations`.
4. **Application type:** **Web application**.
   - **Name:** `Orbit (local)`
   - **Authorised redirect URIs** → **Add URI** → `http://localhost:3000/api/google/callback`
     - Copy it exactly: `http`, not `https`, and no slash at the end.
     - The Vercel address gets added in Phase 8. The steps for that are at the bottom.
5. Leave **"Use this client for an AI-powered agent"** unticked. Accept the terms →
   **Continue**.
6. A box titled **"OAuth client created"** appears. **Copy both values now.** Google never
   shows the secret again after you close the box. (You can make a new one later if you lose
   it.)

✅ **Check:** you have a *Client ID* (ends in `.apps.googleusercontent.com`) and a *Client
secret* (starts with `GOCSPX-`).

---

## Step 3 — Turn on the Calendar API (and Gmail for later)

The page from step 2 may say some APIs couldn't be turned on automatically. Do this either
way:

1. Open <https://console.cloud.google.com/apis/library> and check that the project picker at
   the top shows the new project.
2. Search **Google Calendar API** → open it → **Enable**. If it says **Manage**, it is
   already on.
3. Search **Gmail API** → **Enable**. Phase 7 needs it, and turning it on now saves a trip.

✅ **Check:** both API pages say **API enabled** or show a **Manage** button.

---

## Step 4 — Put the values in `.env.local`

Open `C:\dev\orbit\.env.local`, the file you created in `docs/SETUP.md`, and add these lines.
Paste your values after the `=` signs. **Don't paste them into the chat.**

```
GOOGLE_INTEGRATION_CLIENT_ID=
GOOGLE_INTEGRATION_CLIENT_SECRET=
ENCRYPTION_KEY=
```

For `ENCRYPTION_KEY`, run this in a terminal in `C:\dev\orbit` and paste what it prints:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

This key scrambles your Google access before Orbit saves it in the database. **Never change
it** once the connection is saved: Orbit would no longer be able to read the saved
connection, and you'd have to connect again. Keep a copy somewhere safe, such as a password
manager.

Restart the app after saving: stop `npm run dev` with Ctrl+C, then start it again.

✅ **Check:** `npm run dev` starts without an "Invalid environment variables" error.

---

## Step 5 — Connect in the app

1. Open <http://localhost:3000/settings> → **Google Calendar** → **Connect Google Calendar**.
2. Google asks you to choose an account. Pick **the integration account**.
3. Google lists what Orbit wants: to make its own calendars and manage their events, see your
   list of calendars, and see and edit events. Click **Allow** or **Continue**. Personal mode
   shows **no** "Google hasn't verified this app" screen.
4. You come back to Settings, which shows **Connected as …** and **Calendar: Orbit**.

Orbit then creates the **Orbit** calendar, if it doesn't already exist, and adds every open
item that has a date.

**Two more switches in the same section:**
- **Show my other Google events in Calendar** (on by default): events from the calendars you've ticked in Google Calendar (your main one, holidays, shared ones) appear greyed out in Orbit's Calendar view. Orbit only reads them.
- **Bring changes from Google Calendar back** (off by default): move or rename one of Orbit's events in Google Calendar and the item follows. Deleting the event marks the item dropped. If both sides changed, the newer edit wins. Changes come in when you press **Sync now**, when you open Orbit's Calendar, and (from Phase 5) every 15 minutes.

**Turning on Google's own pop-up reminders:** they're off by default because Orbit sends its
own reminders from Phase 5. To get Google's too, switch on **Google Calendar pop-up
reminders** in Settings. Orbit updates the existing events.

---

## Step 6 — Check that it works

1. In Orbit, quick-add `Test calendar sync tomorrow 5pm`.
2. Open Google Calendar (web or phone) for the integration account, make sure the **Orbit**
   calendar is ticked, and go to tomorrow. You should see **"Due: Test calendar sync"** at
   17:00.
3. In Orbit, change it to 6 pm. The event moves within a few seconds; refresh Google Calendar
   to see it.
4. Tick it done in Orbit. The event title gets a ✓.
5. Delete it in Orbit. The event disappears. If you press Undo, it comes back.
6. Open the item in Orbit. Its sheet says **Synced to Google Calendar**.
7. Optional: switch on **Bring changes from Google Calendar back**, drag an Orbit event to another time in Google Calendar, then press **Sync now** in Orbit. The item's time changes.

**A week later:** open Settings. It should still say **Connected**, and a new item should
still appear in Google Calendar. With Personal mode it stays connected. Projects in normal
"Testing" mode lose the connection after 7 days, and that would show up here.

### If something goes wrong

| What you see | Why, and the fix |
|---|---|
| `redirect_uri_mismatch` | The redirect URI in step 2.4 isn't exactly `http://localhost:3000/api/google/callback`. Fix it at <https://console.cloud.google.com/auth/clients> → your client → Authorised redirect URIs. |
| `client_user_mismatch` or "only the creator…" | You picked a different Google account from the one that made the Personal-mode project. Connect again and choose the integration account. |
| "Access blocked: … admin needs to review" or `admin_policy_enforced` | A college account was blocked by the college admins (see step 1). Use the personal Gmail. |
| "Google Calendar API has not been used in project … or it is disabled" | Step 3 was skipped, or done in a different project. |
| Settings shows **Reconnect Google** | Google stopped accepting the saved access: it was revoked, the password changed, or it went unused for 6 months. Click **Reconnect**. |
| "Google integration isn't set up" | The `.env.local` values from step 4 are missing, or the app wasn't restarted. |

---

---

## Gmail (Phase 7): find dates in your email

Uses the same Personal-mode project and the same `.env.local` values. Check the **Gmail API**
is enabled (step 3).

### 1. Get college mail into the integration account (if it's your personal Gmail)

Orbit reads the mailbox of the account you connect. If that's your personal Gmail, forward
your college mail to it:

1. In the **college** Gmail (web): ⚙ → **See all settings** → **Forwarding and POP/IMAP** →
   **Add a forwarding address** → your personal Gmail → **Next** → **Proceed**.
2. Gmail sends a code to the personal Gmail. Open it and click the link, or paste the code back.
3. Back in the college settings: **Forward a copy of incoming mail to …** → choose **keep
   Gmail's copy in the Inbox** → **Save Changes**.

If the forwarding option is missing or greyed out, the college has turned it off. Tell me and
we'll pick another way.

### 2. Connect

Settings → **Gmail** → **Connect Gmail** → choose the integration account → **Allow**.

Google asks to **read, compose, send and permanently delete** or "view and modify" your email:
that's Google's wording for the `gmail.modify` permission, which Orbit needs only to mark an
email read when you open it in Orbit. Orbit's code reads, and its one change is the read/unread
mark: it has no code to send, delete, trash or label anything (`assertAllowedGmailCall`).

Orbit then looks through the past week. New dates appear in the **Review inbox**, which has a
count in the sidebar, within a minute.

### 3. Tune what it reads (optional)

Settings → Gmail → **Which mail to read**:
- **Only read → From domain → `bits-pilani.ac.in`** focuses on college and club mail.
- **Ignore → Contains words → `newsletter`** (or a sender) skips noise.
- Gmail's Promotions, Social and Forums tabs are skipped, except mail from bits-pilani.ac.in
  (Gmail files Nalanda and exam notices under Forums).

### What Orbit keeps

For each date it finds: the subject, the sender, the email's date, the single sentence the date
came from, and a link to the thread. It doesn't store the rest of the email. Nothing goes into
your tracker or calendar until you press **Approve** (or **Merge**) in the Review inbox.

### Reading college Gmail directly (no forwarding)

A Personal-mode project only accepts the account that made it. Connecting the college account
through the personal project fails with **Error 403: client_user_mismatch**. To read the
college mailbox itself, make one more Personal-mode project **signed in as the college
account**, used only for Gmail (Calendar stays on the personal project):

1. Incognito window, signed in with the **college** account only.
2. <https://console.cloud.google.com/auth/overview/personal> → accept the terms → **Create a
   new project** (name it `orbit-gmail`) → **Web application**, name `Orbit Gmail`.
3. **Authorised redirect URIs:** `https://<your Vercel address>/api/google/callback` (and
   `http://localhost:3000/api/google/callback` for local use). Copy the Client ID and secret.
4. <https://console.cloud.google.com/apis/library> (project picker = `orbit-gmail`) → **Gmail
   API** → **Enable**.
5. Vercel → project → Settings → Environment Variables: add `GOOGLE_GMAIL_CLIENT_ID` and
   `GOOGLE_GMAIL_CLIENT_SECRET` → redeploy. (Locally: same names in `.env.local`.)
6. Orbit → Settings → Gmail → **Disconnect** → **Connect Gmail** → college account → Allow.

If Google then says **admin_policy_enforced** / "admin needs to review", the college blocks
outside apps from Gmail: delete the two variables, redeploy and reconnect the personal Gmail.

## The 7-day problem, explained

A normal project you create for an app starts as **External**, in **Testing**. In that state,
Google makes Calendar and Gmail access expire **after 7 days**: Orbit would stop syncing
every week until you clicked Reconnect. (Sign-in isn't affected, because it asks only for
basic profile details.)

The ways around it, checked on 2026-11-20:

| Option | 7-day expiry | Warning screen | Who can use it | Verdict |
|---|---|---|---|---|
| **Personal mode** (this guide) | No | None | Only the account that made the project | ✅ **Use this** |
| **Internal** (college Cloud organisation) | No | None | Accounts in that organisation | Needs college IT; students rarely get it |
| **External → Publish app** without verification | No | "Google hasn't verified this app" → you click **Advanced → Go to Orbit (unsafe)** every time you connect | At most 100 accounts, ever | Works, but clunky. Gmail is a "restricted" area, so publishing with Gmail access would officially need an expensive yearly security review. Unverified apps keep the warning and the 100-user cap. |
| **External, Testing** | **Yes, every 7 days** | "Unverified" notice | Up to 100 listed test users | Only for trying things out |

Personal mode's limits don't matter for Orbit: one person, one account. If you ever wanted
other people to use Orbit, that would need a new normal project and Google's review. A
Personal-mode project can't be switched to normal.

**How Orbit handles a broken connection anyway:** Google can still cancel access, for example
if you revoke it, change your password, or don't use it for 6 months. Orbit asks for offline
access (`access_type=offline`, `prompt=consent`) so Google gives it a long-lived refresh token,
stores that token encrypted with `ENCRYPTION_KEY`, and watches for Google's `invalid_grant`
reply. When it sees one, it marks the connection **needs reconnect** and shows a **Reconnect
Google** banner on every page. From Phase 5 it also sends you a push notification. Items keep
saving as normal, and their calendar events catch up after you reconnect.

---

## Security

- **See or remove Orbit's access:** <https://myaccount.google.com/connections>, signed in
  with the integration account → **Orbit** → **Delete all connections you have with Orbit**.
  Orbit's Settings also has a **Disconnect** button, which does the same from the app.
- **Make a new client secret** (for example, if `.env.local` was shared by accident):
  1. <https://console.cloud.google.com/auth/clients> → your client → **Add secret**.
  2. Put the new secret in `.env.local` (and in Vercel's settings once the app is deployed).
     Restart the app.
  3. Back on the client page, **disable** the old secret, then delete it. Your connection
     keeps working: the saved refresh token belongs to the client, not to one secret.
- `ENCRYPTION_KEY` and the client secret live only in `.env.local` (and later in Vercel).
  Neither is ever committed to Git or sent to the browser.

---

## Later: adding the Vercel address (Phase 8)

When the app goes live at, say, `https://orbit-xyz.vercel.app`:

1. <https://console.cloud.google.com/auth/clients> → **Orbit (local)** → Authorised redirect
   URIs → **Add URI** → `https://orbit-xyz.vercel.app/api/google/callback` → **Save**.
2. Do the same in the **sign-in** project's client with
   `https://orbit-xyz.vercel.app/api/auth/callback/google`.
3. Changes can take a few minutes to start working.
