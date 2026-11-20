# Setup guide

Click-by-click steps for the accounts and keys Orbit needs. It grows phase by phase.
**Never paste a secret into chat, a commit or a screenshot** — secrets go only into `.env.local`,
which Git ignores.

## Phase 1 — sign-in and database

You need two free services:

- **Supabase** hosts the database (Postgres) where tasks, settings and sign-in sessions are stored.
- **Google Cloud** is where you register the app with Google so "Continue with Google" works.

### 1. Create `.env.local`

In `C:\dev\orbit`, copy `.env.example` to a new file called `.env.local`:

```powershell
Copy-Item .env.example .env.local
```

Open `.env.local` in an editor. You will fill in six values in the steps below.

### 2. Supabase (database)

1. Go to <https://supabase.com> → **Start your project** → sign in (GitHub or email).
2. **New project**. Name: `orbit`. Region: **South Asia (Mumbai) `ap-south-1`**. Plan: Free.
3. Database password: click **Generate a password**, then **Copy** and keep it somewhere safe
   (a password manager). A generated password avoids symbols that break the connection string.
4. **Create new project** and wait a minute or two until it finishes setting up.
5. Click **Connect** at the top of the project page → find **Transaction pooler** → copy the URI.
   It looks like `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`.
6. In `.env.local`, set `DATABASE_URL=` to that URI, replacing `[YOUR-PASSWORD]` (brackets included)
   with the password from step 3.

Good to know: a free Supabase project pauses after about a week with no activity. Until the
reminder scheduler exists (Phase 5), if the app can't reach the database, open the Supabase
dashboard and click **Restore project**.

### 3. Google Cloud (sign-in)

Use your **personal Gmail** for this — college Workspace accounts often can't create Cloud projects.
You can still *sign in to Orbit* with the college account; this step only decides who owns the registration.

1. Go to <https://console.cloud.google.com> signed in with the personal Gmail. Accept the terms if asked.
2. Project picker (top bar) → **New project** → name `Orbit` → **Create**, then select it.
3. Menu (☰) → **APIs & Services** → **OAuth consent screen** (it may be titled **Google Auth Platform**) → **Get started**.
   - App name: `Orbit`. User support email: your Gmail.
   - Audience: **External**.
   - Contact email: your Gmail. Agree and **Create**.
4. Left menu → **Audience** → under **Test users** click **Add users** and add every address you
   will sign in with (college account and personal Gmail). While the app is in "Testing", only
   these accounts can sign in.
5. Left menu → **Clients** → **Create client**.
   - Application type: **Web application**. Name: `Orbit web`.
   - Authorised JavaScript origins: `http://localhost:3000`
   - Authorised redirect URIs: `http://localhost:3000/api/auth/callback/google`
   - **Create**.
6. Copy the **Client ID** and **Client secret** into `.env.local` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`. (If the secret isn't shown later, open the client and add a new secret.)

The Vercel address is added to this client in Phase 8. Calendar and Gmail access are set up
separately in Phase 4.

### 4. The remaining values

- `BETTER_AUTH_SECRET` — run this and paste the output:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

- `BETTER_AUTH_URL` — leave as `http://localhost:3000`.
- `ALLOWED_EMAILS` — the addresses allowed to sign in, comma-separated, for example
  `f2026xxxx@pilani.bits-pilani.ac.in,yourname@gmail.com`. Anyone else is rejected.

### 5. Create the tables and start the app

Run these one at a time in `C:\dev\orbit`:

```powershell
npm run db:migrate
```

```powershell
npm run db:seed
```

```powershell
npm run dev
```

Open <http://localhost:3000>. You should see the sign-in card → **Continue with Google** → the
Today page, with the eight areas in the sidebar.

### What to check

- Signing in with an allowed account lands on **Today**.
- Signing in with any other Google account returns to the sign-in page with "That Google
  account isn't allowed to use this app."
- Settings → **Sign out** returns to the sign-in page, and `/today` then redirects there too.
- Supabase dashboard → **Table Editor**: tables `areas`, `settings`, `user`, `session`,
  `account`, `verification`, each marked **RLS enabled**.

### If something goes wrong

