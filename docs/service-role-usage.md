# Service-role usage

Server code reaches the database as the acting user (role `authenticated` with the user's JWT
claims), so Row Level Security applies to everyone (DIRECTRICES 2.7). The Supabase service role
bypasses RLS, so it is used only for system jobs that have no acting user, and every such use is
listed here. A use that is not listed is a review failure.

| Where (file / function) | Job | Why there is no acting user | Tables touched | Added in |
| ----------------------- | --- | --------------------------- | -------------- | -------- |

No uses yet.
