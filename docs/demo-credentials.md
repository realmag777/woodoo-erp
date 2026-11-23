# Demo credentials

Sign-in data of the demo users, for reviewers (DIRECTRICES 2.1). These users exist only in the
local and demo databases; they are created by the seed files (`supabase/seed*.sql`). They are not
secrets, so this file and the seed files are the only ones allow-listed in the secret scanner,
by path. Never put any other key, token or password here.

There is no self-registration: users come from the seed and from an admin.

| Role | Email | Password (where it comes from) |
| ---- | ----- | ------------------------------ |

No demo users yet: they arrive with stage 2 (auth and roles) and stage 9 (demo data), one per
role, including an admin with full rights.
