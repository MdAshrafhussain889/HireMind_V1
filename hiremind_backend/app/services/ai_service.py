"""
AI Service — wraps the Groq API (OpenAI-compatible) for:
  1. Question generation
  2. Candidate evaluation / scoring
"""
import json
import logging
import re
from typing import List, Optional
from openai import OpenAI
from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()


def _client() -> OpenAI:
    import httpx
    return OpenAI(
        api_key=settings.groq_api_key,
        base_url="https://api.groq.com/openai/v1",
        default_headers={},
        timeout=httpx.Timeout(30.0, connect=10.0),
    )


def _extract_json(raw: str) -> any:
    """Parse JSON from model response, handling markdown wrapping and stray text."""
    raw = raw.strip()
    # Try direct parse first
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        pass
    # Try extracting from markdown code blocks
    m = re.search(r"```(?:json)?\s*\n?(.*?)\n?```", raw, re.DOTALL)
    if m:
        try:
            return json.loads(m.group(1).strip())
        except json.JSONDecodeError:
            pass
    # Try finding first { or [ and last } or ]
    for open_char, close_char in [("{", "}"), ("[", "]")]:
        start = raw.find(open_char)
        if start == -1:
            continue
        end = raw.rfind(close_char)
        if end > start:
            try:
                return json.loads(raw[start:end + 1])
            except json.JSONDecodeError:
                pass
    raise json.JSONDecodeError(f"Could not extract JSON from response", raw, 0)


# ── Question Generation ───────────────────────────────────────────────────────

QUESTION_GEN_SYSTEM = """You are an expert technical interviewer. Generate questions as a JSON array. Return ONLY valid JSON — no markdown, no code fences, no extra text, no numbering."""

QUESTION_GEN_SYSTEM_MCQ = """You are an expert test maker. Generate questions as a JSON array.
Every object MUST have ALL of these fields: type, difficulty, prompt, options (EXACTLY 4 strings), correct_answer (0-3), points.
NEVER omit options or correct_answer. NEVER return fewer than 4 options. Return ONLY valid JSON — no markdown, no code fences, no extra text."""

QUESTION_GEN_SYSTEM_APTITUDE = """You are a placement aptitude test creator for companies like TCS, Infosys, Wipro, Accenture, Amazon, and Microsoft.
Generate ONLY placement aptitude questions — NEVER technical or programming questions.
Every question MUST be from: Quantitative Aptitude, Logical Reasoning, or Verbal Ability.
Every object MUST have ALL of these fields: type, difficulty, prompt, options (EXACTLY 4 strings), correct_answer (0-3), explanation, points.
NEVER use technical/technology topics. NEVER omit options. Return ONLY valid JSON — no markdown, no code fences, no extra text."""

QUESTION_GEN_TEMPLATE = """Generate {count} {type} questions for a {role} role.
Skills required: {skills}
Difficulty: {difficulty}

Return a JSON array of objects. Each object must have:
- "type": "{type}"
- "difficulty": "{difficulty}"
- "prompt": <question text — do not include numbering like (Question 1)>
- "options": <array of 4 strings for MCQ, null for others>
- "correct_answer": <correct option index 0-3 for MCQ, reference solution for coding/sql>
- "test_cases": <array of {{"input": "...", "expected_output": "..."}} for coding, null for MCQ>
- "points": <integer 10-30>

For coding questions, write a clear problem statement with input/output format.
For SQL questions, include the table schema in the prompt.
For MCQ, all 4 options must be plausible."""

QUESTION_GEN_TEMPLATE_MCQ = """Generate {count} multiple-choice questions for a {role} role.
Skills: {skills}
Difficulty: {difficulty}

Return a JSON array. Each object MUST have these EXACT fields — do NOT skip any:
  "type": "mcq",
  "difficulty": "{difficulty}",
  "prompt": <question text>,
  "options": [<4 distinct strings>, <option B>, <option C>, <option D>],
  "correct_answer": <integer 0, 1, 2, or 3>,
  "test_cases": null,
  "points": <10-30>

CRITICAL RULES:
- "options" MUST be an array of exactly 4 non-empty strings.
- "correct_answer" MUST be 0, 1, 2, or 3 (the index of the correct option).
- Every question MUST include ALL fields listed above.
- Do NOT generate coding, SQL, or programming problems — only conceptual multiple-choice.
- Return ONLY the JSON array — no other text."""

