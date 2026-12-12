// DT-STYLE-02 — the HarnessMM sample card, authored as flow DSL exactly as a
// pasted AI reply would arrive. Rendering this in the Card style must
// reproduce the sample card element for element AND match its portrait
// composition: two titled columns split by a tan divider, a Tool/LLM loop on
// the left, a Tool → check → Saved plan → LLM loop on the right, olive and
// lavender return paths, LLM-calls squares, token meters, takeaways, and the
// footer citation bottom-left.

export const HARNESSMM_CARD_DSL = `diagram: flow
title: Automated bug fixing with AI agents
edges: orthogonal

ToolL -> LlmL
LlmL -> ToolL

ToolR -> Check
Check ->|yes| SavedPlan
Check ->|no| LlmR
edge Check -> LlmR { from: right to: right }
LlmR ->|adds a step| SavedPlan
edge LlmR -> SavedPlan { color: "#9589bc" }
SavedPlan ->|"runs next step, no LLM"| ToolR
edge SavedPlan -> ToolR { color: "#8a9a4b" }

node ToolL {
  type: process
  role: tool
  label: Tool
  system: "build, test, run"
  at: 68, 160
}

node LlmL {
  type: process
  role: model
  label: LLM
  system: thinks from scratch
  at: 68, 478
}

node ToolR {
  type: process
  role: tool
  label: Tool
  system: "build, test, run"
  at: 518, 160
}

node Check {
  type: decision
  label: "check passes?"
  at: 572, 296
}

node SavedPlan {
  type: plan
  role: check
  label: Saved plan
  plan: filled, filled, dashed, open, open
  at: 518, 450
}

node LlmR {
  type: process
  role: model
  label: LLM
  system: new decision only
  at: 540, 620
}

node ColL {
  type: columnhead
  label: Standard harness
  system: the LLM thinks after every step
  at: 65, 40
}

node ColR {
  type: columnhead
  color: "#9589bc"
  label: HarnessMM
  system: "reuses decisions, LLM only for new ones"
  at: 490, 40
}

node DividerCol {
  type: divider
  label: divider
  at: 452, 10
}

node Woken {
  type: caption
  color: "#c0847d"
  label: "LLM woken up 2×"
  at: 140, 690
}

node CallsL {
  type: calls
  label: LLM calls
  calls: 6
  filled: 2
  at: 95, 795
}

node MeterL {
  type: meter
  color: "#cb7c70"
  label: tokens per task
  value: "38.51k"
  fill: 45
  at: 68, 898
}

node TakeL {
  type: takeaway
  tone: bad
  label: wakes the LLM even when the next step is already known
  at: 65, 1000
}

node CallsR {
  type: calls
  label: LLM calls
  calls: 6
  filled: 1
  dot: 3
  at: 545, 800
}

node MeterR {
  type: meter
  color: "#94b37b"
  label: tokens per task
  value: "11.61k"
  fill: 12
  at: 518, 898
}

node TakeR {
  type: takeaway
  tone: good
  label: the LLM only handles decisions that are actually new
  at: 540, 1005
}

node Footer {
  type: citation
  label: "arXiv 2610.32813 · Tsinghua + Microsoft Research Asia"
  at: 8, 1136
}

edge ToolL -> LlmL { label: "result" from: bottom to: top }
edge LlmL -> ToolL { label: "next step" from: top to: bottom }
edge ToolR -> Check { label: "result" from: bottom to: top }
`;
