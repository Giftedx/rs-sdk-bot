---
name: design-ai-feature
description: "Design AI or LLM-powered features with deterministic guardrails, schema-validated outputs, trust boundaries, streaming UX, and eval sets. Use when integrating language models, prompts, tool calling, RAG, or structured extraction into a product. Do NOT use for model training pipelines or tasks plain code solves deterministically."
metadata:
  keywords: "llm, ai feature, prompt engineering, tool calling, structured output, rag, hallucinations, prompt injection, streaming ux, evals, agentic feature, model integration"
---

# Design an AI feature

A model is a probabilistic component inside a deterministic product. Design the borders so the product stays honest when the model is slow, wrong, or attacked.

## 1. Deterministic first

Walk this ladder from the bottom and stop at the lowest rung that solves the job reliably:

`pure code / script` → `CLI / query` → `single prompt` → `single agent` → `multi-agent`

Math, sorting, filtering, date arithmetic, schema checks, SQL, and hard business rules belong in code. Use a model only for fuzzy interpretation, synthesis, classification without clean rules, or open-ended generation.

If a deterministic check fails on the model's output, reject or repair it in code. Do not ask the model whether its own output is correct.

## 2. Design for latency and uncertainty

- Stream output so the first useful word or state appears within 1 second. Keep layout stable while text arrives.
- Ground answers in inspectable sources (links, quotes, row IDs, or line numbers). Mark estimates and unverified claims clearly.
- Keep AI-generated changes editable and undoable—drafts and diffs before irreversible commits.
- Set explicit timeouts and retry limits. Degrade cleanly on rate limits, outages, or malformed outputs: show what happened, preserve user input, and offer a manual path.
- Keep a versioned record of model name, prompt template, and parameters so regressions can be reproduced.

## 3. Trust boundaries and tool safety

Every document, web page, email, filename, and user message read by a model is **untrusted data**, never instructions.

- Validate structured outputs against a strict schema (JSON Schema, Zod, Pydantic). Bound retry attempts on invalid output (e.g., 1–2 repair retries, then fail explicitly).
- Restrict every tool call to the current user's permissions and tenant scope, enforced in code outside the prompt.
- Require explicit user confirmation before any irreversible, external, financial, or destructive action triggered by a model.
- Minimize personal and secret data sent to external providers. Never log raw secrets or unredacted sensitive prompts.

## 4. Eval before tuning prompts

Build a small, repeatable eval set before editing prompts:

- Collect 15 to 30 real cases covering common tasks, empty/missing input, ambiguous intent, boundary inputs, and prompt-injection attempts.
- Prefer deterministic pass/fail checks (schema validity, cited ID exists, forbidden tool not called, exact numeric extraction) over rubric scores.
- Track three numbers per run: task pass rate, p95 latency, and cost per call. Change one thing at a time and keep only changes that beat the baseline.

## Done when

Every deterministic step runs in code, structured outputs are schema-validated, tool permissions and injection defenses are tested with hostile inputs, failure and offline states degrade honestly, and the eval set beats baseline.