| Symptom | Likely cause |
|---|---|
| `Invalid environment variables` in the terminal | A value in `.env.local` is missing; the message names it |
| Google shows `redirect_uri_mismatch` | The redirect URI in step 3.5 isn't exactly `http://localhost:3000/api/auth/callback/google` |
| Google shows "Access blocked" | The account isn't in **Test users** (step 3.4) |
| `password authentication failed` on `db:migrate` | Wrong password in `DATABASE_URL`, or the brackets were left in |
| `db:migrate` hangs or times out | The project is paused (Restore project), or the network blocks port 6543 — try a phone hotspot |

---

## Phase 4 — Google Calendar

Everything is in [`docs/GOOGLE_SETUP.md`](GOOGLE_SETUP.md).

---

## Phase 5 — reminders and notifications

Two parts: **now**, switch on notifications and try them on your laptop. **After deploying**
(Phase 8), set up the scheduler that sends the daily reminder on its own.

### 1. Notification keys (now)

Notifications need a pair of keys that identify your copy of Orbit to Chrome's push service.
In a terminal in `C:\dev\orbit`:

```powershell
npx web-push generate-vapid-keys
```

It prints a **Public Key** and a **Private Key**. Add them to `.env.local` with your email:

```
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<Public Key>
VAPID_PRIVATE_KEY=<Private Key>
VAPID_SUBJECT=mailto:<your email>
```

Generate them once and keep them: new keys mean every device has to switch notifications on
again.

### 2. The scheduler secret (now)

The scheduler proves itself to Orbit with a shared secret. Generate one:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

```
CRON_SECRET=<what it printed>
```

Restart `npm run dev`.

### 3. Try it on the laptop

1. Settings → **Notifications** → **Turn on notifications here** → allow when Chrome asks.
2. **Send test notification**. It should pop up within a few seconds.
3. Settings → **Reminders**: pick the time, combined or one per item, and (under "How often")
   the rule. The list under the rule shows what it means for 3/8/20/45/90-day deadlines.
4. To send today's reminder right now instead of waiting for the scheduler, set the reminder
   time to a minute ago, save, and run (PowerShell, from `C:\dev\orbit`, with your secret):

   ```powershell
   curl.exe -X POST http://localhost:3000/api/cron/tick -H "Authorization: Bearer <CRON_SECRET>"
   ```

   It prints what it did. Running it again the same day sends nothing: one reminder a day, ever.

Phones need the deployed https address (Phase 8): Chrome only allows notifications on https
sites, and `localhost` counts only on the laptop itself.

**Android tip:** if reminders arrive late, open phone **Settings → Apps → Chrome → Battery**
and choose **Unrestricted**. Installing Orbit (Settings → Install) also helps.

### 4. The scheduler (after deploying, Phase 8)

Orbit has no clock of its own; something has to call `/api/cron/tick`. Two callers, so one
failing doesn't cost a day's reminder (the tick never sends twice):

- **Primary — Supabase, every 15 minutes.** In the Supabase dashboard:
  1. **Integrations → Cron**: enable it. **Database → Extensions**: search `pg_net`, enable it.
  2. **SQL Editor → New query**, paste this with your values, **Run**:

     ```sql
     -- Store the secret encrypted instead of in the job text.
     select vault.create_secret('<CRON_SECRET>', 'orbit_cron_secret');

     select cron.schedule(
       'orbit-tick',
       '*/15 * * * *',
       $$
       select net.http_post(
         url := 'https://<your-app>.vercel.app/api/cron/tick',
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'orbit_cron_secret')
         ),
         timeout_milliseconds := 30000
       ) as request_id;
       $$
     );
     ```

  3. Check it: `select * from cron.job_run_details order by start_time desc limit 5;` shows
     the runs; `select * from net._http_response order by created desc limit 5;` shows
     Orbit's answers (status 200). To stop it: `select cron.unschedule('orbit-tick');`
- **Backup — Vercel, twice a day.** Already in `vercel.json` (10:00 and 21:00 India time).
  Vercel sends the `CRON_SECRET` from the project's environment variables automatically. If
  Supabase's job ever stops, the reminder still arrives, just later.

### If something goes wrong

