# BugGraph Local Debugging & Chat API

FastAPI microservice combining an in-memory StackOverflow RAG retriever, local LLM analysis and multi-turn chat via Ollama (`qwen2.5-coder:3b`), and Neo4j AuraDB graph persistence.

## Prerequisites
1. **Python 3.10+** (tested on Python 3.12 / 3.14)
2. **Ollama** installed locally with the coder model:
   ```bash
   ollama pull qwen2.5-coder:3b
   ```

## Quick Setup
```bash
# 1. Install Python dependencies
pip install -r python_dependencies.txt

# 2. Configure Neo4j environment (optional for local testing)
copy environment_template.md .env
# Then open .env and fill in your Neo4j AuraDB credentials

# 3. Start the API server with your installed Python environment:
python -m uvicorn api:app --host 0.0.0.0 --port 8000 --reload
```

- **Base URL:** `http://127.0.0.1:8000`
- **Interactive Swagger Docs:** `http://127.0.0.1:8000/docs`

---

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Returns server status, model name, cached RAG counts, and Neo4j connection status |
| `POST` | `/chat` | Conversational multi-turn chat with conversation history and optional SSE token streaming |
| `POST` | `/analyze` | Runs RAG + local LLM analysis, returns structured fix + `tree_nodes`, and saves to Neo4j |
| `GET` | `/reports?limit=20` | Lists saved `BugReport` summaries from Neo4j (newest first, max `limit=100`) |
| `GET` | `/reports/{report_id}` | Fetches a full saved report and reconstructs its `tree_nodes` graph |

---

## Request & Response Reference

### 1. `POST /chat` (Conversational Debugging & Chatbot UI)

**Request Body (`application/json`):**
```json
{
  "message": "Why is 'Switch' not exported from react-router-dom?",
  "history": [
    { "role": "user", "content": "I am upgrading my React application." },
    { "role": "assistant", "content": "Great, what issues are you seeing?" }
  ],
  "stream": false,
  "use_rag": true
}
```

**Response (`200 OK`):**
```json
{
  "reply": "In React Router v6, `<Switch>` was deprecated and replaced with `<Routes>`...",
  "model": "qwen2.5-coder:3b",
  "rag": {
    "found": true,
    "summary": "Attempted import error: 'Switch' is not exported from 'react-router-dom'"
  }
}
```
*Note: Set `"stream": true` to receive real-time token events via Server-Sent Events (SSE).*

---

### 2. `POST /analyze` (Structured Diagnosis & Graph Export)

**Request Body (`application/json`):**
```json
{
  "error_log": "Attempted import error: 'Switch' is not exported from 'react-router-dom'.",
  "code_snippet": "import { BrowserRouter as Router, Switch, Route } from 'react-router-dom';",
  "environment": "React / JavaScript",
  "use_rag": true,
  "save_to_neo4j": true
}
```

**Response (`200 OK`):**
```json
{
  "report_id": "51e8d785-efb2-4681-be90-01cb460e9b97",
  "model": "qwen2.5-coder:3b",
  "rag": {
    "found": true,
    "summary": "Attempted import error: 'Switch' is not exported from 'react-router-dom'",
    "past_solution": "In react-router-dom v6, \"Switch\" is replaced by \"Routes\"..."
  },
  "error_category": "Build/Compile",
  "bug_type": "Import Error",
  "root_cause": "The import statement for 'Switch' from 'react-router-dom' is incorrect.",
  "plain_explanation": "The 'Switch' component was removed in react-router-dom v6...",
  "code_patch": "import { Routes, Route } from 'react-router-dom';",
  "tree_nodes": [
    { "id": "root", "label": "Root Cause: ...", "parent": null },
    { "id": "impact", "label": "Symptom / Broken Script / Location: ...", "parent": "root" },
    { "id": "fix", "label": "Resolution: ...", "parent": "impact" }
  ],
  "neo4j": {
    "saved": true,
    "detail": "Stored 3 tree nodes in Neo4j (YOUR_DATABASE)"
  }
}
```
