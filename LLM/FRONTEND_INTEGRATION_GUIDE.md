# BugGraph Frontend Integration Guide (For Team Chat & UI)

This guide is for the frontend developer connecting their chat tool or web UI to the BugGraph AI Local Microservice.

- **Base URL (Running locally on this laptop):** `http://127.0.0.1:8000`
- **Base URL (If connecting to a teammate's laptop over Wi-Fi):** `http://<TEAMMATE_IP>:8000` (e.g. `http://192.168.1.50:8000`)
- **Interactive Swagger Docs:** `http://127.0.0.1:8000/docs`
- **CORS:** Enabled for all origins (`*`), so React, Vite, Next.js, and Electron can call it directly from any machine without proxy or CORS issues.

> **Tip for Frontend Dev:** Define your base URL:
> ```javascript
> const API_BASE = "http://127.0.0.1:8000"; // Use 127.0.0.1 if running backend on your machine, or the host IP if remote
> ```

---

## 1. Quick Health Check (Status Indicator)

Use this endpoint on initial app load or to show a green/red connection dot in your UI.

```javascript
export async function checkBackendHealth() {
  const res = await fetch("http://127.0.0.1:8000/health");
  return res.json();
}
```

**Response (`200 OK`):**
```json
{
  "status": "ok",
  "model": "qwen2.5-coder:3b",
  "rag_questions_cached": 179,
  "rag_answers_cached": 5786,
  "neo4j_configured": true,
  "neo4j_connected": true,
  "neo4j_database": "YOUR_DATABASE"
}
```

---

## 2. Conversational Chat (`POST /chat`)

Use this for your **chat window** (multi-turn conversation, debugging questions, and follow-ups).

### Option A: Standard Chat (Non-Streaming)

```javascript
/**
 * Sends a message and conversation history to BugGraph AI.
 * @param {string} currentMessage - The text the user just submitted.
 * @param {Array<{role: string, content: string}>} history - Previous messages.
 */
export async function sendChatMessage(currentMessage, history = []) {
  const response = await fetch("http://127.0.0.1:8000/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: currentMessage,
      history: history, // e.g. [{ role: 'user', content: '...' }, { role: 'assistant', content: '...' }]
      stream: false,
      use_rag: true,
    }),
  });

  if (!response.ok) {
    throw new Error(`Chat error: ${response.status}`);
  }

  const data = await response.json();
  // data.reply contains markdown formatted text
  return data.reply;
}
```

**Response (`200 OK`):**
```json
{
  "reply": "In React Router v6, `<Switch>` was replaced with `<Routes>`...",
  "model": "qwen2.5-coder:3b",
  "rag": {
    "found": true,
    "summary": "Attempted import error: 'Switch' is not exported from 'react-router-dom'"
  }
}
```

---

### Option B: Real-Time Token Streaming (Server-Sent Events)

If you want the AI response to type out word-by-word like ChatGPT, enable streaming:

```javascript
/**
 * Streams the assistant response token-by-token.
 * @param {string} currentMessage - The user input.
 * @param {Array<{role: string, content: string}>} history - Prior messages.
 * @param {(token: string) => void} onToken - Callback for each incoming word/token.
 * @param {(completeText: string) => void} onDone - Callback when streaming finishes.
 */
export async function streamChatMessage(currentMessage, history, onToken, onDone) {
  const response = await fetch("http://127.0.0.1:8000/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: currentMessage,
      history: history,
      stream: true,
      use_rag: true,
    }),
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let accumulatedText = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value, { stream: true });
    const lines = chunk.split("\n\n");

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const dataStr = line.replace("data: ", "").trim();
      
      if (dataStr === "[DONE]") {
        if (onDone) onDone(accumulatedText);
        return accumulatedText;
      }

      try {
        const parsed = JSON.parse(dataStr);
        if (parsed.token) {
          accumulatedText += parsed.token;
          if (onToken) onToken(parsed.token);
        }
      } catch (e) {
        // Ignore partial chunk decode errors
      }
    }
  }

  if (onDone) onDone(accumulatedText);
  return accumulatedText;
}
```

---

## 3. Deep Structured Diagnosis & Tree Generation (`POST /analyze`)

Use this endpoint when the user pastes a raw compiler/runtime crash log and wants a full diagnostic breakdown plus a dependency tree persisted to Neo4j.

```javascript
export async function analyzeBug({
  error_log,       // Or pass "message"
  code_snippet = "",
  environment = "General",
  save_to_neo4j = true
}) {
  const res = await fetch("http://127.0.0.1:8000/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      error_log,
      code_snippet,
      environment,
      use_rag: true,
      save_to_neo4j,
    }),
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}
```

**Response Format:**
```json
{
  "report_id": "51e8d785-efb2-4681-be90-01cb460e9b97",
  "model": "qwen2.5-coder:3b",
  "rag": {
    "found": true,
    "summary": "Attempted import error: 'Switch' is not exported from 'react-router-dom'",
    "past_solution": "In react-router-dom v6..."
  },
  "error_category": "Build/Compile",
  "bug_type": "Import Error",
  "root_cause": "The import statement for 'Switch' from 'react-router-dom' is invalid in v6.",
  "plain_explanation": "The 'Switch' component was replaced with 'Routes' in v6.",
  "code_patch": "import { Routes, Route } from 'react-router-dom';",
  "tree_nodes": [
    { "id": "root", "label": "Root Cause: Switch removed", "parent": null },
    { "id": "impact", "label": "App render fails", "parent": "root" },
    { "id": "fix", "label": "Replace with Routes", "parent": "impact" }
  ],
  "neo4j": {
    "saved": true,
    "detail": "Stored 3 tree nodes in Neo4j (YOUR_DATABASE)"
  }
}
```

### Rendering `tree_nodes` in React Flow / Graph UI:
Each element in `tree_nodes` has `{ id, label, parent }`:
* Node with `parent: null` is the **root cause**.
* Nodes with `parent: "root"` point from `parent` $\to$ `id`.
* Turn them into edges: `{ id: `${node.parent}-${node.id}`, source: node.parent, target: node.id }`.

---

## 4. History & Saved Reports from Neo4j

### Fetch Recent Reports (`GET /reports`)
```javascript
export async function getRecentReports(limit = 20) {
  const res = await fetch(`http://127.0.0.1:8000/reports?limit=${limit}`);
  return res.json();
}
```

### Fetch Report by ID (`GET /reports/{report_id}`)
```javascript
export async function getReportById(reportId) {
  const res = await fetch(`http://127.0.0.1:8000/reports/${reportId}`);
  return res.json();
}
```