| Symptom | Likely cause |
|---|---|
| Settings → Notifications says "Not set up yet" | The three `VAPID` values are missing from `.env.local`, or the app wasn't restarted |
| "Blocked in this browser's site settings" | Click the icon left of the address bar → Site settings → Notifications → Allow, then reload |
| Test says "No device accepted it" | Remove the device in Settings and turn notifications on again (keys changed, or the browser reset) |
| The tick answers `401` | The `Authorization` header doesn't match `CRON_SECRET` exactly (`Bearer ` + secret) |
| The tick answers `503` | `CRON_SECRET` isn't set |
| `"reminders": {"status": "not_yet"}` | The reminder time hasn't passed yet today (India time) |

---

## Phase 5b — Telegram (optional)

A Telegram bot gets the same daily reminder. On Android it's often more reliable than Chrome's
notifications, which the phone can delay to save battery. Skip this if push works well for you.

### 1. Create the bot (2 minutes, in Telegram)

1. In Telegram, search for **@BotFather** (blue tick) and open it → **Start**.
2. Send `/newbot`.
3. Name: anything, e.g. `Orbit reminders`.
4. Username: must end in `bot` and be unused, e.g. `yourname_orbit_bot`.
5. BotFather replies with a **token** like `123456789:AA...`. Treat it like a password: whoever
   has it controls the bot.

### 2. Put it in `.env.local`

```
TELEGRAM_BOT_TOKEN=<the token>
```

Restart `npm run dev`.

### 3. Link your chat

1. Settings → **Telegram** → **Link Telegram**. A 6-character code appears.
2. **Open in Telegram** (or open your bot yourself) and send `/start CODE`. When you use the
   link, Telegram's own **Start** button sends it for you.
3. Back in Settings → **I've sent it**. It says "Telegram linked", and the bot confirms in the chat.
4. **Send test message**.

Only the chat that sent the code is ever listened to; messages from anyone else are ignored.

### 4. After deploying (Phase 8)

Locally, Orbit checks for messages when you press **I've sent it**. Once deployed, Telegram
can deliver button taps (Mark done / Snooze) straight to the app:

1. Generate a webhook secret:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```

2. Add `TELEGRAM_WEBHOOK_SECRET=<it>` to Vercel's environment variables, and redeploy.
3. Settings → Telegram → **Connect buttons (webhook)**.

Until then, a button tap under a reminder only takes effect the next time you press
**I've sent it**, so use the app instead.

### If something goes wrong

| Symptom | Likely cause |
|---|---|
| "doesn't look like a bot token" on start | The token was copied incompletely; copy it again from BotFather |
| "Not received yet" | The code wasn't sent yet, was mistyped, or is older than 15 minutes. Press Link Telegram again |
| Linking fails after deploying | A webhook is set, so polling can't see messages. Press **Connect buttons (webhook)** and send the code again |
| Test says it couldn't send | You blocked or deleted the bot chat. Open it, press Start, link again |

---

## Phase 6 — Claude (MCP connector)

Claude can read and manage your Orbit items through a *connector*. Orbit acts as its own
sign-in server: Claude asks for access, you sign in (if needed) and press **Allow** on Orbit's
consent screen, and Claude gets a token that works only for Orbit's connector. Nothing new
goes in `.env.local`.

### Claude Code (works now, on this computer)

With `npm run dev` running, in any terminal:

```powershell
claude mcp add --transport http orbit http://localhost:3000/api/mcp
```

Start `claude`, type `/mcp`, choose **orbit** → **Authenticate**. A browser opens Orbit's
consent screen → **Allow**. Then ask, e.g., "What's due this week?" or "Add DBMS assignment
due next Friday 11:59pm, academics, high priority".

If the sign-in doesn't work, use a personal token instead: Settings → **Claude** → **Create
token** (copy it, it's shown once), then:

```powershell
claude mcp remove orbit
claude mcp add --transport http orbit http://localhost:3000/api/mcp --header "Authorization: Bearer <token>"
```

### Claude on the web, desktop and phone (after deploying, Phase 8)

Claude's apps reach Orbit from Anthropic's servers, so they need the public https address.
Once deployed:

1. Claude → **Customize → Connectors → Add → Add custom connector**.
2. Name: `Orbit`. URL: `https://<your-app>.vercel.app/api/mcp` (Settings → Claude shows the
   exact address with a copy button).