QUESTION_GEN_TEMPLATE_CODING = """Generate {count} coding questions for a {role} role.
Skills required: {skills}
Difficulty: {difficulty}

Return a JSON array of objects. Each object must have:
- "type": "coding"
- "difficulty": "{difficulty}"
- "prompt": <question text — do not include numbering like (Question 1)>
- "options": null
- "correct_answer": <simple Python reference solution>
- "test_cases": []
- "points": <integer 10-30>

For coding questions:
- Make each problem a simple, self-contained Python function challenge.
- Include the exact function name and signature candidates should implement.
- Do not ask for FastAPI, REST endpoints, databases, files, web APIs, language model APIs, network calls, packages, or external services.
- Do not require stdin/stdout parsing.
- Prefer easy topics such as strings, lists, dictionaries, math, sorting, and validation."""

QUESTION_GEN_TEMPLATE_APTITUDE = """You are an aptitude test creator for placement exams (TCS, Infosys, Accenture, Wipro, Amazon, etc.).
Generate {count} aptitude questions at {difficulty} difficulty level.

Choose topics ONLY from these categories — NO technical topics:

QUANTITATIVE APTITUDE:
  - Percentages, Profit & Loss, Time & Work
  - Time Speed & Distance, Ratio & Proportion
  - Probability, Averages, Ages
  - Mixtures & Alligations, Number Series

LOGICAL REASONING:
  - Blood Relations, Seating Arrangement
  - Coding-Decoding, Direction Sense
  - Syllogisms, Logical Puzzles

VERBAL ABILITY:
  - Synonyms, Antonyms, Analogies
  - Sentence Correction, Vocabulary
  - Reading Comprehension

FORBIDDEN — NEVER generate questions about:
  AI, GenAI, LLM, Prompt Engineering, RAG
  Python, Java, React, SQL, Docker, API
  Machine Learning, Deep Learning, Neural Networks
  Any programming, software, or technology topic

Return a JSON array. Each object MUST have these EXACT fields:
{{
  "type": "aptitude",
  "difficulty": "{difficulty}",
  "prompt": "<question text>",
  "options": ["<option A>", "<option B>", "<option C>", "<option D>"],
  "correct_answer": <0, 1, 2, or 3>,
  "explanation": "<step-by-step solution>",
  "points": 10
}}

CRITICAL RULES:
- "options" MUST be exactly 4 non-empty strings.
- "correct_answer" MUST be 0, 1, 2, or 3.
- "explanation" MUST explain how to solve the problem.
- NEVER use technical/technology topics listed above.
- Do NOT generate programming, coding, or computer science questions.
- Return ONLY the JSON array — no other text."""


TECH_KEYWORDS = re.compile(
    r"\b(AI|GenAI|LLM|Prompt Engineering|RAG|Python|Java|JavaScript|TypeScript|React|Vue|Angular|SQL|NoSQL|Docker|Kubernetes|API|REST|GraphQL|Machine Learning|Deep Learning|Neural Network|TensorFlow|PyTorch|Node\.?js|Express|FastAPI|Django|Flask|CSS|HTML|AWS|GCP|Azure|CI/CD|Git|Agile|Scrum)\b",
    flags=re.IGNORECASE,
)

APTITUDE_TOPICS = re.compile(
    r"\b(percentage|profit|loss|time|work|speed|distance|ratio|proportion|probability|average|age|mixture|number series|blood relation|seating arrangement|coding decoding|direction sense|syllogism|puzzle|synonym|antonym|analogy|sentence correction|vocabulary|reading comprehension|train|boat|stream|interest|discount|permutation|combination|clock|calendar)\b",
    flags=re.IGNORECASE,
)


def _is_technical_aptitude(item: dict) -> bool:
    """Check if an aptitude question contains forbidden technical keywords."""
    text = " ".join(str(v) for v in [item.get("prompt",""), item.get("options",[]) or [], str(item.get("correct_answer",""))])
    return bool(TECH_KEYWORDS.search(text))


