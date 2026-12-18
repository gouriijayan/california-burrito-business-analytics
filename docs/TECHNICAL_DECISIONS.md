# Technical decisions

Each record: context, alternatives, decision, rationale, trade-offs, verification.

## TD-01 Hosting: Render web service + Aiven MySQL
- **Context:** deployment is mandatory; the stack needs a Node runtime and a MySQL database.
- **Alternatives:** Railway (MySQL + Node in one project; usage-billed after trial), Azure
  (App Service + Azure Database for MySQL; heavier setup), Vercel/Netlify (static + serverless;
  no managed MySQL, cold-started functions).
- **Decision:** Render free web service running Express, which also serves the built React app;
  Aiven free-tier managed MySQL 8.
- **Rationale:** both have no-cost tiers, Render deploys directly from GitHub, Aiven is real MySQL 8
  with TLS. One public URL means no CORS configuration in production.
- **Trade-offs:** Render free instances sleep after ~15 minutes idle (first request after idle is
  slow); Aiven free tier has limited CPU/storage. Documented in README limitations.
- **Verification:** live URL smoke test (Phase 11).
