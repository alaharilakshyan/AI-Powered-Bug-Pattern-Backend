from contextlib import asynccontextmanager
import html
import json
import os
from typing import Any, Dict, List, Optional
import uuid

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import offline_llm
from rag_retriever import clean_html, resolve_data_dir, tokenize

# ---------------------------------------------------------------------------
# 1. LOAD .ENV CONFIGURATION (LOCAL AND PARENT DIRECTORY FALLBACK)
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# Check current directory first, then parent directory
load_dotenv(os.path.join(BASE_DIR, ".env"), override=True)
load_dotenv(os.path.join(BASE_DIR, "..", ".env"), override=False)


# ---------------------------------------------------------------------------
# 2. IN-MEMORY RAG INDEX (LOADED ONCE AT STARTUP)
# ---------------------------------------------------------------------------
class InMemoryRAG:
    def __init__(self):
        self.questions: List[Dict[str, Any]] = []
        self.answers_by_id: Dict[Any, Dict[str, Any]] = {}
        self.best_answer_by_qid: Dict[Any, Dict[str, Any]] = {}
        self.data_dir: str = ""

    def load(self):
        self.data_dir = resolve_data_dir()
        if not self.data_dir:
            print("  [RAG WARNING] StackOverflow JSON folder not found. Running without local RAG.")
            return

        q_path = os.path.join(self.data_dir, "questions.json")
        a_path = os.path.join(self.data_dir, "answers.json")

        with open(q_path, "r", encoding="utf-8") as f:
            raw_questions = json.load(f).get("records", [])
        with open(a_path, "r", encoding="utf-8") as f:
            raw_answers = json.load(f).get("records", [])

        # Pre-tokenize questions for fast sub-millisecond matching
        self.questions = [
            {
                "question_id": q.get("question_id"),
                "accepted_answer_id": q.get("accepted_answer_id"),
                "title": q.get("title", ""),
                "title_tokens": tokenize(q.get("title", "")),
                "tag_tokens": {t.lower() for t in q.get("tags", [])},
            }
            for q in raw_questions
        ]

        # Index answers for O(1) lookup by answer_id and highest-scored fallback by question_id
        self.answers_by_id = {}
        self.best_answer_by_qid = {}
        for ans in raw_answers:
            a_id = ans.get("answer_id")
            q_id = ans.get("question_id")
            if a_id is not None:
                self.answers_by_id[a_id] = ans
            if q_id is not None:
                current_best = self.best_answer_by_qid.get(q_id)
                if current_best is None or ans.get("score", 0) > current_best.get("score", 0):
                    self.best_answer_by_qid[q_id] = ans

        print(f"  [RAG READY] Cached {len(self.questions)} questions and {len(raw_answers)} answers in RAM.")

    def search(self, error_query: str) -> Dict[str, Any]:
        if not self.questions:
            return {"found": False}

        query_tokens = tokenize(error_query)
        if not query_tokens:
            return {"found": False}

        best_q = None
        best_score = 0

        for q in self.questions:
            score = (len(query_tokens & q["title_tokens"]) * 2) + len(query_tokens & q["tag_tokens"])
            if score > best_score:
                best_score = score
                best_q = q

        if not best_q or best_score < 2:
            return {"found": False}

        best_answer = self.answers_by_id.get(best_q["accepted_answer_id"])
        if best_answer is None:
            best_answer = self.best_answer_by_qid.get(best_q["question_id"])

        if not best_answer:
            return {"found": False}

        return {
            "found": True,
            "summary": html.unescape(best_q["title"]),
            "past_solution": clean_html(best_answer.get("body_html", ""))[:1000],
        }


rag_index = InMemoryRAG()


# ---------------------------------------------------------------------------
# 3. NEO4J GRAPH WRITER & PERSISTENT DRIVER
# ---------------------------------------------------------------------------
_driver_instance = None


def _get_neo4j_config() -> Dict[str, str]:
    return {
        "uri": (os.getenv("NEO4J_URI") or "").strip(),
        "username": (os.getenv("NEO4J_USERNAME") or "neo4j").strip(),
        "password": (os.getenv("NEO4J_PASSWORD") or "").strip(),
        "database": (os.getenv("NEO4J_DATABASE") or "neo4j").strip(),
    }


def get_neo4j_driver():
    """Returns a shared singleton Neo4j driver to avoid per-request connection overhead."""
    global _driver_instance
    if _driver_instance is not None:
        return _driver_instance

    cfg = _get_neo4j_config()
    if cfg["uri"] and cfg["password"]:
        try:
            from neo4j import GraphDatabase

            _driver_instance = GraphDatabase.driver(cfg["uri"], auth=(cfg["username"], cfg["password"]))
        except Exception as exc:
            print(f"  [NEO4J WARNING] Failed to initialize persistent driver: {exc}")
            _driver_instance = None
    return _driver_instance


