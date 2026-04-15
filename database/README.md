# Database

This project now supports two database modes:

- Local fallback: SQLite in `database/ibo.db`
- Hosted/Vercel-ready: PostgreSQL via `DATABASE_URL`
- Supabase-ready: Supabase Postgres via the same `DATABASE_URL`

Files:
- `schema.sql`: SQLite schema
- `seed.sql`: SQLite seed data
- `schema.postgres.sql`: PostgreSQL schema
- `seed.postgres.sql`: PostgreSQL seed data
- `ibo.db`: Local SQLite database file
- `../supabase/migrations/`: Supabase migration files
- `../supabase/seed.sql`: Supabase seed data

How it works:
- If `DATABASE_URL` is set, the app uses hosted PostgreSQL.
- If `DATABASE_URL` is not set, the app falls back to local SQLite.

Useful commands:

```bash
npm install
npm run db:reset
sqlite3 database/ibo.db "SELECT * FROM inventory_listing;"
npm run db:migrate:hosted
npm start
```

`npm run db:reset` recreates `database/ibo.db` from the SQLite schema and seed files.

`npm run db:migrate:hosted` copies data from local `database/ibo.db` into the hosted PostgreSQL database referenced by `DATABASE_URL`.

Recommended Vercel setup:

```bash
vercel env add DATABASE_URL
DATABASE_URL="your-postgres-connection-string" npm run db:migrate:hosted
vercel deploy --prod
```

Recommended Supabase setup:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
vercel env add DATABASE_URL
DATABASE_URL="your-supabase-session-or-direct-connection-string" npm run db:migrate:hosted
vercel deploy --prod
```

Notes:
- Supabase is used here as hosted PostgreSQL, so the app server continues using SQL through `pg`.
- For Vercel, set `DATABASE_URL` to your Supabase Postgres connection string.
- The existing SQLite data can be copied into Supabase with `npm run db:migrate:hosted`.
