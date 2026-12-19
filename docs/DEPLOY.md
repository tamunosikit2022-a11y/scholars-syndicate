# Hosted test deployment (free)

A way to try the real app on the internet without local setup. **This is for testing with your own accounts, not for real
students**: free tiers sleep, have no backups worth trusting, and some forbid production or commercial use (check each
provider's terms again before launch; see the launch checklist in `docs/SECURITY.md`).

| Part     | Where                | Why                                                                                                                    |
| -------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Website  | Vercel (Hobby, free) | Serves `apps/web` and **forwards `/api` to the API**, so the browser sees one website                                  |
| API      | Render (free web)    | Runs the Express server. Sleeps after 15 minutes idle; the first request then takes ~1 minute                          |
| Database | Supabase (free)      | PostgreSQL, 500 MB. A free project pauses after a week without use (you resume it with one click). You already know it |

Why the forwarding matters: the sign-in cookie is `SameSite=Lax` and `vercel.app` and `onrender.com` are different sites, so a
website calling the API directly would never receive the cookie. With `apps/web/vercel.json` the browser only talks to Vercel.

## Settings to use

**Supabase** (https://supabase.com): create a project in a region near Render (for example Frankfurt). Open the project's
**Connect** button and copy the **Session pooler** connection string (port 5432), not the direct one: as far as I know Render's
free service cannot reach Supabase's direct address. Put your database password where it says `[YOUR-PASSWORD]`; if the password
contains characters like `@`, `/` or `#`, write them percent-encoded (`@` becomes `%40`). This is your `DATABASE_URL`.

If the API log says `self-signed certificate in certificate chain` (I could not test against Supabase from here), add
`?sslmode=no-verify` to the end of the string. The connection is still encrypted; it just does not check who answered. Use a
database password you use nowhere else.

**Render** (https://render.com): New, Web Service, connect the GitHub repository.

- Name: `scholars-syndicate-api` (the website forwards to `https://scholars-syndicate-api.onrender.com`; if Render gives another
  address, change `destination` in `apps/web/vercel.json` to match)
- Region: Frankfurt. Instance type: Free. Branch: `main`.
- Build command: `npm ci --include=dev && npm run build -w @scholars/api`
- Start command: `cd apps/api && node dist/db/migrate-cli.js && node dist/index.js` (applies pending migrations, then starts)
- Health check path: `/api/health`
- Environment variables:

| Name               | Value                                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| `NODE_VERSION`     | `24` (the project refuses older Node)                                  |
| `NODE_ENV`         | `production`                                                           |
| `DATABASE_URL`     | the Supabase Session pooler connection string                          |
| `CORS_ORIGIN`      | the exact website address, `https://....vercel.app`, no trailing slash |
| `TRUST_PROXY`      | `2` (Vercel and Render each sit in front of the API)                   |
| `GOOGLE_CLIENT_ID` | the Client ID of a Google sign-in client made for this website (below) |

Leave every `NOTE_STORAGE_*` and `AI_*` variable out. Without them, class-note uploads and AI processing stay switched off and
the rest of the app works. To switch on the course library (PDFs), also add the five `LIBRARY_STORAGE_*` variables described in
`docs/COURSE_LIBRARY.md`; leave them out and the library stays off. In production the server refuses to start if `CORS_ORIGIN` is not
`https://` or `TRUST_PROXY` is unset.

**Vercel** (https://vercel.com): Add New, Project, import the repository.

- Root Directory: `apps/web`. Framework preset: Vite. Build command `npm run build`, output `dist`.
- Node.js Version (Settings, General): 24.x.
- No environment variables are needed.

**Google** (https://console.cloud.google.com): Google Auth Platform, Clients, create a new Web application client named
`Scholars Syndicate Web (hosted test)`. Authorized JavaScript origin: your exact Vercel address. No redirect URIs.
Audience, Test users: add every Gmail address that will try the site. Put its Client ID in Render as `GOOGLE_CLIENT_ID`.
Keep the existing local-development client for your laptop. Never copy a client secret anywhere; the app does not use it.

## Order (each step needs the one before)

1. Supabase: create the project, copy the Session pooler connection string.
2. Render: create the service with `CORS_ORIGIN=https://placeholder.vercel.app` for now. Wait for "Live".
   Open `https://<render address>/api/health` ✅ shows `"status":"ok"`.
3. Vercel: deploy. Note the address (for example `https://scholars-syndicate.vercel.app`).
4. Google: create the client with that address as the authorized origin.
5. Render: set `CORS_ORIGIN` to the Vercel address and `GOOGLE_CLIENT_ID` to the new Client ID. Render redeploys by itself.
6. Open the Vercel address. The home page's system status should say connected. Sign in with Google.
7. Give yourself a role (you must have signed in once). On your laptop, in PowerShell:
   `$env:DATABASE_URL="<the Supabase string>"; npm run roles:grant -- you@gmail.com admin --yes`, then
   `Remove-Item Env:DATABASE_URL` so your laptop goes back to the local database.

## What to expect

- After 15 idle minutes the API sleeps. The first request afterwards waits about a minute; the app may show a connection
  message once. Refresh and it works.
- Migrations run on every start, so a new deploy upgrades the database by itself. Never run them by hand on this database.
- Render's build uses free build minutes; each push to `main` redeploys both Render and Vercel.
- To start again from nothing: create a new Supabase project, put its Session pooler string in `DATABASE_URL` on Render and restart
  the service. (Do not drop Supabase's own schemas by hand.)
- Do not enter real students' details. When you are ready for real users, follow the launch checklist in `docs/SECURITY.md`
  (paid or approved hosting, backups you have tested, lawyer review).

## Checked here

The production build was run against a fresh PostgreSQL: the server refuses an unsafe configuration, the built migration
command creates the whole database, the server starts and answers `/api/health`, and a forged cross-site write is refused.
The built server was also started with the course library settings left out and answered normally, with the library routes asking for sign-in.
The Supabase, Render and Vercel steps themselves can only be checked on your accounts.