def save_tree_to_neo4j(report_id: str, environment: str, analysis: Dict[str, Any]) -> Dict[str, Any]:
    """
    Persists the BugReport and its dependency tree_nodes into Neo4j AuraDB.
    """
    cfg = _get_neo4j_config()
    driver = get_neo4j_driver()
    if not driver:
        return {"saved": False, "detail": "Skipped (NEO4J_URI / NEO4J_PASSWORD not configured)"}

    nodes = analysis.get("tree_nodes", [])
    try:
        with driver.session(database=cfg["database"]) as session:
            session.run(
                """
                CREATE (r:BugReport {
                    report_id: $report_id,
                    environment: $environment,
                    error_category: $error_category,
                    bug_type: $bug_type,
                    root_cause: $root_cause,
                    plain_explanation: $plain_explanation,
                    code_patch: $code_patch,
                    created_at: datetime()
                })
                """,
                report_id=report_id,
                environment=environment,
                error_category=analysis.get("error_category", "Unknown"),
                bug_type=analysis.get("bug_type", "Unknown"),
                root_cause=analysis.get("root_cause", ""),
                plain_explanation=analysis.get("plain_explanation", ""),
                code_patch=analysis.get("code_patch", ""),
            )

            for node in nodes:
                session.run(
                    """
                    MATCH (r:BugReport {report_id: $report_id})
                    CREATE (n:DebugNode {
                        uid: $uid,
                        node_id: $node_id,
                        label: $label
                    })
                    CREATE (r)-[:HAS_NODE]->(n)
                    """,
                    report_id=report_id,
                    uid=f"{report_id}:{node['id']}",
                    node_id=node["id"],
                    label=node["label"],
                )

            for node in nodes:
                if node.get("parent"):
                    session.run(
                        """
                        MATCH (parent:DebugNode {uid: $parent_uid})
                        MATCH (child:DebugNode {uid: $child_uid})
                        CREATE (parent)-[:LEADS_TO]->(child)
                        """,
                        parent_uid=f"{report_id}:{node['parent']}",
                        child_uid=f"{report_id}:{node['id']}",
                    )

        return {"saved": True, "detail": f"Stored {len(nodes)} tree nodes in Neo4j ({cfg['database']})"}
    except Exception as exc:
        return {"saved": False, "detail": f"Neo4j write failed: {exc}"}


def _require_neo4j():
    driver = get_neo4j_driver()
    cfg = _get_neo4j_config()
    if not driver:
        raise HTTPException(
            status_code=503,
            detail="Neo4j is not configured or cannot be reached. Check NEO4J_URI and NEO4J_PASSWORD.",
        )
    return cfg, driver


# ---------------------------------------------------------------------------
# 4. PYDANTIC SCHEMAS (STRUCTURED DIAGNOSIS & CHAT MODELS)
# ---------------------------------------------------------------------------
class TreeNode(BaseModel):
    id: str
    label: str
    parent: Optional[str] = None


class RagMatch(BaseModel):
    found: bool
    summary: Optional[str] = None
    past_solution: Optional[str] = None


class Neo4jStatus(BaseModel):
    saved: bool
    detail: str


class AnalyzeRequest(BaseModel):
    error_log: Optional[str] = Field(
        default=None,
        examples=["Attempted import error: 'Switch' is not exported from 'react-router-dom'."],
        description="The error log, stack trace, or terminal output.",
    )
    message: Optional[str] = Field(
        default=None,
        description="Flexible alias for error_log when called from chat tools.",
    )
    code_snippet: Optional[str] = Field(
        default="",
        examples=["import { BrowserRouter as Router, Switch, Route } from 'react-router-dom';"],
    )
    environment: Optional[str] = Field(default="General", examples=["React / JavaScript"])
    use_rag: bool = Field(default=True)
    save_to_neo4j: bool = Field(default=True)


class AnalyzeResponse(BaseModel):
    report_id: str
    model: str
    rag: RagMatch
    error_category: str
    bug_type: str
    root_cause: str
    plain_explanation: str
    code_patch: str
    tree_nodes: List[TreeNode]
    neo4j: Neo4jStatus


# Chat Schemas for Frontend Assistant / Chatbot Integration
class ChatMessage(BaseModel):
    role: str = Field(..., examples=["user", "assistant", "system"])
    content: str = Field(..., examples=["Why is my route failing?"])


