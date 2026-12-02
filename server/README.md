# SANDIG Server

Express + TypeScript + Prisma backend for the SANDIG PWD welfare system.

## Prerequisites

- Node.js 20+
- XAMPP (MySQL/MariaDB 10.4+)

## Getting started

```bash
# 1. Start MySQL from the XAMPP Control Panel, then create the database
"C:/xampp/mysql/bin/mysql.exe" -u root -e \
  "CREATE DATABASE IF NOT EXISTS sandig CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

# 2. Configure
cp .env.example .env      # then fill in DATABASE_URL, JWT_SECRET and the
                          # SEED_* passwords (the seed has no defaults)

# 3. Install, create the schema, load demo data
npm install
npx prisma db push
npm run seed

# 4. Run
npm run dev               # http://localhost:3000
```

XAMPP's `root` account has no password by default, which is why `DATABASE_URL`
is `mysql://root@localhost:3306/sandig`. Set a password before any deployment.

### Importing the database instead

`prisma/sandig.sql` is a full `mysqldump` (structure + seed data) for import via
phpMyAdmin or the CLI, for when you want the database without running Node:

```bash
"C:/xampp/mysql/bin/mysql.exe" -u root < prisma/sandig.sql
```

Regenerate it after schema or seed changes:

```bash
"C:/xampp/mysql/bin/mysqldump.exe" -u root --databases sandig \
  --add-drop-database --default-character-set=utf8mb4 --result-file=prisma/sandig.sql
```

`schema.prisma` remains the source of truth — the dump is an export of it, not a
replacement. Avoid editing tables by hand in phpMyAdmin, or the database and the
Prisma client will drift apart.

The frontend (`npm run dev` in the repo root) proxies `/api` to this server, so
run both together and browse to <http://localhost:5173>.

### Applying the role-based access migration

A database created before the three-role model needs
`prisma/sql/001_role_based_access.sql` applied once:

```bash
"C:/xampp/mysql/bin/mysql.exe" -u root sandig < prisma/sql/001_role_based_access.sql
```

`npx prisma db push` reaches the same end state on a **fresh** database, but on
an existing one it would drop and recreate `system_users.role`, losing the
Administrator's role. The SQL file converts the old free-text role title to
`administrator` explicitly and backfills existing referrals to `Referred`.

### Demo credentials

The seed script has **no hardcoded passwords**. Every one is read from
`server/.env`, so no working credential is committed to the repository:

| Role          | Username      | Password source               |
| ------------- | ------------- | ----------------------------- |
| Super Admin   | `superadmin`  | `SEED_SUPER_ADMIN_PASSWORD`   |
| Administrator | `coordinator` | `SEED_ADMIN_PASSWORD`         |
| BHW           | `bhw`         | `SEED_BHW_PASSWORD`           |

`SEED_SUPER_ADMIN_PASSWORD` is required. The other two are optional: setting
both also creates the demo Administrator and BHW accounts and the demo case
data that depends on them (referrals seeded in every workflow state, for the
alpha test). With them unset you get a clean install — one Super Admin, and
every other account created through User Management, which is the intended
production path.

Usernames can be overridden with `SEED_*_USERNAME`. Seed data only; change the
passwords before any real deployment.

## Architecture

Three layers, matching manuscript Section 4.4.6:

```
React frontend (:5173)  ->  Express API (:3000)  ->  MySQL/MariaDB (:3306)
                                    |
                                    +-----------> FastAPI Random Forest (:8000)
```

The AI service is reachable **only** from Express — it is never exposed to the
browser, preserving the AI Processing Layer boundary.

## Design notes

### Enum mapping

Several frontend union members contain spaces (`"Low Risk"`, `"In Progress"`,
`"Chronic Illness"`), which are not legal Prisma enum identifiers. Each value is
declared PascalCase and `@map`-ed to the exact frontend string, so MySQL stores
the literal the frontend expects. `src/codecs.ts` translates at the API
boundary — every value the API emits or accepts passes through it, so a
malformed string is rejected at the edge rather than reaching the database.

### Risk indicators: six columns, not a JSON blob

The six scoring indicators are stored as six discrete boolean columns on
`assessments` rather than a single JSON field. The set is fixed and closed, and
the FR-19 "common health concerns" aggregate becomes a plain `COUNT` per column
instead of JSON extraction. This is both simpler and faster here.

### One source of truth for a score

`at_risk_cases` holds only case-management state (flag reason, follow-up status,
open/reviewed/closed). The risk numbers live on `assessments` and are read
through the relation, so a score is never duplicated and cannot drift. The API
composes the frontend's `AtRiskCase` shape by joining the two.

### Rule-based scoring

`src/riskEngine.ts` is authoritative (FR-07). Per manuscript Section 1.2:

