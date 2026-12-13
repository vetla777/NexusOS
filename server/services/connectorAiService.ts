import { GoogleGenAI, Type } from '@google/genai';
import type {
  ConnectorMappingRule,
  ConnectorSyncErrorItem,
  ConnectorTargetEntity,
  MappingTransformType,
} from '../../src/types/nexus.ts';
import { TARGET_ENTITY_FIELDS } from '../connectors/types.ts';
import { inferMappingRules } from '../connectors/normalizationEngine.ts';
import { getGeminiApiKey, getGeminiModel } from '../config/gemini.ts';

export type ConnectorAiTask =
  | 'SUGGEST_MAPPINGS'
  | 'CLASSIFY_SCHEMA'
  | 'EXPLAIN_ERRORS'
  | 'MATCH_RECORDS';

export interface ConnectorAiAssistResult {
  task: ConnectorAiTask;
  modelUsed: string;
  recommendedEntity?: ConnectorTargetEntity;
  suggestedRules?: ConnectorMappingRule[];
  explanation: string;
  recommendations: string[];
  caveat: string;
}

export async function assistConnectorWithGemini(params: {
  task: ConnectorAiTask;
  targetEntity: ConnectorTargetEntity;
  headers: string[];
  sampleRows?: Array<Record<string, unknown>>;
  errors?: ConnectorSyncErrorItem[];
  existingEntityNames?: string[];
  geminiModel?: string;
}): Promise<ConnectorAiAssistResult> {
  const apiKey = getGeminiApiKey();
  const model = getGeminiModel(params.geminiModel);
  const deterministicRules = inferMappingRules(params.headers, params.targetEntity);
  const caveat = 'AI connector assistance is read-only and advisory; mappings and merges require user review before data writes.';

  if (!apiKey) {
    return {
      task: params.task,
      modelUsed: 'deterministic-fallback',
      recommendedEntity: params.targetEntity,
      suggestedRules: deterministicRules,
      explanation:
        params.task === 'EXPLAIN_ERRORS'
          ? `Found ${(params.errors || []).length} validation/conflict notice(s). Verify required columns and date/number formats before re-running.`
          : `Generated ${deterministicRules.length} schema mapping rule(s) using deterministic header matching.`,
      recommendations: [
        'Review each target field mapping and default value in the Mapping Preview table.',
        'Use Preview Synchronization before committing writes to verify Added vs Updated vs Skipped counts.',
      ],
      caveat,
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  const schemaSpecs = TARGET_ENTITY_FIELDS[params.targetEntity];
  const compactSamples = (params.sampleRows || []).slice(0, 2);

  try {
    if (params.task === 'SUGGEST_MAPPINGS') {
      const response = await ai.models.generateContent({
        model,
        contents: `You are a Principal Integration Data Engineer assisting with field mapping into NexusOS.
Target Entity: ${params.targetEntity}
Target Canonical Fields: ${JSON.stringify(schemaSpecs)}
Detected Source Headers: ${JSON.stringify(params.headers)}
Two Sample Source Rows (read-only): ${JSON.stringify(compactSamples)}

Return a JSON object with:
- explanation (string)
- recommendations (array of strings)
- rules (array of { sourceField, targetField, transform, required }) where transform is one of DIRECT, STRING, NUMBER, BOOLEAN, DATE_ISO, CURRENCY_UPPER, UNIT_STANDARD, TX_TYPE.`,
        config: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              explanation: { type: Type.STRING },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
              rules: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sourceField: { type: Type.STRING },
                    targetField: { type: Type.STRING },
                    transform: { type: Type.STRING },
                    required: { type: Type.BOOLEAN },
                  },
                  required: ['sourceField', 'targetField', 'transform', 'required'],
                },
              },
            },
            required: ['explanation', 'recommendations', 'rules'],
          },
        },
      });
      const parsed = JSON.parse(response.text || '{}') as {
        explanation?: string;
        recommendations?: string[];
        rules?: ConnectorMappingRule[];
      };
      const validTransforms = new Set<MappingTransformType>([
        'DIRECT', 'STRING', 'NUMBER', 'BOOLEAN', 'DATE_ISO', 'CURRENCY_UPPER', 'UNIT_STANDARD', 'TX_TYPE',
      ]);
      const validTargets = new Set(schemaSpecs.map((s) => s.field));
      const cleanRules = (parsed.rules || [])
        .filter((r) => validTargets.has(r.targetField) && r.sourceField)
        .map((r) => ({
          sourceField: String(r.sourceField),
          targetField: String(r.targetField),
          transform: validTransforms.has(r.transform) ? r.transform : 'STRING',
          required: Boolean(r.required),
        }));

      return {
        task: params.task,
        modelUsed: model,
        recommendedEntity: params.targetEntity,
        suggestedRules: cleanRules.length > 0 ? cleanRules : deterministicRules,
        explanation: parsed.explanation || 'Suggested canonical field mappings based on source headers.',
        recommendations: parsed.recommendations || [],
        caveat,
      };
    }

    const response = await ai.models.generateContent({
      model,
      contents: `You are a Principal Data Integration Specialist.
Task: ${params.task}
Target Entity: ${params.targetEntity}
Headers: ${JSON.stringify(params.headers)}
Sample Rows: ${JSON.stringify(compactSamples)}
Errors/Conflicts: ${JSON.stringify((params.errors || []).slice(0, 12))}
Existing Entity Labels Sample: ${JSON.stringify((params.existingEntityNames || []).slice(0, 20))}

Provide a concise JSON response explaining the schema classification, error root causes, or record-matching recommendations without fabricating data.`,
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            recommendedEntity: { type: Type.STRING },
            explanation: { type: Type.STRING },
            recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['explanation', 'recommendations'],
        },
      },
    });
    const parsed = JSON.parse(response.text || '{}') as {
      recommendedEntity?: string;
      explanation?: string;
      recommendations?: string[];
    };
    const allowedEntities = new Set<ConnectorTargetEntity>([
      'sales', 'expenses', 'products', 'customers', 'suppliers', 'inventory', 'invoices', 'operationsTasks',
    ]);
    return {
      task: params.task,
      modelUsed: model,
      recommendedEntity: allowedEntities.has(parsed.recommendedEntity as ConnectorTargetEntity)
        ? (parsed.recommendedEntity as ConnectorTargetEntity)
        : params.targetEntity,
      explanation: parsed.explanation || 'Completed connector inspection.',
      recommendations: parsed.recommendations || [],
      caveat,
    };
  } catch {
    return {
      task: params.task,
      modelUsed: 'deterministic-fallback',
      recommendedEntity: params.targetEntity,
      suggestedRules: deterministicRules,
      explanation: 'Gemini request unavailable; returned deterministic schema analysis.',
      recommendations: ['Review schema rules and preview sync counts before committing.'],
      caveat,
    };
  }
}
