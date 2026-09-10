# Deployment & Maintenance Guide

How this app is deployed, and what to do whenever you change something.

---

## 1. What runs where

| Part | Where it runs | URL | Deploys how |
| --- | --- | --- | --- |
| **Frontend** (`apps/frontend`) | Netlify | https://reliants.netlify.app | Automatically, on every push to `main` |
| **Backend** (`apps/gateway`) | This machine (`mohan-dev`), as a `systemd` service called `docuextract` | http://localhost:3000 internally | Manually — you pull the code and restart the service |
| **Public address for the backend** | Tailscale Funnel on this machine | https://mohan-dev.taila51659.ts.net | Runs in the background; restored automatically on reboot |
| **Database** | Supabase (managed Postgres) | — | Schema changes are applied by you (see §2e) |
| **Uploaded PDFs** | Local folder on this machine: `/home/mohan/reliantV2/reliant-project/uploads` | — | — |
| **AI extraction** | LlamaCloud (external API) | — | — |

```
Browser
  │  loads the site
  ▼
Netlify  (reliants.netlify.app)  ──serves the React app
  │
  │  the React app then calls:
  ▼
https://mohan-dev.taila51659.ts.net/api/...   (Tailscale Funnel)
  │
  ▼
Backend service "docuextract" on this machine, port 3000
  ├── Supabase (database)
  ├── LlamaCloud (AI)
  └── ./uploads (PDF files on local disk)
```

**Two settings tie the halves together — keep them in sync:**

- **Netlify** has an environment variable `VITE_API_URL = https://mohan-dev.taila51659.ts.net/api`
  (baked into the frontend at build time — change it and you must redeploy the frontend).
- **Backend** `apps/gateway/.env` has `CORS_ORIGIN = https://reliants.netlify.app`
  (which website is allowed to call the API — change it and you must restart the backend).

---

## 2. Making changes

### 2a. You changed the FRONTEND (`apps/frontend/**`)

Nothing on the server needs to happen. Just:

```bash
git add -A
git commit -m "describe your change"
git push origin main
```

Netlify sees the push, rebuilds, and publishes in ~1–2 minutes.
Watch it: Netlify dashboard → your site → **Deploys**.

- **Do NOT restart the backend** for a frontend-only change.
- If the deploy fails, click it in the Deploys tab to read the build log.
- To undo a bad deploy instantly: **Deploys** → pick the previous good one → **Publish deploy**.

### 2b. You changed the BACKEND (`apps/gateway/**`, `packages/**`)

The server does **not** auto-update. Do this on `mohan-dev`:

```bash
cd /home/mohan/reliantV2/reliant-project
./deploy-backend.sh
```

That script (see §6) pulls `main`, reinstalls dependencies, regenerates the Prisma
client, rebuilds the frontend fallback copy, restarts the service, and health-checks it.

Or the manual version:

```bash
cd /home/mohan/reliantV2/reliant-project
git pull --ff-only origin main
pnpm install --frozen-lockfile                       # only strictly needed if deps changed
pnpm --filter @docuextract/db exec prisma generate   # only strictly needed if schema.prisma changed
sudo systemctl restart docuextract
curl -s localhost:3000/health                        # expect {"status":"ok",...}
```

**Yes — a backend code change always needs `sudo systemctl restart docuextract`.**
The service loads the code once at startup; it does not watch for changes in production.

### 2c. You changed BOTH frontend and backend

Do both: `git push origin main` (frontend goes live via Netlify), then on the server
run `./deploy-backend.sh`. Order doesn't matter, but if the change is coordinated
(e.g. a new API field the UI depends on), deploy the backend first.

### 2d. You changed an ENVIRONMENT VARIABLE

**Backend env var** (`apps/gateway/.env` — e.g. `LLAMA_CLOUD_API_KEY`, `CORS_ORIGIN`, `JWT_SECRET`):

```bash
nano /home/mohan/reliantV2/reliant-project/apps/gateway/.env
sudo systemctl restart docuextract
```

The service reads `.env` only at startup (via `EnvironmentFile=` in the unit), so a
restart is required. `.env` is git-ignored — it never leaves this machine.

> Changing `JWT_SECRET` logs out every user (all existing tokens become invalid).

**Frontend env var** (`VITE_API_URL` — set in the Netlify dashboard, not in a file):

Netlify → your site → **Site configuration → Environment variables** → edit →
then **Deploys → Trigger deploy → Deploy site** (a rebuild is required — the value is
compiled into the JavaScript).

### 2e. You changed the DATABASE SCHEMA (`packages/db/prisma/schema.prisma`)

