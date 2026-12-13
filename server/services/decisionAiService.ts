import { GoogleGenAI, Type } from '@google/genai';
import type {
  BusinessDecision,
  DecisionAssumption,
  DecisionEvidenceRecord,
  DecisionLesson,
  DecisionOutcomeMetric,
  DecisionReview,
  DecisionSnapshot,
} from '../../src/types/nexus.ts';
import { findSimilarDecisions } from '../engines/decisionMemoryEngine.ts';

export interface DecisionAdvisorResult {
  answer: string;
  modelUsed: string;
  citedDecisionIds: string[];
  keyLessons: string[];
  caveat: string;
}

export async function summarizeDecisionWithGemini(params: {
  decision: BusinessDecision;
  evidence: DecisionEvidenceRecord[];
  assumptions: DecisionAssumption[];
  outcomes: DecisionOutcomeMetric[];
  snapshot?: DecisionSnapshot;
  reviews: DecisionReview[];
  geminiModel?: string;
}): Promise<{ summary: string; modelUsed: string }> {
  const { decision, evidence, assumptions, outcomes, snapshot, reviews } = params;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = params.geminiModel || process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

  const fallback = [
    `Decision ${decision.id} ("${decision.title}", ${decision.category}) recorded on ${decision.decisionDate} by ${decision.decisionOwnerLabel}.`,
    `Problem: ${decision.problemStatement}`,
    `Expected Outcome: ${decision.expectedOutcomeSummary}`,
    `Evidence items: ${evidence.length}, Assumptions: ${assumptions.length} (${assumptions.filter((a) => a.validationStatus === 'INVALIDATED').length} invalidated), Outcomes tracked: ${outcomes.length}, Verdict: ${decision.verdict}.`,
  ].join(' ');

  if (!apiKey) {
    return { summary: fallback, modelUsed: 'deterministic-fallback' };
  }

  const ai = new GoogleGenAI({ apiKey });
  try {
    const response = await ai.models.generateContent({
      model,
      contents: `Summarize this institutional business decision accurately for executive memory.
STRICT GROUNDING RULES:
- Cite only facts present in the payload below. Never invent metrics, dates, or outcomes.
- Distinguish expected outcomes from recorded actual outcomes and note confounding factors.
- Explicitly mention the decision ID (${decision.id}).

Payload:
${JSON.stringify({
  decision: {
    id: decision.id,
    title: decision.title,
    category: decision.category,
    date: decision.decisionDate,
    owner: decision.decisionOwnerLabel,
    status: decision.status,
    verdict: decision.verdict,
    problem: decision.problemStatement,
    expected: decision.expectedOutcomeSummary,
  },
  evidence: evidence.map((e) => ({ title: e.title, type: e.evidenceType, summary: e.summary })),
  assumptions: assumptions.map((a) => ({ statement: a.statement, status: a.validationStatus })),
  snapshotMetrics: snapshot?.metrics || null,
  outcomes: outcomes.map((o) => ({ label: o.metricLabel, expected: o.expectedValue, actual: o.actualValue, variancePct: o.variancePct, status: o.status })),
  reviews: reviews.map((r) => ({ verdict: r.verdict, notes: r.assessmentNotes, confounding: r.confoundingFactorsNote })),
})}`,
      config: { temperature: 0.1 },
    });
    return {
      summary: (response.text || '').trim() || fallback,
      modelUsed: model,
    };
  } catch {
    return { summary: fallback, modelUsed: 'deterministic-fallback' };
  }
}

