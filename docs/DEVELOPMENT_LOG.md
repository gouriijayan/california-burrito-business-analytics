# Development log

Chronological record of milestones. Times are local (IST), 2026-12-18.

## Phase 0 — Initialization
- Environment: Windows 11, 7.6 GB RAM, Node 24.14, npm 11.11, Python 3.14, MySQL 8.0 (local service), Git 2.53.
- Read the assessment document; extracted mandatory requirements, bonus items and deliverables
  into `docs/IMPLEMENTATION_PLAN.md`.
- Hosting decision: Render (web service) + Aiven (managed MySQL), both with free tiers.
- Created `.gitignore` that excludes the dataset, the assessment document, `.env` and logs.
