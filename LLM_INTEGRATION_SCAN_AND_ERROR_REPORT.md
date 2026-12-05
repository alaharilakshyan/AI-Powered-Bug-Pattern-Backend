# BugGraph `LLM-part` Merge, Integration & Detailed Scan Report

**Target Branch:** `integration/final-submission`  
**Merged Source Branch:** `origin/LLM-part` (`ea34d66`, `c7b66d0`) -> Merge Commit `a5747ef`  
**Scan Date:** 2026-12-05  

---

## 1. Branch Import & Connection Summary

1. **Git Merge Completed:**
   - Merged `origin/LLM-part` into `integration/final-submission` (`a5747ef`).
   - Resolved `.gitignore` merge conflict cleanly by preserving database/IDE exclusions (`backend/data/*.db`, `.vscode/`) alongside `.env`, `.venv/`, `__pycache__/`, and archive ignores.
   - Legacy root `details.txt` and `offline llm.py` were removed cleanly as part of `origin/LLM-part` (`ea34d66`), superseded by the `LLM/` microservice directory.

2. **Connected Node.js Workstation (`src/ui/`) <-> Python FastAPI Microservice (`LLM/api.py`):**
   - **[src/ui/server.js](file:///c:/VOLUME%20D/AI-Powered-Bug-Pattern-Backend/src/ui/server.js):**
     - Added `llmServiceUrl: process.env.LLM_ENGINE_URL || 'http://127.0.0.1:8000'` to `workstationConfig`.
     - Updated `discoverLocalModels()` and `POST /api/llm/test` to inspect `${llmServiceUrl}/health` and report RAG cache counts, active model, and Neo4j status.
     - Added `llm_service` provider execution in `runInference()` calling `POST ${llmServiceUrl}/analyze` (and converting `tree_nodes` via `formatLlmTreeToAscii()`).
     - Added resilient **RAG + Heuristic Fusion Fallback**: if `LLM/api.py` is online while local Ollama (`11434`) is offline, retrieved Stack Overflow RAG evidence is fused with `runHeuristicDiagnosis` (`provider: 'llm_rag_fallback'`) instead of dead-ending on an offline-Ollama error.
     - Added bridge routes: `GET /api/llm/health`, `POST /api/llm/analyze`, `POST /api/llm/chat`, `GET /api/llm/reports`.
   - **[src/ui/public/index.html](file:///c:/VOLUME%20D/AI-Powered-Bug-Pattern-Backend/src/ui/public/index.html) & [src/ui/public/app.js](file:///c:/VOLUME%20D/AI-Powered-Bug-Pattern-Backend/src/ui/public/app.js):**
     - Added the **LLM + RAG Engine (`127.0.0.1:8000 (FastAPI)`)** provider option to the Pro Dock selector and updated `checkInitialStatus()` / `scanModels()` to surface live FastAPI/RAG status.
   - **[tests/llm_bridge.test.js](file:///c:/VOLUME%20D/AI-Powered-Bug-Pattern-Backend/tests/llm_bridge.test.js):**
     - Added automated integration coverage for `/api/llm/health`, `/api/llm/test`, `/api/llm/chat`, `/api/command` with `provider: 'llm_service'`, and RAG+heuristic fallback when Ollama is offline.

---

## 2. Detailed Scan Results — What Is Working

| Subsystem / Check | Status | Observed Output / Evidence |
|---|---|---|
| **Python Environment (`LLM/.venv`)** | **Working** | Created isolated venv and installed `fastapi 0.165.2`, `uvicorn 0.55.0`, `requests 2.34.2`, `neo4j 6.4.1`, `python-dotenv 1.2.4`, `pydantic 2.14.4`. |
| **Python Syntax Check (`py_compile`)** | **Working** | `LLM/api.py`, `LLM/offline_llm.py`, and `LLM/rag_retriever.py` compile with zero syntax errors. |
| **FastAPI Startup (`uvicorn api:app --app-dir LLM`)** | **Working** | Started cleanly on `http://127.0.0.1:8000`; printed `[RAG READY] Cached 179 questions and 5786 answers in RAM.` |
| **FastAPI Health (`GET /health`)** | **Working** | `200 OK` -> `status: "ok"`, `model: "qwen2.5-coder:3b"`, `rag_questions_cached: 179`, `rag_answers_cached: 5786`. |
| **RAG Retriever (`LLM/rag_retriever.py`)** | **Working** | Matches React Router `Switch` error (`found: true`, returns accepted v6 `Routes` migration answer). |
| **FastAPI Input Validation (`POST /analyze`, `/chat`)** | **Working** | Empty `error_log` or `message` cleanly returns `400 Bad Request`. |
| **Node.js Automated Test Suite (`npm test`)** | **31 / 31 Passing** | All 30 existing tests + 1 new `LLM Service Bridge` suite pass in `557.44ms`. |
| **Node <-> FastAPI Bridge (`127.0.0.1:4567` <-> `8000`)** | **Working** | Verified live: `/api/llm/health` (`200`), `/api/llm/models` (`200`), `/api/llm/test` (`200`), `/api/command` (`200` with `llm_rag_fallback`), `/api/llm/analyze` (`200`), `/api/llm/chat` (`200`). |

---

## 3. Logged Errors, Warnings & Integration Issues Found During Scan

### Error Log #1 — Ollama Daemon Not Running on `127.0.0.1:11434` (Runtime Inference Blocked)
- **Where Observed:** `LLM/offline_llm.py` (`analyze_bug`, `chat_completion`), `LLM/api.py` (`POST /analyze`, `POST /chat`), and `src/ui/server.js`.
- **Logged Output:**
  - Direct Ollama call: `[Ollama Fallback] Failed: connect ECONNREFUSED 127.0.0.1:11434. Reverting to local heuristic.`
  - `LLM/api.py` `/analyze`: `bug_type: "Ollama Service Offline"`, `root_cause: "Cannot establish connection to http://127.0.0.1:11434."`
  - `LLM/api.py` `/chat`: `"⚠️ **Ollama Service Offline**: Could not connect to http://127.0.0.1:11434. Please ensure Ollama is running on your machine."`
- **Impact:** Generative LLM reasoning (`qwen2.5-coder:3b`) cannot execute on this host until Ollama is installed and running (`ollama serve` + `ollama pull qwen2.5-coder:3b`). Node.js bridge mitigates this via `llm_rag_fallback`.

### Error Log #2 — Neo4j AuraDB Unconfigured (`503 Service Unavailable` on `/reports`)
- **Where Observed:** `LLM/api.py` (`GET /reports`, `GET /reports/{report_id}`, `save_tree_to_neo4j`) and `GET http://127.0.0.1:4567/api/llm/reports`.
- **Logged Output:**
  - Uvicorn log: `GET /reports?limit=20 HTTP/1.1 503 Service Unavailable`
  - JSON error: `{"error": "Neo4j is not configured or cannot be reached. Check NEO4J_URI and NEO4J_PASSWORD."}`
  - `/analyze` field: `"neo4j": {"saved": false, "detail": "Skipped (NEO4J_URI / NEO4J_PASSWORD not configured)"}`
- **Impact:** Report persistence and retrieval endpoints (`/reports`) return `503` until `LLM/.env` is populated from `LLM/environment_template.md`.

### Error Log #3 — False-Positive RAG Match on Language Keywords (`LLM/api.py` & `LLM/rag_retriever.py`)
- **Where Observed:** Live probe `POST /api/llm/analyze` with `{"error_log": "KeyError user python"}`.
- **Logged Output:**
  - `LLM/api.py` returned `rag.found: true`, `summary: "What does the \"yield\" keyword do in Python?"`.
- **Root Cause:** In `InMemoryRAG.search()` (`LLM/api.py:89`) and `search_local_database()` (`LLM/rag_retriever.py:75`), score is computed as `(len(query_tokens & title_tokens) * 2) + len(query_tokens & tag_tokens)` with threshold `best_score < 2`. Because language names like `python`, `java`, or `javascript` appear in **both** a question's `title` (`+2`) and `tags` (`+1`), any error containing just the language word scores `3 >= 2` and matches an unrelated question.
- **Recommended Fix:** Exclude language-only tokens from counting toward the minimum threshold (or raise threshold / match language as a filter after at least one non-language error token matches, as done in `src/data/stackoverflow/searchEngine.js`).

### Error Log #4 — `LLM/api.py` Import Path Restriction When Launched from Repo Root
- **Where Observed:** `LLM/api.py` lines `14-15` (`import offline_llm`, `from rag_retriever import ...`).
- **Issue:** Running `python -m uvicorn LLM.api:app` from the repository root fails with `ModuleNotFoundError: No module named 'offline_llm'` unless `--app-dir LLM` is passed or `cd LLM` is run first.

### Error Log #5 — Spring Boot `backend/` Cannot Build/Run on Host & Missing `GEMINI_API_KEY`
- **Where Observed:** `backend/` (`mvnw.cmd test`).
- **Logged Output:** `The JAVA_HOME environment variable is not defined correctly, this environment variable is needed to run this program.`
- **Additional Issue:** `backend/src/main/resources/application.properties` still holds placeholder `gemini.api.key=YOUR_API_GEMINI_KEY_HERE` and `backend/` has no direct connector calling `LLM/api.py` (`127.0.0.1:8000`).

### Error Log #6 — Legacy Node.js `tests/` Sandbox `EPERM`
- **Where Observed:** Running `npm test` inside the restricted OS sandbox fails on `conf` (`C:\Users\alaha\AppData\Roaming\buggraph-nodejs\Config\config.json` `EPERM`), whereas running outside the sandbox passes **31 / 31 tests**.

---

## 4. Active Local Services & Test Summary

- **Node.js Workstation HUD & API:** Running at `http://127.0.0.1:4567` (with new **LLM + RAG Engine** provider card and `/api/llm/*` routes).
- **Python LLM + RAG FastAPI Service:** Running at `http://127.0.0.1:8000` (`179` RAG questions, `5,786` answers cached in RAM).
- **Automated Test Suite (`npm test`):** **31 passed / 0 failed**.
