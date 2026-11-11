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
