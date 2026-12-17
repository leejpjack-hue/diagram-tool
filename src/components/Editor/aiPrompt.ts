// DT-AI-17 / DT-AI-COST-01 — one fixed plain-text instruction the user pastes
// into any chat AI (ChatGPT, Claude, Grok, …) so the answer lands in Type
// steps. No AI is ever called by the app: this is copy-only.
// The worked example at the end (after the "Example" line) must stay parseable
// by plainStepsToDSL — copyAiPrompt.test.tsx round-trips it to keep the two
// in sync. Keep the whole constant ≤ 1500 characters (asserted in tests).
//
// Token budget (DT-AI-COST-01): at most 60% of the previous 269 o200k_base
// tokens, i.e. 161. This text is 625 characters and measures 160 o200k_base
// tokens (59.5%). Re-measure with o200k_base if the wording changes.
export const AI_PROMPT_TEXT = `Reply in Type steps, not Mermaid or JSON. One step per line, in order. No numbering, headings, or extra text.
then: Do this, then Do that. If condition then step else step.
go back to step. Also back to, repeat from, retry from.
A and at the same time B. Also in parallel with, meanwhile.
Human:, User:, Model:, Assistant:, AI:, Tool:, Check:, System:.
Data:, Memory:, DB:, File: (File: is a document). No role word on that line.
Why-note after " — ".
Example:
Model: read the support ticket
Draft a reply — reuse the last 3 tickets
then Send the reply
If it bounces then Retry once else Flag for review
Tool: log the outcome`;
