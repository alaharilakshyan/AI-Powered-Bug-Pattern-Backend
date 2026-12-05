import html
import json
import os
import re
from typing import Any, Dict, Generator, List, Optional
import requests
from rag_retriever import search_local_database

# ---------------------------------------------------------------------------
# CONFIGURATION
# ---------------------------------------------------------------------------
OLLAMA_HOST = (os.getenv("OLLAMA_HOST") or "http://127.0.0.1:11434").rstrip("/")
OLLAMA_GENERATE_URL = f"{OLLAMA_HOST}/api/generate"
OLLAMA_CHAT_URL = f"{OLLAMA_HOST}/api/chat"
OLLAMA_URL = OLLAMA_GENERATE_URL  # Backward compatibility alias
MODEL_NAME = os.getenv("OLLAMA_MODEL") or "qwen2.5-coder:3b"

DEFAULT_CHAT_SYSTEM_PROMPT = """You are BugGraph AI, an expert programming assistant and interactive debugging companion.
You help developers identify bugs, understand root causes, write clean code patches, and optimize software architecture.
- When an error is provided, analyze the root cause clearly, provide corrected code blocks with syntax highlighting, and explain what caused the issue.
- Format all code with markdown fences (e.g. ```python, ```javascript).
- Maintain a helpful, concise, and professional tone.
- When answering follow-up questions, use the conversation history for context."""