The database is Supabase. This project does **not** yet use Prisma migrations
(there's no `packages/db/prisma/migrations/` folder), so schema changes are currently
applied with `db push`. On the server, after pulling the change:

```bash
cd /home/mohan/reliantV2/reliant-project
pnpm --filter @docuextract/db exec prisma db push   # applies schema.prisma to Supabase
pnpm --filter @docuextract/db exec prisma generate  # regenerates the client
sudo systemctl restart docuextract
```

> ⚠️ `db push` can drop a column (and its data) if you rename or remove a field.
> Before running it against real data, check what it plans to do — it prints the
> changes and asks for confirmation. Setting up proper migrations is the
> recommended next improvement (see §8).

### 2f. Re-seed the demo data (vendors + GL rules)

Only if you need to reset the "MCT Vision" client's vendor list / GL rules to the
values in `packages/db/src/seed.ts`:

```bash
pnpm --filter @docuextract/db run db:seed
```

This does **not** create user accounts — register those at
https://reliants.netlify.app/register.

---

## 3. The backend service — command cheat sheet

The service is named **`docuextract`**. Unit file: `/etc/systemd/system/docuextract.service`.

| Task | Command |
| --- | --- |
| Is it running? | `systemctl is-active docuextract` |
| Full status + recent logs | `sudo systemctl status docuextract` (press `q` to exit) |
| Restart it | `sudo systemctl restart docuextract` |
| Stop it | `sudo systemctl stop docuextract` |
| Start it | `sudo systemctl start docuextract` |
| Start automatically on boot? | `systemctl is-enabled docuextract` (should say `enabled`) |
| Turn boot-start on / off | `sudo systemctl enable docuextract` / `disable` |
| Live logs (follow) | `journalctl -u docuextract -f` (`Ctrl+C` to stop) |
| Last 50 log lines | `journalctl -u docuextract -n 50 --no-pager` |
| Logs since a time | `journalctl -u docuextract --since "1 hour ago"` |
| You edited the unit file | `sudo systemctl daemon-reload` then `restart` |

**Health check:** `curl -s localhost:3000/health` → `{"status":"ok",...}`

---

## 4. The public tunnel (Tailscale Funnel) — cheat sheet

| Task | Command |
| --- | --- |
| Is the tunnel up? | `tailscale funnel status` (should show `mohan-dev.taila51659.ts.net → 127.0.0.1:3000`) |
| Public health check | Open `https://mohan-dev.taila51659.ts.net/health` from a phone on mobile data |
| Restart / recreate the tunnel | `sudo tailscale funnel --bg 3000` |
| Turn the tunnel off | `sudo tailscale funnel --https=443 off` |
| Is Tailscale itself running? | `systemctl is-active tailscaled` |

The tunnel config is saved by Tailscale and restored automatically when the machine
reboots. If the public URL ever stops responding but the backend is healthy locally,
re-run `sudo tailscale funnel --bg 3000` and check `tailscale funnel status`.

> You cannot test the `...ts.net` URL from `mohan-dev` itself — Tailscale's local DNS
> points the name back at this machine. Always test the public URL from another
> device / network (phone on mobile data).

---

## 5. Routine maintenance

### After this machine reboots

Everything should come back on its own:

1. `tailscaled` starts (system service) → restores the Funnel.
2. `docuextract` starts (`enabled` in systemd) → the backend comes up, and on
   startup it auto-resumes any jobs that were mid-processing.

Verify after a reboot:

```bash
systemctl is-active docuextract tailscaled     # both: active
curl -s localhost:3000/health                  # {"status":"ok",...}
# then from your phone:  https://mohan-dev.taila51659.ts.net/health
```

If `docuextract` is not active: `journalctl -u docuextract -n 50 --no-pager` to see why.

### Check every so often

- **Disk space:** `df -h /` — the `uploads/` folder grows with every PDF and is
  never auto-cleaned. If `/` gets above ~85%, archive or delete old files in
  `/home/mohan/reliantV2/reliant-project/uploads`.
- **Service uptime / crash loops:** `systemctl status docuextract` — look at
  `Active:` (how long) and whether it's been restarting.
- **LlamaCloud usage / credits:** check the LlamaCloud dashboard.
- **Supabase:** project dashboard → usage (free tier has row / storage limits).

### Backups (important — nothing here is backed up automatically)

- **Database:** Supabase free tier has **no automatic backups**. Take a manual dump
  periodically, e.g. from any machine with `pg_dump`:
  `pg_dump "<DIRECT_URL from apps/gateway/.env>" > backup_$(date +%F).sql`
  Store it somewhere off this machine. (Upgrading to Supabase Pro adds daily backups.)
- **Uploaded PDFs:** copy `/home/mohan/reliantV2/reliant-project/uploads` somewhere
  safe on a schedule (another disk, or cloud storage).

---

## 6. `deploy-backend.sh`

A helper script in the repo root. Run it on the server after pushing backend changes:

```bash
cd /home/mohan/reliantV2/reliant-project
./deploy-backend.sh
```

It does: `git pull` → `pnpm install` → `prisma generate` → build frontend fallback →
`sudo systemctl restart docuextract` → health check. It will ask for your password
at the restart step.

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Site loads, but **login/upload fails**; browser console shows a **CORS error** | `CORS_ORIGIN` in `apps/gateway/.env` doesn't exactly match `https://reliants.netlify.app` | Fix the value, `sudo systemctl restart docuextract` |
| Site loads, API calls go to `https://reliants.netlify.app/api/...` and 404 | `VITE_API_URL` wasn't set when Netlify built | Set it in Netlify, trigger a redeploy |
| **Whole site is down** (Netlify URL won't load) | Netlify build failed on the last push | Netlify → Deploys → read the failed log; fix; push again. Or publish the previous good deploy. |
| Site loads but **every API call fails / times out** | Backend service down, or tunnel down | `systemctl is-active docuextract`; `tailscale funnel status`; restart whichever is down |
| `https://mohan-dev.taila51659.ts.net/health` fails but `localhost:3000/health` works | Tunnel is down | `sudo tailscale funnel --bg 3000` |
| Both health checks fail | Backend service is down | `journalctl -u docuextract -n 50 --no-pager`, then `sudo systemctl restart docuextract` |
| Backend won't start after a code change | Build/type error, or a missing env var | Check `journalctl -u docuextract -n 50`. Common: `JWT_SECRET` missing, or `apps/frontend/dist` doesn't exist (`pnpm --filter frontend build`) |
| Backend won't start after editing `.env` | Syntax error in `.env`, or a value with an unescaped special character | Check the file; `journalctl -u docuextract -n 50` |
| Netlify build fails: `secret detected in build output` | `SECRETS_SCAN_OMIT_KEYS` missing from `netlify.toml` | It's already there; confirm it wasn't removed |
| Netlify build fails on `pnpm` version | `packageManager` field removed from `package.json` | Restore `"packageManager": "pnpm@11.15.1"` |
| Uploaded PDFs 404 on the review screen | The file is missing from `uploads/` (deleted, or lost on a machine move) | Nothing to recover; re-upload the document |
| Jobs stuck at "queued" / "extracting" | Backend was restarted mid-job (it should auto-resume), or LlamaCloud errored | Check `journalctl -u docuextract -f` while it runs; retry the job from the UI |
| Disk full | `uploads/` grew too large | `df -h /`; archive/delete old files in `uploads/` |

To read backend logs while reproducing a problem:
`journalctl -u docuextract -f` in one terminal, then trigger the action in the browser.

---

## 8. Reference — everything in one place

| Thing | Value |
| --- | --- |
| Repo | https://github.com/Claude-Shannon-Paper-to-pixels/reliant-project |
| Deploy branch | `main` |
| Project path on server | `/home/mohan/reliantV2/reliant-project` |
| Backend service name | `docuextract` |
| Backend unit file | `/etc/systemd/system/docuextract.service` |
| Backend env file | `/home/mohan/reliantV2/reliant-project/apps/gateway/.env` |
| Backend port (internal) | `3000` |
| Backend start command | `pnpm run start:prod` (= `tsx src/index.ts`) |
| Public backend URL | https://mohan-dev.taila51659.ts.net |
| API base (what the frontend calls) | https://mohan-dev.taila51659.ts.net/api |
| Frontend site | https://reliants.netlify.app |
| Netlify build command | `pnpm --filter frontend build` |
| Netlify publish dir | `apps/frontend/dist` |
| Netlify env var | `VITE_API_URL = https://mohan-dev.taila51659.ts.net/api` |
| Uploads folder | `/home/mohan/reliantV2/reliant-project/uploads` |
| Database | Supabase (connection strings in `apps/gateway/.env`) |
| API docs (Swagger) | https://mohan-dev.taila51659.ts.net/docs |
| Health endpoint | `/health` |

---

## 9. Known limitations of this setup

Be aware of these; none are bugs, they're consequences of hosting the backend on
this machine for free.

- **The backend is only up while this machine is on and its internet works.** No
  redundancy, no uptime guarantee. Fine for a demo / internal use; not for
  customers who need 24/7.
- **Single instance only.** The job queue lives in the process's memory. Never run
  two copies of the backend. To handle more load, make this machine bigger — don't
  scale out.
- **Uploads and DB backups are manual** (see §5).
- **No database migrations yet.** Schema changes use `db push`, which can lose data
  on destructive changes. Setting up `prisma migrate` is the recommended next step.
- **No automated tests / CI.** A broken push to `main` will fail the Netlify build
  (frontend) but won't be caught before then. Backend only updates when you run the
  deploy, so a bad commit can't take the backend down on its own — but do check
  `systemctl status docuextract` after every `./deploy-backend.sh`.
- **The tunnel URL (`mohan-dev.taila51659.ts.net`) is tied to Tailscale.** If you
  ever move off it, you must update `VITE_API_URL` on Netlify (and redeploy) and
  `CORS_ORIGIN` on the backend.

---

## 10. Moving the backend somewhere better later

Nothing about the frontend changes. To move the backend to a real host (Render, a
VPS, Oracle Cloud Free, etc.):

1. Stand up the backend there with the same `apps/gateway/.env` values.
2. Point that host at the same Supabase database.
3. Move file storage (either copy the `uploads/` folder, or switch the code to
   Supabase Storage first).
4. Update Netlify's `VITE_API_URL` to the new backend URL → redeploy the frontend.
5. Update `CORS_ORIGIN` on the new backend to `https://reliants.netlify.app`.
6. Turn off the tunnel here: `sudo tailscale funnel --https=443 off`, and
   `sudo systemctl disable --now docuextract`.