3. **Add**, then **Connect**. Sign in to Orbit if asked, check the consent screen, **Allow**.
4. The connector then works in Claude on the web, the desktop app and the phone app.

To remove access: Settings → Claude → **Connected apps** → **Disconnect** (immediate), or
remove the connector in Claude.

### If something goes wrong

| Symptom | Likely cause |
|---|---|
| Claude says it couldn't connect / no sign-in window | Claude.ai needs the deployed https URL; for local use, use Claude Code |
| Consent screen says "This request isn't valid any more" | The request took longer than a few minutes; start connecting again |
| "That Google account isn't allowed" | You signed in with an account that isn't in `ALLOWED_EMAILS` |
| Tool calls fail with 403 | The app was disconnected in Settings, or the account was removed from `ALLOWED_EMAILS`; connect again |
| A personal token gets 401 | It was revoked, or copied incompletely; create a new one |

---

## Phase 7 — Gmail → Review inbox

Click-by-click in [`docs/GOOGLE_SETUP.md`](GOOGLE_SETUP.md) → **Gmail (Phase 7)**. Nothing new in
`.env.local`. In short: forward college mail to the integration account if needed, Settings →
Gmail → **Connect Gmail**, then check the **Review inbox**. Locally, scans run when you press
**Scan now**. Once deployed, the scheduler scans every few hours (Settings → Gmail → Check new
mail every …).

---

## Phase 7b — digest, reminder email, optional AI extractor