class ChatRequest(BaseModel):
    message: Optional[str] = Field(default=None, description="Current user input text.")
    history: Optional[List[ChatMessage]] = Field(
        default_factory=list,
        description="Previous conversation turns for context memory.",
    )
    messages: Optional[List[ChatMessage]] = Field(
        default=None,
        description="Full messages array (OpenAI-compatible format).",
    )
    stream: bool = Field(default=False, description="Set True for real-time SSE token streaming.")
    use_rag: bool = Field(default=True, description="Search StackOverflow memory for relevant fixes.")


class ChatResponse(BaseModel):
    reply: str
    model: str
    rag: RagMatch


class ReportSummary(BaseModel):
    report_id: str
    environment: str
    error_category: str
    bug_type: str
    root_cause: str
    created_at: Optional[str] = None
    node_count: int


class ReportDetail(BaseModel):
    report_id: str
    environment: str
    error_category: str
    bug_type: str
    root_cause: str
    plain_explanation: str
    code_patch: str
    created_at: Optional[str] = None
    tree_nodes: List[TreeNode]


# ---------------------------------------------------------------------------
# 5. FASTAPI APPLICATION & LIFESPAN
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Load RAG index and verify Neo4j connection
    rag_index.load()
    get_neo4j_driver()
    yield
    # Shutdown: Close Neo4j driver cleanly
    global _driver_instance
    if _driver_instance is not None:
        _driver_instance.close()
        _driver_instance = None


app = FastAPI(
    title="BugGraph AI Debugging & Chat Engine",
    description="Local AI debugging microservice combining StackOverflow RAG, Ollama chat & reasoning, and Neo4j graph storage.",
    version="2.0.0",
    lifespan=lifespan,
)

# Allow frontend applications (React, Vite, Next.js, Electron) to call this local API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _normalize_tree_nodes(raw_nodes: Any) -> List[Dict[str, Optional[str]]]:
    if not isinstance(raw_nodes, list):
        return []
    cleaned = []
    for idx, item in enumerate(raw_nodes):
        if isinstance(item, dict):
            cleaned.append(
                {
                    "id": str(item.get("id") or f"node_{idx}"),
                    "label": str(item.get("label") or "Unknown Node"),
                    "parent": str(item["parent"]) if item.get("parent") is not None else None,
                }
            )
    return cleaned


# ---------------------------------------------------------------------------
# 6. API ENDPOINTS
# ---------------------------------------------------------------------------
@app.get("/health")
def health_check():
    cfg = _get_neo4j_config()
    driver = get_neo4j_driver()
    return {
        "status": "ok",
        "model": offline_llm.MODEL_NAME,
        "rag_questions_cached": len(rag_index.questions),
        "rag_answers_cached": len(rag_index.answers_by_id),
        "neo4j_configured": bool(cfg["uri"] and cfg["password"]),
        "neo4j_connected": driver is not None,
        "neo4j_database": cfg["database"],
    }


@app.post("/chat")
def chat_endpoint(req: ChatRequest):
    """
    Interactive multi-turn chat endpoint for frontend chat interfaces.
    Supports regular JSON response or real-time token streaming via Server-Sent Events (SSE).
    """
    conversation: List[Dict[str, str]] = []
    if req.messages:
        conversation = [{"role": m.role, "content": m.content} for m in req.messages]
    else:
        if req.history:
            conversation.extend([{"role": m.role, "content": m.content} for m in req.history])
        if req.message:
            conversation.append({"role": "user", "content": req.message})

    if not conversation:
        raise HTTPException(status_code=400, detail="No message content or history provided.")

    # Extract the last user message for RAG query
    last_user_msg = next((m["content"] for m in reversed(conversation) if m["role"] == "user"), "")
    rag_result = rag_index.search(last_user_msg) if (req.use_rag and last_user_msg) else {"found": False}

    if req.stream:

        def event_stream():
            # Send RAG metadata header event if available
            if rag_result.get("found"):
                meta_json = json.dumps({"type": "rag_match", "summary": rag_result.get("summary")})
                yield f"data: {meta_json}\n\n"

            for token in offline_llm.chat_stream(conversation, rag_context=rag_result):
                chunk_json = json.dumps({"token": token})
                yield f"data: {chunk_json}\n\n"

            yield "data: [DONE]\n\n"

        return StreamingResponse(event_stream(), media_type="text/event-stream")

    # Non-streaming reply
    reply = offline_llm.chat_completion(conversation, rag_context=rag_result)
    return ChatResponse(
        reply=reply,
        model=offline_llm.MODEL_NAME,
        rag=RagMatch(**rag_result),
    )


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze_error(req: AnalyzeRequest):
    """
    Deep structured bug diagnosis: runs RAG, prompts Ollama for structured root-cause
    and dependency tree nodes, and optionally stores the report in Neo4j.
    """
    effective_error = (req.error_log or req.message or "").strip()
    if not effective_error:
        raise HTTPException(
            status_code=400,
            detail="Either 'error_log' or 'message' must be provided in the request body.",
        )

    report_id = str(uuid.uuid4())
    rag_result = rag_index.search(effective_error) if req.use_rag else {"found": False}

    raw_analysis = offline_llm.analyze_bug(
        error_log=effective_error,
        code_snippet=req.code_snippet or "",
        environment=req.environment or "General",
        past_memory=rag_result,
    )

    normalized_nodes = _normalize_tree_nodes(raw_analysis.get("tree_nodes", []))
    raw_analysis["tree_nodes"] = normalized_nodes

    if req.save_to_neo4j:
        neo4j_status = save_tree_to_neo4j(report_id, req.environment or "General", raw_analysis)
    else:
        neo4j_status = {"saved": False, "detail": "Disabled in request"}

    return AnalyzeResponse(
        report_id=report_id,
        model=offline_llm.MODEL_NAME,
        rag=RagMatch(**rag_result),
        error_category=str(raw_analysis.get("error_category") or "Unknown"),
        bug_type=str(raw_analysis.get("bug_type") or "Unknown Error"),
        root_cause=str(raw_analysis.get("root_cause") or "N/A"),
        plain_explanation=str(raw_analysis.get("plain_explanation") or "N/A"),
        code_patch=str(raw_analysis.get("code_patch") or ""),
        tree_nodes=[TreeNode(**n) for n in normalized_nodes],
        neo4j=Neo4jStatus(**neo4j_status),
    )