export async function askDecisionAdvisorWithGemini(params: {
  question: string;
  decisions: BusinessDecision[];
  assumptions: DecisionAssumption[];
  outcomes: DecisionOutcomeMetric[];
  lessons: DecisionLesson[];
  geminiModel?: string;
}): Promise<DecisionAdvisorResult> {
  const { question, decisions, assumptions, outcomes, lessons } = params;
  const caveat =
    'Precedent analysis reflects recorded historical decisions and observed subsequent outcomes; correlation in past periods does not guarantee future causation.';

  const matches = findSimilarDecisions({
    queryText: question,
    decisions,
    outcomes,
    limit: 6,
  });

  if (decisions.length === 0 || matches.length === 0) {
    return {
      answer:
        'No matching historical business decisions were found in this workspace yet. Record decisions with assumptions, context snapshots, and follow-up dates to build institutional precedent memory.',
      modelUsed: 'deterministic-fallback',
      citedDecisionIds: [],
      keyLessons: [],
      caveat,
    };
  }

  const citedIds = matches.map((m) => m.decision.id);
  const relevantAssumptions = assumptions.filter((a) => citedIds.includes(a.decisionId));
  const relevantLessons = lessons.filter((l) => citedIds.includes(l.decisionId));

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = params.geminiModel || process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

  const deterministicAnswer = matches
    .map(
      (m) =>
        `[${m.decision.id}] "${m.decision.title}" (${m.decision.decisionDate}, ${m.decision.category}, Verdict: ${m.decision.verdict}) — ${m.outcomesSummary}.`,
    )
    .join('\n');

  if (!apiKey) {
    return {
      answer: `Relevant historical decisions for "${question}":\n${deterministicAnswer}`,
      modelUsed: 'deterministic-fallback',
      citedDecisionIds: citedIds,
      keyLessons: relevantLessons.map((l) => `${l.title}: ${l.summary}`).slice(0, 4),
      caveat,
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  try {
    const response = await ai.models.generateContent({
      model,
      contents: `You are the NexusOS Institutional Decision Advisor.
Question: "${question}"

Grounded Precedent Records (ONLY cite from these records; always cite exact Decision IDs like [dec_...]):
${JSON.stringify(
  matches.map((m) => ({
    id: m.decision.id,
    title: m.decision.title,
    category: m.decision.category,
    decisionDate: m.decision.decisionDate,
    status: m.decision.status,
    verdict: m.decision.verdict,
    problemStatement: m.decision.problemStatement,
    expectedOutcomeSummary: m.decision.expectedOutcomeSummary,
    outcomesSummary: m.outcomesSummary,
    assumptions: relevantAssumptions
      .filter((a) => a.decisionId === m.decision.id)
      .map((a) => ({ statement: a.statement, status: a.validationStatus })),
    lessons: relevantLessons
      .filter((l) => l.decisionId === m.decision.id)
      .map((l) => ({ title: l.title, summary: l.summary, guidance: l.actionableGuidance })),
  })),
)}

Return JSON with:
- answer (clear synthesis citing exact decision IDs, what happened vs expected, and whether assumptions held)
- citedDecisionIds (array of exact IDs used from the context)
- keyLessons (array of short actionable takeaways grounded in the records)`,
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING },
            citedDecisionIds: { type: Type.ARRAY, items: { type: Type.STRING } },
            keyLessons: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['answer', 'citedDecisionIds', 'keyLessons'],
        },
      },
    });
    const parsed = JSON.parse(response.text || '{}') as {
      answer?: string;
      citedDecisionIds?: string[];
      keyLessons?: string[];
    };
    const validIds = new Set(citedIds);
    const verifiedCitations = (parsed.citedDecisionIds || []).filter((id) => validIds.has(id));
    return {
      answer: parsed.answer || deterministicAnswer,
      modelUsed: model,
      citedDecisionIds: verifiedCitations.length > 0 ? verifiedCitations : citedIds,
      keyLessons: parsed.keyLessons || relevantLessons.map((l) => l.summary).slice(0, 4),
      caveat,
    };
  } catch {
    return {
      answer: `Relevant historical decisions:\n${deterministicAnswer}`,
      modelUsed: 'deterministic-fallback',
      citedDecisionIds: citedIds,
      keyLessons: relevantLessons.map((l) => l.summary).slice(0, 4),
      caveat,
    };
  }
}
