================================================================================
           BUGGRAPH AI: LOCAL LLM & RETRIEVAL ENGINE (TEAM INTEGRATION GUIDE)
================================================================================

Welcome to the LLM & AI Engine module for the BugGraph project.
This document is a comprehensive guide for all team members (Frontend, Backend,
and Database) explaining how this service works, what it does, what components
it contains, and how to integrate with it.

--------------------------------------------------------------------------------
1. PROJECT OVERVIEW & TEAM ROLES
--------------------------------------------------------------------------------
Our project is built by a 6-person team divided across 4 specializations:
  * 1 LLM Engineer      -> Built this local AI reasoning & RAG microservice.
  * 1 Frontend Engineer -> Built the conversational chat UI & visualization tool.
  * 2 Backend Engineers -> Build central gateways, controllers, and auth.
  * 2 Database Team     -> Manage the Neo4j AuraDB graph database schema.

This repository/folder contains the complete AI core:
  - Local LLM inference engine via Ollama (`qwen2.5-coder:3b`).
  - In-memory Retrieval-Augmented Generation (RAG) using StackOverflow data.
  - Neo4j graph persistence writer and reader.
  - REST & Streaming API built with FastAPI on port 8000.

--------------------------------------------------------------------------------
2. WHAT DOES THIS SERVICE DO?
--------------------------------------------------------------------------------
1. Conversational Chatting:
   Acts as an AI coding companion (like ChatGPT). It maintains multi-turn
   conversation history, understands developer context, and streams tokens
   in real-time.

2. Deep Root-Cause Analysis:
   When an error log or code snippet is submitted, the engine diagnoses:
     - Error Category (Build/Compile, Runtime, Configuration, Asset/Linking)
     - Specific Bug Type (e.g. ModuleNotFoundError, NullPointerException)
     - Root Cause Explanation (in plain English for developers)
     - Concrete Code Patch (exact replacement code)

3. Hierarchical Dependency Tree:
   Deconstructs an error into connected causal nodes:
     [Root Cause] ---> [Broken Script / Impact] ---> [Resolution Fix]
   These nodes are formatted so the frontend can render interactive graph
   trees (using React Flow, Cytoscape, D3, etc.).

4. Knowledge Retrieval (RAG):
   Before answering, it searches through a local database of 5,786 historical
   StackOverflow answers to ground the AI's response in verified community fixes.

5. Graph Database Persistence:
   Automatically persists every analyzed bug report and its dependency nodes
   into our shared Neo4j AuraDB instance.

--------------------------------------------------------------------------------
3. ARCHITECTURE & DATA FLOW
--------------------------------------------------------------------------------

  [Frontend / Chat UI / Backend Gateway]
                 │
                 │ HTTP (POST /chat or POST /analyze)
                 ▼
  ┌────────────────────────────────────────────────────────┐
  │         FastAPI Microservice (api.py:8000)             │
  └──────────────┬──────────────────────────┬──────────────┘
                 │                          │
                 ▼                          ▼
      ┌─────────────────────┐    ┌─────────────────────┐
      │   RAG Retriever     │    │  Local Ollama LLM   │
      │ (rag_retriever.py)  │    │  (offline_llm.py)   │
      │                     │    │                     │
      │ Searches 5,786 SO   │    │ Model:              │
      │ answers in RAM      │    │ qwen2.5-coder:3b    │
      └──────────┬──────────┘    └──────────┬──────────┘
                 │                          │
                 └───────────┬──────────────┘
                             │
                             ▼
             ┌───────────────────────────────┐
             │       Neo4j AuraDB            │
             │   Stores (:BugReport) and     │
             │   (:DebugNode) with relations │
             │   [:HAS_NODE], [:LEADS_TO]    │
             └───────────────────────────────┘

--------------------------------------------------------------------------------
4. WHAT FILES ARE IN THIS DIRECTORY?
--------------------------------------------------------------------------------
* api.py
  The main FastAPI web service. Exposes endpoints for chat, error analysis,
  health status, and Neo4j report querying. Pre-loads RAG data into RAM at boot.

* offline_llm.py
  The AI inference module. Manages the connection to local Ollama.
  Provides chat completion, real-time token streaming, prompt templates,
  and fallback error handlers (e.g. if Ollama is offline or model is missing).

* rag_retriever.py
  The retrieval engine. Tokenizes input queries, strips HTML, and finds matching
  StackOverflow questions and accepted solutions.

* hoho/
  The data ingestion pipeline. Contains the processed StackOverflow dataset:
  - hoho/data/stackoverflow/processed/questions.json (179 questions)
  - hoho/data/stackoverflow/processed/answers.json   (5,786 answers)

* environment_template.md
  Safe template for `.env` (copy to `.env` and fill in Neo4j credentials).
  Note: `.env` is excluded from GitHub to protect the Neo4j instance ID and password.