def _looks_like_sql_question(prompt: str) -> bool:
    return bool(
        re.search(
            r"\b(SQL|PostgreSQL|CREATE\s+TABLE|SELECT\b|JOIN\b|GROUP\s+BY|ORDER\s+BY)\b",
            prompt or "",
            flags=re.IGNORECASE,
        )
    )


def _temperature_fastapi_cases(prompt: str) -> list[dict] | None:
    text = (prompt or "").lower()
    if "celsius" not in text or "fahrenheit" not in text:
        return None
    return [
        {"input": "celsius=0", "expected_output": "{'fahrenheit': 32.0}"},
        {"input": "celsius=100", "expected_output": "{'fahrenheit': 212.0}"},
        {"input": "celsius=-40", "expected_output": "{'fahrenheit': -40.0}"},
    ]


def _language_model_api_cases(prompt: str) -> list[dict] | None:
    text = (prompt or "").lower()
    if "generate_text" not in text and "language model api" not in text:
        return None
    return [
        {
            "input": "prompt='Write a product tagline', max_tokens=12",
            "expected_output": "Generated text for tagline",
        },
        {
            "input": "prompt='Summarize this paragraph', max_tokens=20",
            "expected_output": "Generated summary text",
        },
    ]


def _top_employees_sql_cases(prompt: str) -> list[dict] | None:
    text = prompt or ""
    if not (
        re.search(r"CREATE\s+TABLE\s+employees", text, flags=re.IGNORECASE)
        and re.search(r"top\s+three|top\s+3", text, flags=re.IGNORECASE)
        and re.search(r"department", text, flags=re.IGNORECASE)
    ):
        return None

    return [
        {
            "input": (
                "employees table with data: "
                "[(1, 'Ana', 'Engineering', 120000), (2, 'Ben', 'Engineering', 110000), "
                "(3, 'Cara', 'Engineering', 105000), (4, 'Dan', 'Engineering', 90000), "
                "(5, 'Eli', 'HR', 95000), (6, 'Fay', 'HR', 90000), "
                "(7, 'Gus', 'HR', 85000), (8, 'Hana', 'Sales', 100000)]"
            ),
            "expected_output": (
                "Ana Engineering 120000\nBen Engineering 110000\nCara Engineering 105000\n"
                "Eli HR 95000\nFay HR 90000\nGus HR 85000\nHana Sales 100000"
            ),
        }
    ]


def _normalize_generated_question(item: dict, requested_type: str, difficulty: str) -> dict:
    if not isinstance(item, dict):
        return item

    prompt = str(item.get("prompt") or "")
    inferred_type = "sql" if requested_type == "coding" and _looks_like_sql_question(prompt) else requested_type
    item["type"] = inferred_type
    item.setdefault("difficulty", difficulty)

    if inferred_type == "coding":
        item["options"] = None
        item["test_cases"] = []

    if inferred_type == "sql":
        item["options"] = None
        cases = item.get("test_cases")
        if not isinstance(cases, list) or not cases:
            fallback = _top_employees_sql_cases(prompt)
            item["test_cases"] = fallback or []
        else:
            item["test_cases"] = cases

    if inferred_type in {"mcq", "aptitude"}:
        item["test_cases"] = None

    return item