```
Health Risk Score = (Unresolved Health Need   x 2)
                  + (Pending Referral         x 2)
                  + (Missed Checkup           x 2)
                  + (Medication Concern       x 2)
                  + (Treatment/Therapy Need   x 2)
                  + (Urgent Medical Condition x 4)     max 14
```

Tiers: Low 0–4 · Moderate 5–8 · High 9+. The frontend keeps an identical live
preview for UX, but the stored score always comes from here.

### Audit logging (FR-22)

`src/middleware/audit.ts` runs in front of the whole API rather than per route,
so any route added later is covered automatically. It records every
state-changing request plus authentication and report generation. Reads are not
logged. An audit write failure is logged to stderr but never fails the request
it describes.

### Database driver: adapter, not the native engine

`src/prisma.ts` routes queries through `@prisma/adapter-mariadb` (a Prisma
driver adapter over the pure-JavaScript `mariadb` driver) instead of Prisma's
default native query engine.

The default engine ships as an **unsigned native addon**
(`query_engine-windows.dll.node`). On a machine with Windows Smart App Control
enforced, loading it fails with *"An Application Control policy has blocked this
file"* and every query dies — the server starts, binds the port, then 500s on
first contact with the database. The adapter has no native binary, so it runs
inside that policy. It also speaks to MariaDB directly, which is what XAMPP
actually ships.

`DATABASE_URL` remains the single source of connection truth; `prisma.ts` parses
it because the adapter takes discrete options rather than a URL.

Two consequences worth knowing:

- `prisma generate` works, but `prisma migrate` / `prisma db push` still need
  the **schema** engine, which is a separate native binary and is blocked by the
  same policy. That is why schema changes go through
  `prisma/sql/*.sql` applied with `mysql.exe` (signed, unaffected). Keep
  `schema.prisma` and the SQL in step by hand.
- This requires Prisma >= 6.11, when `@prisma/adapter-mariadb` was first
  published. The project is pinned to 6.19.3.

### Authentication and roles

Three roles, superseding the single-Administrator model of Section 1.5 / FR-23
(the panel judged a single-user system too heavy a workload for one
coordinator):

| Role            | Can                                                            | Cannot                                  |
| --------------- | -------------------------------------------------------------- | --------------------------------------- |
| `super_admin`   | Manage accounts, read the audit log                            | Any case work: profiles, assessments, referrals |
| `administrator` | Review referrals (approve / return), manage PWD records, track | Author a referral, manage accounts      |
| `bhw`           | Record assessments, draft / submit / revise referrals          | Approve, delete records, manage accounts |

bcrypt password hashes, JWT in an httpOnly cookie. Login failures return a
uniform message so the form cannot be used to enumerate usernames, and an
inactive account is refused at the door.

`requireAuth` re-reads the account from the database on every request rather
than trusting the token's claims. Tokens live eight hours, so without this a
deactivation or role change would not take effect until the session happened to
expire. `requireRole(...roles)` is layered on top, applied at the router mount
where a whole module belongs to a role and inside the router where individual
verbs differ.

### Referral approval workflow

```
Draft --submit--> Submitted --approve--> Approved --refer--> Referred
                      |                                         |
                      +--return(+remarks)--> Returned           v
                                                 |      downstream tracking
                                                 +--submit--+   (Pending, Received, …)
```

Only the BHW may `submit`; only the Administrator may `approve`, `return` or
`refer`. Returning requires remarks. The transition table in
`src/routes/referrals.routes.ts` is authoritative — a client cannot invent a
move by posting a status string. Illegal attempts are refused as **403** when
the role may never make that move, and **409** when the move is legal for the
role but not from the referral's current state.

`workflowStatus` is deliberately a **separate column** from `status`.
`status` remains the FR-13/FR-14 downstream tracking vocabulary (Pending,
Received, In Progress, …), which only becomes meaningful once a referral has
actually been referred. Collapsing the two would have destroyed FR-13/FR-14.

### Rate limiting

API requests are limited to 100 per IP address per 15-minute window. Login
requests have a stricter limit of 5 per IP address per 15-minute window. Both
limits return HTTP 429 with a JSON error message and standard `RateLimit-*`
headers; the `/api/health` probe is exempt from the general API limit.

The default in-memory store is suitable for a single server process. Deployments
with multiple server instances should use a shared rate-limit store so requests
are counted consistently across instances.

## Scripts

| Script                | Purpose                              |
| --------------------- | ------------------------------------ |
| `npm run dev`         | Watch mode on :3000                  |
| `npm run build`       | Compile to `dist/`                   |
| `npm start`           | Run the compiled build               |
| `npm run typecheck`   | Types only, no emit                  |
| `npm run seed`        | Reset and reload demo data           |
| `npx prisma db push`  | Sync schema without a migration file |
| `npx prisma studio`   | Browse the database                  |