@app.get("/reports", response_model=List[ReportSummary])
def list_reports(limit: int = Query(default=20, ge=1, le=100)):
    cfg, driver = _require_neo4j()
    try:
        with driver.session(database=cfg["database"]) as session:
            result = session.run(
                """
                MATCH (r:BugReport)
                OPTIONAL MATCH (r)-[:HAS_NODE]->(n:DebugNode)
                WITH r, count(n) AS node_count
                ORDER BY r.created_at DESC
                LIMIT $limit
                RETURN r.report_id AS report_id,
                       coalesce(r.environment, 'General') AS environment,
                       coalesce(r.error_category, 'Unknown') AS error_category,
                       coalesce(r.bug_type, 'Unknown') AS bug_type,
                       coalesce(r.root_cause, '') AS root_cause,
                       toString(r.created_at) AS created_at,
                       node_count
                """,
                limit=limit,
            )
            return [ReportSummary(**record.data()) for record in result]
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Neo4j database is currently unreachable. Ensure internet is active and Neo4j instance is running. ({exc})",
        )


@app.get("/reports/{report_id}", response_model=ReportDetail)
def get_report(report_id: str):
    cfg, driver = _require_neo4j()
    try:
        with driver.session(database=cfg["database"]) as session:
            record = session.run(
                """
                MATCH (r:BugReport {report_id: $report_id})
                OPTIONAL MATCH (r)-[:HAS_NODE]->(n:DebugNode)
                OPTIONAL MATCH (p:DebugNode)-[:LEADS_TO]->(n)
                RETURN r.report_id AS report_id,
                       coalesce(r.environment, 'General') AS environment,
                       coalesce(r.error_category, 'Unknown') AS error_category,
                       coalesce(r.bug_type, 'Unknown') AS bug_type,
                       coalesce(r.root_cause, '') AS root_cause,
                       coalesce(r.plain_explanation, '') AS plain_explanation,
                       coalesce(r.code_patch, '') AS code_patch,
                       toString(r.created_at) AS created_at,
                       collect(DISTINCT {
                           id: n.node_id,
                           label: n.label,
                           parent: p.node_id
                       }) AS tree_nodes
                """,
                report_id=report_id,
            ).single()
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Neo4j database is currently unreachable. Ensure internet is active and Neo4j instance is running. ({exc})",
        )

    if not record:
        raise HTTPException(status_code=404, detail=f"Report '{report_id}' not found.")

    data = record.data()
    raw_nodes = [n for n in data.get("tree_nodes", []) if n.get("id") is not None]
    raw_nodes.sort(key=lambda n: (n.get("parent") is not None, str(n.get("id"))))

    return ReportDetail(
        report_id=data["report_id"],
        environment=data["environment"],
        error_category=data["error_category"],
        bug_type=data["bug_type"],
        root_cause=data["root_cause"],
        plain_explanation=data["plain_explanation"],
        code_patch=data["code_patch"],
        created_at=data["created_at"],
        tree_nodes=[TreeNode(**n) for n in raw_nodes],
    )