def generate_questions(
    role: str,
    skills: List[str],
    difficulty: str,
    question_type: str,
    count: int,
    job_description: Optional[str] = None,
    experience_level: Optional[str] = None,
) -> List[dict]:
    """Call GPT-4o to generate questions. Returns list of question dicts."""
    import time as _time
    start = _time.perf_counter()
    # Choose a prompt template depending on question_type to avoid inappropriate outputs
    if question_type == "aptitude":
        prompt = QUESTION_GEN_TEMPLATE_APTITUDE.format(
            count=count,
            role=role,
            skills=", ".join(skills),
            difficulty=difficulty,
        )
    elif question_type == "coding":
        prompt = QUESTION_GEN_TEMPLATE_CODING.format(
            count=count,
            role=role,
            skills=", ".join(skills),
            difficulty=difficulty,
        )
    elif question_type == "mcq":
        prompt = QUESTION_GEN_TEMPLATE_MCQ.format(
            count=count,
            role=role,
            skills=", ".join(skills),
            difficulty=difficulty,
        )
    else:
        prompt = QUESTION_GEN_TEMPLATE.format(
            count=count,
            type=question_type,
            role=role,
            skills=", ".join(skills),
            difficulty=difficulty,
        )
    parts = []
    if experience_level:
        parts.append(f"Experience level: {experience_level}")
    if job_description:
        parts.append("Job description:")
        parts.append(job_description)

    if parts:
        prompt = "\n\n".join(parts) + "\n\n" + prompt
    try:
        client = _client()
        logger.info("AI_SERVICE: Calling OpenAI for type=%s count=%d (elapsed=%.2fs)", question_type, count, _time.perf_counter() - start)
        _api_start = _time.perf_counter()
        system = QUESTION_GEN_SYSTEM_APTITUDE if question_type == "aptitude" else (QUESTION_GEN_SYSTEM_MCQ if question_type == "mcq" else QUESTION_GEN_SYSTEM)
        response = client.chat.completions.create(
            model=settings.groq_model,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
            temperature=0.7,
            max_tokens=3000,
        )
        _api_elapsed = _time.perf_counter() - _api_start
        raw = response.choices[0].message.content or "{}"
        logger.info("AI_SERVICE: OpenAI response received after %.2fs (len=%d)", _api_elapsed, len(raw))
        logger.info("AI_SERVICE: raw response (first 800) type=%s: %s", question_type, raw[:800])
        data = _extract_json(raw)
        # GPT-4o with json_object may wrap in a key
        if isinstance(data, dict):
            for key in ("questions", "items", "data"):
                if key in data:
                    data = data[key]
                    break
            else:
                data = list(data.values())[0] if data else []
        elapsed = _time.perf_counter() - start
        logger.info("AI generate_questions: type=%s count=%s elapsed=%.2fs raw_items=%d", question_type, count, elapsed, len(data) if isinstance(data, list) else -1)

        if not isinstance(data, list):
            logger.warning("AI_SERVICE: parsed data is not a list for type=%s, got %s", question_type, type(data).__name__)
            data = []

        # If data is a string (e.g. free model returned a plain JSON string literal), treat as invalid
        if isinstance(data, str):
            logger.warning("AI_SERVICE: model returned string instead of array for type=%s data=%.200s", question_type, data)
            data = []

        # Log pre-fixup state
        if data:
            for i, item in enumerate(data):
                opts = item.get("options")
                ca = item.get("correct_answer")
                logger.debug("AI_SERVICE: pre-fixup item[%d] prompt=%.50s options=%s ca=%s", i, item.get("prompt",""), f"list({len(opts)})" if isinstance(opts, list) else type(opts).__name__, ca)

        # Post-process: strip any numbering like (Question 1) from prompts
        if isinstance(data, list):
            for item in data:
                prompt = item.get("prompt", "")
                prompt = re.sub(r'\s*\(Question\s*\d+\)', '', prompt).strip()
                item["prompt"] = prompt

        # Post-process: ensure aptitude/mcq items always have 4 options — drop incomplete items
        if question_type in ("aptitude", "mcq") and isinstance(data, list):
            before = len(data)
            fixed = []
            for item in data:
                try:
                    opts = item.get("options")
                    ca = item.get("correct_answer")
                    ca_int = None
                    if isinstance(ca, int):
                        ca_int = ca
                    elif isinstance(ca, str):
                        try:
                            ca_int = int(ca)
                        except (ValueError, TypeError):
                            pass
                    if isinstance(opts, list) and len(opts) == 4 and ca_int is not None and 0 <= ca_int <= 3:
                        item["correct_answer"] = ca_int
                        if question_type == "aptitude" and _is_technical_aptitude(item):
                            logger.warning("AI_SERVICE: dropping aptitude item with technical content — prompt=%.60s", item.get("prompt","")[:60])
                            continue
                        fixed.append(item)
                    else:
                        logger.warning("AI_SERVICE: dropping incomplete %s item — opts=%s ca=%s prompt=%.60s", question_type, type(opts).__name__ if not isinstance(opts, list) else f"list({len(opts)})", ca, item.get("prompt",""))
                except Exception:
                    pass
            dropped = before - len(fixed)
            data = fixed
            logger.info("AI_SERVICE: fixup type=%s before=%d after=%d dropped=%d", question_type, before, len(data), dropped)

        normalized = [
            _normalize_generated_question(item, question_type, difficulty)
            for item in data
            if isinstance(item, dict)
        ]
        normalized = [item for item in normalized if item.get("type") == question_type]

        # Log final state
        for i, item in enumerate(normalized):
            opts = item.get("options")
            logger.info("AI_SERVICE: returning item[%d] type=%s prompt=%.50s options=%s ca=%s", i, item.get("type"), item.get("prompt",""), f"list({len(opts)})" if isinstance(opts, list) else type(opts).__name__, item.get("correct_answer"))

        return normalized if isinstance(normalized, list) else []
    except Exception as e:
        logger.error("Question generation failed for type=%s: %s", question_type, e)
        raise