**Digest and reminder email: nothing to set up.** They're sent from your connected Gmail to
itself (that's why Gmail asked for "send email on your behalf").
- The digest is on by default: Settings → Gmail → **Email me a digest**.
- The daily reminder by email is off by default: Settings → Reminders → **Also by email**.

**AI extractor (optional, costs money).** The free extractor handles normal college mail well.
The AI one (Claude Haiku 5.5) is better with unusual wording.
- **Cost:** about $0.0005 per email. At the default cap of 50 emails a day that's under $1 a
  month, and the cap means it can't run away.
- **Credits:** Anthropic API credits are prepaid (the smallest top-up is a few dollars), so
  this is the one part of Orbit that isn't free.

To turn it on:

1. <https://console.anthropic.com> → sign up → **Billing** → add credits.
2. **API keys** → **Create key** → name it `orbit` → copy it.
3. In `.env.local`:

   ```
   ANTHROPIC_API_KEY=<the key>
   GMAIL_LLM_EXTRACTOR=1
   GMAIL_LLM_DAILY_CAP=50
   ```

4. Restart, then Settings → Gmail → **AI extractor** on. The same section shows today's count.

Turning it off (or removing the key) switches straight back to the free extractor. What it
finds still waits in the Review inbox like everything else.

---

## Phase 8 — going live

This puts Orbit on a public https address (for example `https://orbit-yourname.vercel.app`) so
it works on your phone, Claude can reach it, and reminders run on their own. Everything here
is free.

The address is public, but only accounts in `ALLOWED_EMAILS` can sign in; everyone else sees
the sign-in page and is refused.

Do the earlier phases locally first: at least Phase 1 (Supabase and sign-in working on
`localhost:3000`).

### 1. Put the code on GitHub (private)

GitHub stores the code; Vercel builds the app from it.

1. Create a free account at <https://github.com> (your personal Gmail is a good choice).
2. **+** (top right) → **New repository** → name `orbit` → choose **Private** → leave "Add a
   README" unticked → **Create repository**.
3. In a terminal in `C:\dev\orbit`, using the address GitHub shows (`https://github.com/<you>/orbit.git`):

   ```powershell
   git remote add origin https://github.com/<you>/orbit.git
   ```

   ```powershell
   git push -u origin main
   ```

   A browser window asks you to sign in to GitHub the first time.

`.env.local` is never uploaded (it's in `.gitignore`), so your secrets stay on your laptop.

### 2. Create the Vercel project

1. <https://vercel.com> → **Sign up** with **Continue with GitHub** → Hobby (free).
2. **Add New → Project** → **Import** the `orbit` repository. If Vercel asks, allow it to access
   that repository.
3. Framework: **Next.js** (detected). Leave the build settings alone.
4. Open **Environment Variables** and add the values from your `.env.local`, one by one. **Change
   these two:**

   | Name | Value |
   |---|---|
   | `BETTER_AUTH_URL` | `https://<project-name>.vercel.app` (shown after the first deploy; you can edit it then) |
   | `DATABASE_URL` | the Supabase **Transaction pooler** URI (same as in `.env.local`) |

   Copy the rest as they are: `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `ALLOWED_EMAILS`, `GOOGLE_INTEGRATION_CLIENT_ID`, `GOOGLE_INTEGRATION_CLIENT_SECRET`,
   `ENCRYPTION_KEY` (**exactly** the same, or saved Google connections stop working),
   `CRON_SECRET`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and the
   optional Telegram / Anthropic ones if you use them. Add `TELEGRAM_WEBHOOK_SECRET` if you use
   Telegram (see Phase 5b, step 4).
5. **Deploy**. When it finishes, note the address. If it differs from what you put in
   `BETTER_AUTH_URL`, fix that variable (**Settings → Environment Variables**), then
   **Deployments → ⋯ → Redeploy**.

From now on, every `git push` deploys automatically.

### 3. Tell Google about the new address

Both Google clients need the production callback, as well as the localhost one:

1. **Sign-in project** (from Phase 1): <https://console.cloud.google.com/auth/clients> → your
   client → **Authorised redirect URIs** → **Add URI** →
   `https://<project-name>.vercel.app/api/auth/callback/google` → **Save**.
2. **Integrations project** (Personal mode, Phase 4): same page in that project → add
   `https://<project-name>.vercel.app/api/google/callback` → **Save**.

Changes can take a few minutes.

### 4. Make sure the database is up to date

Production uses the same Supabase database as your laptop. Apply any new migrations from the
laptop (safe to run any number of times):

```powershell
npm run db:migrate
```

### 5. First visit

1. Open `https://<project-name>.vercel.app` → **Continue with Google** → you land on Today.
2. Settings → **Google Calendar** and **Gmail** show your existing connections, because they live
   in the database. If either says "Reconnect", press it.

### 6. Phone

1. On your Android phone, open the address in **Chrome** → sign in.
2. Chrome menu → **Install app**.
3. Open Orbit from the home screen → Settings → **Notifications** → **Turn on notifications
   here** → **Send test notification**.
4. Set Chrome's battery use to **Unrestricted** (Settings → Apps → Chrome → Battery).

### 7. Turn on the scheduler

Follow **Phase 5 → 4. The scheduler**: the Supabase `pg_cron` job (every 15 minutes, using
your `https://…vercel.app/api/cron/tick` address and `CRON_SECRET`). Vercel's two backup runs
a day are already set up by `vercel.json`.

Check it the next morning: Settings → Reminders shows the reminder arrived, and in Supabase
`select * from cron.job_run_details order by start_time desc limit 5;` lists the runs.

### 8. Telegram and Claude

- **Telegram** (if used): Settings → Telegram → **Connect buttons (webhook)**.
- **Claude:** Settings → Claude shows the connector address. Add it in Claude → **Customize →
  Connectors → Add custom connector** (Phase 6).

### If something goes wrong

| Symptom | Likely cause |
|---|---|
| The deploy fails at "Invalid environment variables" | A variable is missing or mistyped in Vercel; the build log names it |
| `redirect_uri_mismatch` on sign-in | Step 3.1: the production callback isn't in the sign-in client |
| Google Calendar/Gmail say "Reconnect" right after deploying | `ENCRYPTION_KEY` in Vercel isn't identical to the one in `.env.local` |
| Pages are slow or time out | `DATABASE_URL` isn't the **pooler** URI (port 6543), or the Supabase project is paused (Supabase → Restore project) |
| No reminder arrives | The scheduler isn't set up (step 7), notifications aren't on for the device, or the reminder time hasn't passed |
| Errors show "Error reference: …" | Vercel → the project → **Logs**, search for that reference |