# ---------------------------------------------------------------------------
# 1. STRUCTURED PROMPT BUILDER (FOR FULL BUG DIAGNOSIS)
# ---------------------------------------------------------------------------
def build_prompt(
    error_log: str,
    code_snippet: str = "",
    environment: str = "General",
    past_memory: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Combines input logs, code context, environment metadata, and past database
    solutions into an organized prompt template for structured JSON analysis.
    """
    if past_memory and past_memory.get("found"):
        memory_section = f"""
[PAST NOTEBOOK KNOWLEDGE FROM LOCAL DATABASE]
Similar Bug Found: {past_memory.get('summary', '')}
Proven Fix Pattern: {past_memory.get('past_solution', '')}
"""
    else:
        memory_section = "[PAST NOTEBOOK KNOWLEDGE]: No past records found in database. Analyze from baseline."

    code_section = (
        f"\n[RELEVANT CODE SNIPPET / CONFIG]:\n{code_snippet}"
        if code_snippet
        else "\n[RELEVANT CODE SNIPPET / CONFIG]: Not provided."
    )

    system_instructions = (
        "You are an offline debugging workstation engine. Analyze the error input, categorize "
        "the failure phase (Build/Compile, Asset/Linking, Runtime, or Configuration), explain the "
        "root cause, provide the missing or corrected code, and construct a hierarchical dependency tree.\n"
        "You MUST respond ONLY with a raw JSON object matching this schema:\n"
        "{\n"
        '  "error_category": "Build/Compile | Asset/Linking | Runtime | Configuration",\n'
        '  "bug_type": "string",\n'
        '  "root_cause": "string",\n'
        '  "plain_explanation": "string",\n'
        '  "code_patch": "string",\n'
        '  "tree_nodes": [\n'
        '    {"id": "root", "label": "Root Cause: ...", "parent": null},\n'
        '    {"id": "impact", "label": "Symptom / Broken Script / Location: ...", "parent": "root"},\n'
        '    {"id": "fix", "label": "Resolution: ...", "parent": "impact"}\n'
        "  ]\n"
        "}\n"
        "Do not include conversational preamble, pleasantries, or markdown blocks. Output valid JSON only."
    )

    prompt = (
        f"{system_instructions}\n\n"
        f"[ENVIRONMENT]: {environment}\n"
        f"[ERROR LOG / TERMINAL OUTPUT]:\n{error_log}\n"
        f"{code_section}\n"
        f"{memory_section}\n\n"
        "JSON Response:"
    )
    return prompt


# ---------------------------------------------------------------------------
# 2. LOCAL AI ANALYSIS PIPELINE (ONE-SHOT STRUCTURED DIAGNOSIS)
# ---------------------------------------------------------------------------
def analyze_bug(
    error_log: str,
    code_snippet: str = "",
    environment: str = "General",
    past_memory: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Sends the arranged prompt to local Ollama, enforces strict JSON parsing,
    and returns a structured dictionary for graph storage and report generation.
    """
    prompt = build_prompt(error_log, code_snippet, environment, past_memory)

    payload = {
        "model": MODEL_NAME,
        "prompt": prompt,
        "stream": False,
        "format": "json",
        "options": {
            "temperature": 0.1,  # Strict, factual execution
        },
    }

    try:
        response = requests.post(OLLAMA_GENERATE_URL, json=payload, timeout=90)

        if response.status_code == 404:
            return {
                "error_category": "Configuration",
                "bug_type": "Model Missing in Ollama (404)",
                "root_cause": f"Ollama is running, but '{MODEL_NAME}' is not downloaded.",
                "plain_explanation": f"Run 'ollama pull {MODEL_NAME}' in your command prompt to download it.",
                "code_patch": "",
                "tree_nodes": [
                    {"id": "root", "label": f"Model '{MODEL_NAME}' not installed", "parent": None},
                    {"id": "fix", "label": f"Run: ollama pull {MODEL_NAME}", "parent": "root"},
                ],
            }

        response.raise_for_status()
        raw_text = response.json().get("response", "").strip()

    except requests.exceptions.ConnectionError:
        return {
            "error_category": "Configuration",
            "bug_type": "Ollama Service Offline",
            "root_cause": "Cannot establish connection to http://127.0.0.1:11434.",
            "plain_explanation": "Ollama background service is not running. Launch Ollama from your Start Menu.",
            "code_patch": "",
            "tree_nodes": [
                {"id": "root", "label": "Engine Offline", "parent": None},
                {"id": "fix", "label": "Start Ollama desktop application", "parent": "root"},
            ],
        }
    except requests.exceptions.Timeout:
        return {
            "error_category": "Runtime",
            "bug_type": "Inference Timeout",
            "root_cause": "Model took longer than 90 seconds to reply.",
            "plain_explanation": "Hardware resources are strained. Consider switching to 'qwen2.5-coder:1.5b'.",
            "code_patch": "",
            "tree_nodes": [],
        }

    cleaned_json = re.sub(r"^```json\s*|^```\s*|```$", "", raw_text, flags=re.MULTILINE).strip()

    try:
        return json.loads(cleaned_json)
    except json.JSONDecodeError:
        return {
            "error_category": "Unknown",
            "bug_type": "JSON Parsing Error",
            "root_cause": "The model response did not conform to JSON.",
            "plain_explanation": raw_text,
            "code_patch": "",
            "tree_nodes": [],
        }


# ---------------------------------------------------------------------------
# 3. INTERACTIVE CONVERSATIONAL CHAT PIPELINE (WITH STREAMING & MEMORY)
# ---------------------------------------------------------------------------
def chat_completion(
    messages: List[Dict[str, str]],
    system_prompt: Optional[str] = None,
    rag_context: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Non-streaming multi-turn chat completion. Returns the full assistant response text.
    """
    sys_content = system_prompt or DEFAULT_CHAT_SYSTEM_PROMPT
    if rag_context and rag_context.get("found"):
        sys_content += (
            f"\n\n[RETRIEVED STACKOVERFLOW KNOWLEDGE BASE REFERENCE]\n"
            f"Topic: {rag_context.get('summary', '')}\n"
            f"Solution Reference: {rag_context.get('past_solution', '')}\n"
            f"Use this historical reference if relevant to the user's issue."
        )

    formatted_messages = [{"role": "system", "content": sys_content}]
    for msg in messages:
        if msg.get("role") and msg.get("content"):
            formatted_messages.append({"role": msg["role"], "content": msg["content"]})

    payload = {
        "model": MODEL_NAME,
        "messages": formatted_messages,
        "stream": False,
        "options": {
            "temperature": 0.4,
        },
    }

    try:
        response = requests.post(OLLAMA_CHAT_URL, json=payload, timeout=90)
        response.raise_for_status()
        data = response.json()
        return data.get("message", {}).get("content", "")
    except requests.exceptions.ConnectionError:
        return (
            "⚠️ **Ollama Service Offline**: Could not connect to http://127.0.0.1:11434. "
            "Please ensure Ollama is running on your machine."
        )
    except requests.exceptions.Timeout:
        return "⚠️ **Timeout**: Ollama took too long to generate a response (90s limit)."
    except Exception as exc:
        return f"⚠️ **Error communicating with Ollama**: {exc}"


def chat_stream(
    messages: List[Dict[str, str]],
    system_prompt: Optional[str] = None,
    rag_context: Optional[Dict[str, Any]] = None,
) -> Generator[str, None, None]:
    """
    Streaming multi-turn chat completion. Yields token chunks in real-time as strings.
    """
    sys_content = system_prompt or DEFAULT_CHAT_SYSTEM_PROMPT
    if rag_context and rag_context.get("found"):
        sys_content += (
            f"\n\n[RETRIEVED STACKOVERFLOW KNOWLEDGE BASE REFERENCE]\n"
            f"Topic: {rag_context.get('summary', '')}\n"
            f"Solution Reference: {rag_context.get('past_solution', '')}\n"
            f"Use this historical reference if relevant to the user's issue."
        )

    formatted_messages = [{"role": "system", "content": sys_content}]
    for msg in messages:
        if msg.get("role") and msg.get("content"):
            formatted_messages.append({"role": msg["role"], "content": msg["content"]})

    payload = {
        "model": MODEL_NAME,
        "messages": formatted_messages,
        "stream": True,
        "options": {
            "temperature": 0.4,
        },
    }

    try:
        with requests.post(OLLAMA_CHAT_URL, json=payload, stream=True, timeout=90) as resp:
            resp.raise_for_status()
            for line in resp.iter_lines():
                if line:
                    chunk = json.loads(line.decode("utf-8"))
                    content = chunk.get("message", {}).get("content", "")
                    if content:
                        yield content
                    if chunk.get("done", False):
                        break
    except requests.exceptions.ConnectionError:
        yield "\n\n⚠️ **Ollama Service Offline**: Ensure Ollama is running on http://127.0.0.1:11434."
    except Exception as exc:
        yield f"\n\n⚠️ **Error**: {exc}"


# ---------------------------------------------------------------------------
# 4. TERMINAL ASCII TREE RENDERER & DISPLAY
# ---------------------------------------------------------------------------
def print_terminal_tree(nodes: list):
    """
    Renders hierarchical tree nodes directly in the terminal shell.
    """
    if not nodes:
        print("  (No dependency tree nodes generated)")
        return

    children_map = {}
    roots = []

    for node in nodes:
        parent = node.get("parent")
        if parent is None:
            roots.append(node)
        else:
            children_map.setdefault(parent, []).append(node)

    def print_node(node, prefix="", is_last=True):
        connector = "└── " if is_last else "├── "
        label = node.get("label", "Unknown Node")
        print(f"{prefix}{connector}{label}")

        child_prefix = prefix + ("    " if is_last else "│   ")
        children = children_map.get(node.get("id"), [])
        for i, child in enumerate(children):
            print_node(child, child_prefix, i == (len(children) - 1))

    for i, root_node in enumerate(roots):
        print_node(root_node, "", i == (len(roots) - 1))


def display_terminal_report(result: dict):
    print("\n" + "=" * 70)
    print(f" 📂 CATEGORY : {result.get('error_category', 'General')}")
    print(f" 🔍 BUG TYPE : {result.get('bug_type', 'Unknown Error')}")
    print("=" * 70)

    print("\n[🎯 ROOT CAUSE]")
    print(f"  {result.get('root_cause', 'N/A')}")

    print("\n[📖 EXPLANATION FOR DEVELOPERS]")
    print(f"  {result.get('plain_explanation', 'N/A')}")

    print("\n[🌳 GRAPHIC ERROR & DEPENDENCY TREE]")
    print_terminal_tree(result.get("tree_nodes", []))

    print("\n[🛠️ RECOMMENDED CODE / FIX ACTION]")
    code = str(result.get("code_patch") or "").strip()
    if code:
        for line in code.split("\n"):
            print(f"  + {line}")
    else:
        print("  (No code patch required or snippet missing)")
    print("=" * 70 + "\n")


# ---------------------------------------------------------------------------
# 5. TEST RUN: LOCAL STACKOVERFLOW RAG + OFFLINE LLM PIPELINE
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    print("\n--- Testing Structured Bug Diagnosis ---")
    sample_error = "Attempted import error: 'Switch' is not exported from 'react-router-dom'."
    sample_code = "import { BrowserRouter as Router, Switch, Route } from 'react-router-dom';"
    sample_env = "React / JavaScript (react-router-dom)"

    database_memory = search_local_database(sample_error)
    output = analyze_bug(
        error_log=sample_error,
        code_snippet=sample_code,
        environment=sample_env,
        past_memory=database_memory,
    )
    display_terminal_report(output)

    print("\n--- Testing Conversational Chat Completion ---")
    test_messages = [
        {"role": "user", "content": "Hi, what does 'TypeError: Cannot read properties of undefined' mean?"}
    ]
    chat_reply = chat_completion(test_messages)
    print("Assistant reply:\n", chat_reply)