# ── Answer Verification ───────────────────────────────────────────────────────

VERIFY_SYSTEM = """You are a precise answer verifier. Check each question's correct answer.
If the answer is wrong, provide the correct index. If correct, confirm it.
Return ONLY valid JSON — no markdown, no code fences, no extra text."""

VERIFY_TEMPLATE = """Verify the correct answers for these multiple-choice questions.
For each question, solve the problem step by step, then check if the stored correct_answer index matches.

Questions:
{questions}

Return JSON:
{{
  "verified": true/false,
  "results": [
    {{
      "index": <question index>,
      "stored_correct_index": <int>,
      "verified_correct_index": <int>,
      "is_correct": true/false,
      "explanation": "<brief step-by-step solution>"
    }}
  ]
}}"""


def _parse_questions_for_verification(questions: list[dict]) -> str:
    lines = []
    for i, q in enumerate(questions):
        opts = q.get("options", [])
        opt_lines = "\n".join(f"  {j}. {o}" for j, o in enumerate(opts))
        lines.append(
            f"Question {i}: {q.get('prompt', '')}\n"
            f"Options:\n{opt_lines}\n"
            f"Stored correct_answer index: {q.get('correct_answer', 'N/A')}"
        )
    return "\n\n".join(lines)


def verify_answers(questions: list[dict]) -> list[dict]:
    """Verify MCQ/aptitude answers using the configured Groq model."""
    mcq_like = [q for q in questions if q.get("type") in ("mcq", "aptitude")]
    if not mcq_like:
        return questions

    indices = {id(q): i for i, q in enumerate(questions) if q.get("type") in ("mcq", "aptitude")}
    question_text = _parse_questions_for_verification(mcq_like)

    try:
        client = _client()
        response = client.chat.completions.create(
            model=settings.groq_model,
            messages=[
                {"role": "system", "content": VERIFY_SYSTEM},
                {"role": "user", "content": VERIFY_TEMPLATE.format(questions=question_text)},
            ],
            temperature=0.1,
            max_tokens=2000,
        )
        raw = response.choices[0].message.content or "{}"
        result = _extract_json(raw)
        results = result.get("results", [])
        for r in results:
            idx = r.get("index")
            is_correct = r.get("is_correct", True)
            verified_idx = r.get("verified_correct_index")
            if not is_correct and verified_idx is not None and 0 <= verified_idx <= 3:
                logger.warning(
                    "Answer verification corrected question index=%d: stored=%s → verified=%s. Explanation: %s",
                    idx, r.get("stored_correct_index"), verified_idx, r.get("explanation", ""),
                )
                for orig_q in mcq_like:
                    if indices.get(id(orig_q)) == idx:
                        orig_q["correct_answer"] = verified_idx
                        orig_q["_answer_verified"] = True
                        break
    except Exception as e:
        logger.error("Answer verification failed: %s", e)

    return questions


# ── Candidate Evaluation ─────────────────────────────────────────────────────

EVAL_SYSTEM = """You are a fair, expert technical evaluator.
Evaluate candidate submissions objectively.
Return ONLY valid JSON — no markdown, no code fences, no extra text."""

