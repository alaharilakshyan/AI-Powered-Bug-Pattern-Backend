import html
import json
import os
import re

STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does",
    "for", "from", "get", "how", "i", "if", "in", "into", "is", "it", "my",
    "not", "of", "on", "or", "that", "the", "this", "to", "use", "using",
    "what", "when", "why", "with", "error", "warning", "line", "file"
}

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SEARCH_DIRS = [
    os.path.join(SCRIPT_DIR, "hoho", "data", "stackoverflow", "processed"),
    os.path.join(SCRIPT_DIR, "data", "stackoverflow", "processed"),
]


def clean_html(raw_html: str) -> str:
    """Strips HTML tags and decodes HTML entities from StackOverflow body_html."""
    text = re.sub(r"<[^>]+>", " ", raw_html or "")
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def tokenize(text: str) -> set:
    """Extracts meaningful lowercase keywords while ignoring common stop words."""
    tokens = set(re.findall(r"[a-zA-Z0-9_.-]+", (text or "").lower()))
    return {t for t in tokens if len(t) > 1 and t not in STOP_WORDS}


def resolve_data_dir(base_dir: str = None) -> str:
    """Finds the processed StackOverflow folder automatically."""
    candidates = [base_dir] if base_dir else DEFAULT_SEARCH_DIRS
    for folder in candidates:
        q_path = os.path.join(folder, "questions.json")
        a_path = os.path.join(folder, "answers.json")
        if os.path.isfile(q_path) and os.path.isfile(a_path):
            return folder
    return ""


def search_local_database(error_query: str, base_dir: str = None) -> dict:
    """
    Matches an error log against processed StackOverflow questions.json
    and retrieves the accepted (or highest-scored) solution from answers.json.
    """
    data_dir = resolve_data_dir(base_dir)
    if not data_dir:
        print(f"  [RAG ERROR] Could not locate questions.json and answers.json in: {DEFAULT_SEARCH_DIRS}")
        return {"found": False}

    q_path = os.path.join(data_dir, "questions.json")
    a_path = os.path.join(data_dir, "answers.json")

    with open(q_path, "r", encoding="utf-8") as f:
        questions = json.load(f).get("records", [])
    with open(a_path, "r", encoding="utf-8") as f:
        answers = json.load(f).get("records", [])

    query_tokens = tokenize(error_query)
    if not query_tokens:
        return {"found": False}

    best_question = None
    best_score = 0

    for q in questions:
        title_tokens = tokenize(q.get("title", ""))
        tag_tokens = {t.lower() for t in q.get("tags", [])}

        # Weight title keyword overlaps higher than tag overlaps
        score = (len(query_tokens & title_tokens) * 2) + len(query_tokens & tag_tokens)
        if score > best_score:
            best_score = score
            best_question = q

    if not best_question or best_score < 2:
        return {"found": False}

    q_id = best_question.get("question_id")
    accepted_id = best_question.get("accepted_answer_id")

    # 1. Try the accepted answer first
    best_answer = None
    if accepted_id is not None:
        best_answer = next(
            (a for a in answers if a.get("answer_id") == accepted_id),
            None
        )

    # 2. Fallback: pick the highest-scored answer for this question_id
    if best_answer is None:
        matching_answers = [a for a in answers if a.get("question_id") == q_id]
        if matching_answers:
            best_answer = max(matching_answers, key=lambda a: a.get("score", 0))

    if not best_answer:
        return {"found": False}

    cleaned_solution = clean_html(best_answer.get("body_html", ""))[:1000]
    return {
        "found": True,
        "summary": html.unescape(best_question.get("title", "")),
        "past_solution": cleaned_solution,
    }


if __name__ == "__main__":
    test_err = "Attempted import error: 'Switch' is not exported from 'react-router-dom'"
    result = search_local_database(test_err)
    print(json.dumps(result, indent=2))