* FRONTEND_INTEGRATION_GUIDE.md
  A dedicated guide for the Frontend developer with copy-paste JavaScript / React
  fetch snippets for both normal and streaming chat.

* buggraph_api_readme.md
  Technical API specification with JSON request/response schemas.

--------------------------------------------------------------------------------
5. API ENDPOINTS REFERENCE
--------------------------------------------------------------------------------

Base URL: http://127.0.0.1:8000
Interactive Docs (Swagger): http://127.0.0.1:8000/docs
CORS: Enabled for all origins (*)

1. GET /health
   - Purpose: Verifies server status, cached memory records, and DB connection.
   - Response:
     {
       "status": "ok",
       "model": "qwen2.5-coder:3b",
       "rag_questions_cached": 179,
       "rag_answers_cached": 5786,
       "neo4j_configured": true,
       "neo4j_connected": true
     }

2. POST /chat
   - Purpose: Multi-turn conversational chat for the chat tool.
   - Request Body:
     {
       "message": "How do I fix this React Router error?",
       "history": [
         {"role": "user", "content": "I am upgrading to v6."},
         {"role": "assistant", "content": "What is the error message?"}
       ],
       "stream": false,
       "use_rag": true
     }
   - Response:
     {
       "reply": "In React Router v6, Switch is replaced by Routes...",
       "model": "qwen2.5-coder:3b",
       "rag": {"found": true, "summary": "..."}
     }
   * NOTE: Set "stream": true to stream tokens via Server-Sent Events (SSE).

3. POST /analyze
   - Purpose: Deep structured bug analysis, code patch, and dependency tree.
   - Request Body:
     {
       "error_log": "Attempted import error: 'Switch' is not exported from 'react-router-dom'.",
       "code_snippet": "import { Switch } from 'react-router-dom';",
       "environment": "React / JavaScript",
       "save_to_neo4j": true
     }
   - Response:
     Returns report_id, error_category, bug_type, root_cause, plain_explanation,
     code_patch, and tree_nodes for graph visualization.

4. GET /reports?limit=20
   - Purpose: Fetches list of saved BugReport summaries from Neo4j (newest first).

5. GET /reports/{report_id}
   - Purpose: Fetches a specific report and reconstructs its full tree_nodes graph.

--------------------------------------------------------------------------------
6. HOW TO RUN THIS SERVICE (STEP-BY-STEP)
--------------------------------------------------------------------------------

STEP 1: Make sure Ollama is running
-----------------------------------
Ollama runs locally on your machine. Ensure it is started, and pull the model:
  ollama serve
  ollama pull qwen2.5-coder:3b

STEP 2: Start the FastAPI Server
--------------------------------
Open a terminal inside this extracted project folder and run:
  uvicorn api:app --host 0.0.0.0 --port 8000 --reload

(Or: python -m uvicorn api:app --host 0.0.0.0 --port 8000 --reload)

You should see:
  [RAG READY] Cached 179 questions and 5786 answers in RAM.
  INFO: Uvicorn running on http://127.0.0.1:8000

STEP 3: Test It
---------------
Open your browser at:
  http://127.0.0.1:8000/docs
Click on `GET /health` -> `Try it out` -> `Execute`.
If it returns `"status": "ok"`, the AI and Database are ready!

--------------------------------------------------------------------------------
7. INTEGRATION GUIDE FOR TEAM MEMBERS
--------------------------------------------------------------------------------

FOR THE FRONTEND DEVELOPER:
  - Your chat UI can send user inputs directly to `POST /chat`.
  - Use `stream: true` if you want the typing effect.
  - Check `FRONTEND_INTEGRATION_GUIDE.md` for ready-to-copy JavaScript code.
  - When the user wants a full graph diagnosis, call `POST /analyze` and
    render the `tree_nodes` array with your graph library.

FOR THE BACKEND DEVELOPERS:
  - You can forward client requests or gateway calls to `http://127.0.0.1:8000`.
  - Standard JSON schemas with Pydantic validation are enforced on all routes.
  - Interactive Swagger documentation is available at `/docs`.

FOR THE DATABASE TEAM:
  - All bug reports generated by `/analyze` are automatically written to Neo4j.
  - The node labels used are:
      :BugReport (report_id, environment, error_category, bug_type, root_cause, code_patch)
      :DebugNode (uid, node_id, label)
  - The relationships used are:
      (:BugReport)-[:HAS_NODE]->(:DebugNode)
      (:DebugNode)-[:LEADS_TO]->(:DebugNode)
  - You can query and inspect the graph directly in Neo4j Browser using:
      MATCH (r:BugReport)-[:HAS_NODE]->(n:DebugNode) RETURN r, n LIMIT 50;

================================================================================
END OF README
================================================================================