EVAL_TEMPLATE = """Evaluate the following candidate assessment submission.

Role: {role}
Assessment Type: {types}

CODE SUBMISSIONS:
{code_block}

MCQ ANSWERS:
{mcq_block}

PROCTORING SIGNALS:
{proctor_block}

Provide scores (0–100) and brief insights. Return JSON:
{{
  "technical_score": <0-100 float>,
  "code_quality_score": <0-100 float>,
  "mcq_score": <0-100 float>,
  "behavioral_score": <0-100 float>,
  "composite_score": <0-100 float>,
  "strengths": ["...", "..."],
  "improvements": ["...", "..."],
  "code_feedback": [{{"question": "...", "feedback": "...", "score": 0-100}}],
  "risk_flags": ["..."],
  "summary": "<2-3 sentence professional summary>"
}}"""


def evaluate_candidate(
    role: str,
    types: List[str],
    code_submissions: List[dict],
    mcq_answers: List[dict],
    proctoring_data: Optional[dict] = None,
) -> dict:
    """
    Call the configured Groq model to evaluate a candidate's full submission.
    Returns structured evaluation dict.
    """
    code_block = "\n\n".join(
        f"Q: {s.get('prompt', 'N/A')}\nLanguage: {s.get('language')}\n"
        f"Test Cases Passed: {s.get('passed_cases', '?')}/{s.get('total_cases', '?')}\n"
        f"Code:\n```\n{s.get('code', '')[:1500]}\n```"
        for s in code_submissions
    ) or "No code submissions."

    mcq_block = "\n".join(
        f"Q: {m.get('prompt', 'N/A')} | Answered: {m.get('answer_index')} "
        f"| Correct: {m.get('correct_index')} | {'✓' if m.get('is_correct') else '✗'}"
        for m in mcq_answers
    ) or "No MCQ answers."

    proctor_block = json.dumps(proctoring_data or {}, indent=2)

    prompt = EVAL_TEMPLATE.format(
        role=role,
        types=", ".join(types),
        code_block=code_block,
        mcq_block=mcq_block,
        proctor_block=proctor_block,
    )

    try:
        client = _client()
        response = client.chat.completions.create(
            model=settings.groq_model,
            messages=[
                {"role": "system", "content": EVAL_SYSTEM},
                {"role": "user", "content": prompt},
            ],
            temperature=0.2,
            max_tokens=3000,
        )
        raw = response.choices[0].message.content or "{}"
        try:
            return _extract_json(raw)
        except json.JSONDecodeError:
            logger.error("AI returned malformed JSON: %s", raw[:500])
            return {
                "technical_score": 0,
                "code_quality_score": 0,
                "mcq_score": 0,
                "behavioral_score": 0,
                "composite_score": 0,
                "result": "FAIL",
                "strengths": [],
                "improvements": [],
                "code_feedback": [],
                "risk_flags": ["AI evaluation failed to parse response"],
                "summary": "Evaluation could not be completed due to a system error.",
            }
    except Exception as e:
        logger.error("Evaluation failed: %s", e)
        mcq_count = len([m for m in mcq_answers if m.get("is_correct")])
        mcq_total = len(mcq_answers)
        mcq_pct = (mcq_count / mcq_total * 100) if mcq_total else 0
        code_passed = sum(s.get("passed_cases", 0) for s in code_submissions)
        code_total = sum(s.get("total_cases", 0) for s in code_submissions)
        code_pct = (code_passed / code_total * 100) if code_total else 0
        composite = round((mcq_pct * 0.4 + code_pct * 0.6), 1)
        return {
            "technical_score": round(code_pct, 1),
            "code_quality_score": round(code_pct, 1),
            "mcq_score": round(mcq_pct, 1),
            "behavioral_score": 50.0,
            "composite_score": composite,
            "result": "FAIL",
            "strengths": [],
            "improvements": [],
            "code_feedback": [],
            "risk_flags": ["AI evaluation unavailable; scored based on test case pass rate"],
            "summary": f"Scored {composite}/100 using test case pass rate (AI unavailable). "
                       f"Code: {code_passed}/{code_total} passed, MCQ: {mcq_count}/{mcq_total} correct.",
        }


# ── Adaptive Difficulty ───────────────────────────────────────────────────────

def next_question_difficulty(current_score: float) -> str:
    """IRT-inspired adaptive difficulty selection."""
    if current_score >= 0.80:
        return "hard"
    elif current_score >= 0.50:
        return "medium"
    else:
        return "easy"
