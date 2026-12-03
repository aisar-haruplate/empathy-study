# Empathy Study — Qualitative Nutrition Research Studio

**HaruPlate Malaysia (`Pealet Sdn. Bhd.`)** — *"family habits, decoded into better food"*

A unified TypeScript + Node/Express qualitative research platform covering the 4-step ADKOTM workflow:
1. **Transcribe:** Multilingual audio/document intake (Google Drive, Shared Drives, local files)
2. **Clean Text:** 6-step conversational text cleaning & English translation
3. **Decode Themes:** Human-in-the-loop ADKOTM qualitative coding, dimension-specific charts, and traceable audit drawers
4. **Cross-Analysis:** Multi-formula scoring models, Score-Driver Attribution breakdowns, AI Copilot RAG assistant, and `Sheets (.xlsx)` / `Word (.docx)` / `PDF` dossier exports

---

## Architecture

- **Frontend:** React 19 + Vite + Tailwind CSS v4 (`src/`)
- **Backend API:** Modular Express + TypeScript server (`server.ts`, `server/lib/geminiClient.ts`, `server/routes/*`) sharing `src/lib/*` and `src/types.ts` directly with zero schema drift. `GEMINI_API_KEY` stays strictly server-side.

```text
server.ts                     # Express entry point, health/maps routes, Vite dev / dist static
server/
  lib/geminiClient.ts         # Centralized GoogleGenAI client, 429 cooldowns & JSON fallback
  routes/
    transcribe.ts             # POST /api/transcribe/audio, /api/transcribe/text
    clean.ts                  # POST /api/clean-data, /api/translate-english
    decode.ts                 # POST /api/decode/adkotm, /api/copilot/*
    crossAnalysis.ts          # POST /api/cross-analysis/*, /api/analytics/empathy-summary
    copilot.ts                # POST /api/ai-assistant/embed, /api/ai-assistant/chat
```

---

## Local Development

**Prerequisites:** Node.js 20+

```bash
npm install
# Add GEMINI_API_KEY=... (and optional GOOGLE_MAPS_API_KEY=...) to .env
npm run dev
```

The unified dev server runs on `http://localhost:3000` (mounting Vite HMR middleware alongside all `/api/*` endpoints).

---

## Production Build & Run

```bash
npm run build
npm run start
```

---

## Docker / Google Cloud Run Deployment

Build and run as a single container serving both the Vite production bundle and the Express API on port `3000` (or `process.env.PORT`):

```bash
docker build -t empathy-study .
docker run -p 3000:3000 -e GEMINI_API_KEY="your-key" empathy-study
```

Or deploy directly to Google Cloud Run:

```bash
gcloud run deploy empathy-study \
  --source . \
  --region asia-southeast1 \
  --set-env-vars GEMINI_API_KEY="your-key"
```
