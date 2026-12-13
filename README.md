# NexusOS — Business Digital Twin & Decision Intelligence Platform

NexusOS is a full-stack enterprise decision intelligence platform that connects **Finance, Inventory, Customer, and Operations** data inside workspace-isolated tenants with deterministic modeling, statistical risk detection, an interactive Business Digital Twin, an evidence-backed Knowledge Graph, human-gated Workflow Automation, Decision Memory, and specialized Gemini AI agents.

## Core Capabilities

- **Executive & Multi-Company Portfolio Intelligence**: Consolidated multi-currency KPI rollups with documented FX rates, automatic exclusion of incompatible reporting periods, and per-employee normalization.
- **Data Center & Intelligent Connectors**: Schema-validated CSV and Excel (`.xlsx`) ingestion across 8 core datasets, AI PDF invoice extraction with human review, atomic batch rollback, SSRF-hardened Generic REST API sync, HMAC-SHA256 webhook ingestion with replay deduplication, and an AES-256-GCM server credential vault.
- **Four Domain Intelligence Hubs**: Dedicated Finance, Inventory, Customer, and Operations analytics paired with embedded specialist AI panels.
- **Business Digital Twin & Enterprise Knowledge Graph**: Multi-tier dependency mapping separating proven structural relationships from correlation hypotheses, multi-hop revenue impact analysis, document fact extraction, fuzzy entity deduplication, and temporal contradiction resolution.
- **Predictive Risk Engine & Deterministic What-If Simulator**: Z-score, IQR Tukey fences, EWMA, and OLS trend detection with transparent 0–100 risk scoring; 15-lever deterministic financial/operational scenario simulator and statistical baseline forecasting (Moving Average, OLS Trend, 12-Month Seasonal).
- **Autonomous Workflow Builder & AI / Voice Command Center**: Visual DAG automation with cycle detection, mandatory upstream human approval gates for sensitive actions, idempotency keys, kill switch, 5 specialized Gemini agents on 14 read-only backend tools, and hands-free executive voice intelligence.
- **Decision Memory, Reporting & Governance**: Immutable baseline decision snapshots, expected-vs-actual outcome tracking, institutional lesson extraction, formula-safe CSV and PDF (`jsPDF`) management exports, append-only audit logs, unified Business Event Bus, and 5-tier workspace RBAC (`OWNER`, `ADMIN`, `ANALYST`, `OPERATIONS_MANAGER`, `VIEWER`).

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS 4, Recharts, Lucide React, jsPDF
- **Backend**: Node.js (v22+), Express 4, TypeScript (`tsx` in dev, native Node TS execution in production)
- **Database & Auth**: Firebase Authentication (Google OAuth) & Cloud Firestore with strict security rules
- **AI**: Google GenAI SDK (`@google/genai`)

## Prerequisites

- **Node.js** `22.6+` (tested on Node `26.x`) and **npm**
- A configured Firebase project (`firebase-applet-config.json` + deployed `firestore.rules` & `firestore.indexes.json`)
- A **Gemini API key** (`GEMINI_API_KEY`) for AI features

## Local Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and populate your secrets:
   ```bash
   cp .env.example .env
   ```
   Key variables:
   - `GEMINI_API_KEY` — Required for AI Agents, Voice, PDF extraction, and AI assistants.
   - `GEMINI_MODEL` — Server-side Gemini model identifier (e.g., `gemini-2.5-flash` or your configured model).
   - `CONNECTOR_VAULT_KEY` — Strong 64-character hex secret for server-side AES-256-GCM encryption of connector credentials (required in stateless/production deployments).
   - `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` — Optional, only required for the Google Sheets connector.

3. **Run in development mode**
   ```bash
   npm run dev
   ```
   Opens on `http://localhost:3000`.

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Express + Vite middleware dev server (`tsx server.ts`) |
| `npm run build` | Build production frontend bundle to `dist/` |
| `npm start` | Start production server (`NODE_ENV=production node server.ts`) |
| `npm run lint` | Run strict TypeScript check (`tsc --noEmit`) |
| `npx eslint .` | Lint Firestore security rules (`firestore.rules`) |
| `npm test` | Run all 14 automated engine, security, and live HTTP test suites |

## Production Deployment Notes

1. Run `npm run build` to generate `dist/`.
2. Set `NODE_ENV=production`, `GEMINI_API_KEY`, `GEMINI_MODEL`, and `CONNECTOR_VAULT_KEY` in your hosting environment.
3. Start the service with `npm start` (binds to `0.0.0.0:${PORT || 3000}` and exposes `GET /api/health`).
4. Add your deployed domain hostname in **Firebase Console → Authentication → Settings → Authorized domains** for Google Sign-In.

