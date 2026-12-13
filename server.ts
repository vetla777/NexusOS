import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import express from 'express';
import fs from 'fs';
import path from 'path';
import type {
  AgentType,
  SimulationParameters,
  UserRole,
  WorkspaceDataset,
} from './src/types/nexus.ts';
import {
  requireFirebaseAuth,
  verifyWorkspaceMembership,
  WorkspaceAuthError,
  type AuthenticatedRequest,
} from './server/middleware/auth.ts';
import { computeWorkspaceMetrics } from './server/engines/metricsEngine.ts';
import {
  runDeterministicSimulation,
  SimulationValidationError,
} from './server/engines/simulationEngine.ts';
import {
  runStatisticalForecast,
  type ForecastMethod,
  type ForecastMetric,
} from './server/engines/forecastEngine.ts';
import {
  explainSimulationWithGemini,
  exploreDigitalTwinWithGemini,
  extractPdfInvoiceWithGemini,
  runBusinessAssistantQuery,
  runSpecializedAgent,
  type StructuredSimulationExplanation,
} from './server/services/agentOrchestrator.ts';
import { classifyGeminiError, getGeminiApiKey, getGeminiModel } from './server/config/gemini.ts';
import type {
  WorkflowApproval,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowExecution,
  WorkflowNode,
} from './src/types/nexus.ts';
import {
  approveWorkflowAction,
  createWorkflow,
  discoverWorkflowOpportunities,
  executeWorkflow,
  getStarterWorkflowTemplates,
  pauseWorkflow,
  publishWorkflow,
  rejectWorkflowAction,
  resumeWorkflow,
  simulateWorkflow,
  updateWorkflow,
  validateWorkflow,
  WorkflowEngineError,
  type WorkflowActorContext,
} from './server/engines/workflowEngine.ts';
import {
  analyzeWorkflowWithGemini,
  generateWorkflowFromNaturalLanguage,
} from './server/services/workflowAiService.ts';
import type { RiskAlert } from './src/types/nexus.ts';
import {
  buildSyntheticRiskDemoScenario,
  evaluateWorkspaceRisks,
  RiskEngineError,
  runRiskPredictions,
  validateRiskWorkspaceAndDataQuality,
  type RiskActorContext,
} from './server/engines/riskEngine.ts';
import { investigateRiskWithGemini } from './server/services/riskAiService.ts';
import type {
  KnowledgeDocument,
  KnowledgeEntityType,
  KnowledgeRelationBasis,
} from './src/types/nexus.ts';
import {
  applyEntityResolutionDecision,
  extractStateFromDataset,
  KnowledgeGraphError,
  queryKnowledgeGraph,
  resolveKnowledgeFactContradiction,
  syncKnowledgeGraphFromWorkspace,
  validateKnowledgeWorkspaceContext,
  type KnowledgeActorContext,
} from './server/engines/knowledgeGraphEngine.ts';
import {
  askKnowledgeAssistantWithGemini,
  extractKnowledgeFromDocumentWithGemini,
} from './server/services/knowledgeAiService.ts';
import type {
  Portfolio,
  VoicePendingAction,
  VoiceResponseMode,
} from './src/types/nexus.ts';
import {
  converseWithVoiceAssistant,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
  validateAndPrepareVoiceActionExecution,
  VoiceServiceError,
  type VoiceHistoryTurnInput,
} from './server/services/voiceAssistantService.ts';
import {
  PortfolioAuthError,
  verifyPortfolioAccess,
  verifyPortfolioWorkspaceAuthorization,
} from './server/middleware/portfolioAuth.ts';
import {
  evaluatePortfolioMetrics,
  PortfolioEngineError,
  type PortfolioCompanyInput,
} from './server/engines/portfolioEngine.ts';
import {
  askPortfolioExecutiveAgent,
  PortfolioAiError,
} from './server/services/portfolioAiService.ts';
import type {
  BusinessDecision,
  ConnectorMappingRule,
  ConnectorSyncErrorItem,
  ConnectorTargetEntity,
  DataConnector,
  DecisionAssumption,
  DecisionEvidenceRecord,
  DecisionLesson,
  DecisionOutcomeMetric,
  DecisionReview,
  DecisionSnapshot,
} from './src/types/nexus.ts';
import {
  CONNECTOR_CATALOG,
  getConnectorAdapter,
} from './server/connectors/adapters.ts';
import { TARGET_ENTITY_FIELDS } from './server/connectors/types.ts';
import { inferMappingRules } from './server/connectors/normalizationEngine.ts';
import {
  createSignedOAuthState,
  getConnectorCredential,
  maskSecret,
  storeConnectorCredential,
  verifySignedOAuthState,
  verifyWebhookHmacSignature,
} from './server/services/secretVault.ts';
import { assistConnectorWithGemini, type ConnectorAiTask } from './server/services/connectorAiService.ts';
import {
  analyzeDecisionLessons,
  buildDecisionKnowledgeGraphEntries,
  buildFollowUpReminders,
  captureDecisionSnapshot,
  evaluateDecisionOutcome,
  findSimilarDecisions,
} from './server/engines/decisionMemoryEngine.ts';
import {
  askDecisionAdvisorWithGemini,
  summarizeDecisionWithGemini,
} from './server/services/decisionAiService.ts';
import type { BusinessEventType } from './src/types/nexus.ts';
import { dispatchBusinessEvent, EventBusError } from './server/engines/eventBusEngine.ts';
import { runTwelveStepEcosystemDemo } from './server/engines/ecosystemDemoEngine.ts';

const PORT = Number(process.env.PORT) || 3000;

function canRunAgent(role: UserRole, agentType: AgentType): boolean {
  if (role === 'ADMIN' || role === 'OWNER' || role === 'ANALYST') return true;
  if (role === 'OPERATIONS_MANAGER') {
    return agentType === 'INVENTORY' || agentType === 'OPERATIONS';
  }
  return false;
}

const MAX_DATASET_RECORDS = 25000;
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB decoded limit

function createUidRateLimiter(windowMs: number, maxRequests: number, label: string) {
  const buckets = new Map<string, number[]>();
  return (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    const key = req.user?.uid || req.ip || 'anonymous';
    const now = Date.now();
    const recent = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `Rate limit exceeded for ${label}. Please wait ${retryAfterSeconds}s before retrying.`,
        retryAfterSeconds,
      });
      return;
    }
    recent.push(now);
    buckets.set(key, recent);
    // Prune stale buckets periodically when map grows
    if (buckets.size > 500) {
      for (const [k, timestamps] of buckets.entries()) {
        if (timestamps.every((ts) => now - ts >= windowMs)) buckets.delete(k);
      }
    }
    next();
  };
}

function countDatasetRecords(dataset: WorkspaceDataset): number {
  const keys: Array<keyof WorkspaceDataset> = [
    'products',
    'customers',
    'suppliers',
    'sales',
    'expenses',
    'invoices',
    'inventory',
    'inventoryMovements',
    'purchaseOrders',
    'operationsTasks',
    'imports',
    'scenarios',
    'forecasts',
    'insights',
    'agentRuns',
    'recommendations',
    'auditLogs',
    'businessRelationships',
    'workflowDefinitions',
    'workflowVersions',
    'workflowTriggers',
    'workflowExecutions',
    'workflowExecutionSteps',
    'workflowApprovals',
    'workflowSuggestions',
    'workflowTemplates',
    'riskAssessments',
    'riskEvents',
    'riskModels',
    'riskRules',
    'riskAlerts',
    'riskInvestigations',
    'riskMitigationPlans',
    'riskHistory',
    'knowledgeEntities',
    'knowledgeRelationships',
    'knowledgeEvidence',
    'knowledgeDocuments',
    'knowledgeFacts',
    'knowledgeHistory',
    'entityResolutionCandidates',
    'voiceSessions',
    'connectors',
    'connectorMappings',
    'connectorSyncRuns',
    'connectorWebhookEvents',
    'businessDecisions',
    'decisionEvidence',
    'decisionAssumptions',
    'decisionAlternatives',
    'decisionSnapshots',
    'decisionOutcomeMetrics',
    'decisionReviews',
    'decisionLessons',
    'decisionHistory',
    'businessEvents',
  ];
  let total = 0;
  for (const key of keys) {
    const val = dataset[key];
    if (Array.isArray(val)) total += val.length;
  }
  return total;
}

function validateWorkspacePayload(
  workspaceId: unknown,
  dataset: unknown,
): { ok: true; workspaceId: string; dataset: WorkspaceDataset } | { ok: false; status: number; error: string } {
  if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim())) {
    return { ok: false, status: 400, error: 'Valid workspaceId is required.' };
  }
  if (!dataset || typeof dataset !== 'object' || Array.isArray(dataset)) {
    return { ok: false, status: 400, error: 'Valid workspace dataset payload is required.' };
  }
  const cleanWs = workspaceId.trim();
  const ds = dataset as WorkspaceDataset;
  if (ds.profile?.workspaceId && ds.profile.workspaceId !== cleanWs) {
    return { ok: false, status: 403, error: 'Dataset workspaceId does not match target workspaceId.' };
  }
  if (countDatasetRecords(ds) > MAX_DATASET_RECORDS) {
    return {
      ok: false,
      status: 400,
      error: `Dataset exceeds maximum per-request limit (${MAX_DATASET_RECORDS} records).`,
    };
  }
  return { ok: true, workspaceId: cleanWs, dataset: ds };
}

function validatePdfBase64Payload(
  rawBase64: string,
): { ok: true; cleanBase64: string } | { ok: false; error: string } {
  const cleanBase64 = rawBase64.replace(/\s+/g, '');
  if (!cleanBase64 || cleanBase64.length > Math.ceil((MAX_PDF_BYTES * 4) / 3) + 16) {
    return { ok: false, error: 'PDF file exceeds the 10 MB limit or is empty.' };
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    return { ok: false, error: 'Invalid base64 encoding for PDF document.' };
  }
  const decoded = Buffer.from(cleanBase64, 'base64');
  if (decoded.byteLength < 8 || decoded.byteLength > MAX_PDF_BYTES) {
    return { ok: false, error: 'PDF payload size must be between 8 bytes and 10 MB.' };
  }
  const header = decoded.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    return { ok: false, error: 'Uploaded file does not have a valid %PDF- file signature.' };
  }
  return { ok: true, cleanBase64 };
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  // Return structured JSON errors for oversized or malformed JSON bodies
  app.use(
    (
      err: { type?: string; status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err && err.type === 'entity.too.large') {
        res.status(413).json({ error: 'Request payload exceeds the 15 MB server limit.' });
        return;
      }
      if (err && err.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'Malformed JSON request body.' });
        return;
      }
      next(err);
    },
  );

  const aiRateLimiter = createUidRateLimiter(60_000, 20, 'AI endpoints');
  const computeRateLimiter = createUidRateLimiter(60_000, 60, 'analytics compute endpoints');

  // Public health check (no sensitive config exposed)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'NexusOS Decision Engine',
      modelConfigured: Boolean(getGeminiApiKey()),
      modelName: getGeminiModel(),
    });
  });

  // Protected server-side deterministic metrics verification endpoint
  app.post('/api/metrics/compute', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, dataset, referenceDate } = req.body as {
        workspaceId?: string;
        dataset?: WorkspaceDataset;
        referenceDate?: string;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);

      const safeRefDate =
        typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
          ? referenceDate
          : undefined;
      const summary = computeWorkspaceMetrics(check.dataset, safeRefDate);
      res.json(summary);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Metrics calculation error.' });
    }
  });

  // Protected deterministic What-If Simulation endpoint (+ optional structured Gemini explanation)
  app.post('/api/simulate', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, scenarioName, parameters, dataset, includeAiExplanation } = req.body as {
        workspaceId?: string;
        scenarioName?: string;
        parameters?: SimulationParameters;
        dataset?: WorkspaceDataset;
        includeAiExplanation?: boolean;
      };

      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
        res.status(400).json({ error: 'Valid simulation parameters object is required.' });
        return;
      }
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (member.role === 'VIEWER') {
        res.status(403).json({ error: 'Viewer role cannot execute scenario simulations.' });
        return;
      }

      const result = runDeterministicSimulation(check.dataset, parameters);
      let aiExplanation = '';
      let structuredExplanation: StructuredSimulationExplanation | null = null;
      let aiError: string | null = null;

      if (includeAiExplanation) {
        if (!getGeminiApiKey()) {
          aiError = 'GEMINI_API_KEY is not configured; deterministic simulation succeeded without AI narrative.';
        } else {
          try {
            const cleanScenarioName =
              typeof scenarioName === 'string' && scenarioName.trim()
                ? scenarioName.trim().slice(0, 160)
                : 'Untitled Scenario';
            structuredExplanation = await explainSimulationWithGemini(
              cleanScenarioName,
              result,
              check.dataset.profile?.currency || 'USD',
            );
            aiExplanation = `${structuredExplanation.summary} Driver: ${structuredExplanation.whyItChanged}`;
          } catch (aiErr) {
            const classified = classifyGeminiError(aiErr);
            aiError = classified.message;
          }
        }
      }

      res.json({ ...result, aiExplanation, structuredExplanation, aiError });
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof SimulationValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Simulation failed.' });
    }
  });

  // Protected Statistical Baseline Forecast endpoint
  app.post('/api/forecast', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, metric, horizonMonths, method, dataset } = req.body as {
        workspaceId?: string;
        metric?: ForecastMetric;
        horizonMonths?: number;
        method?: ForecastMethod;
        dataset?: WorkspaceDataset;
      };
      if (!metric) {
        res.status(400).json({ error: 'metric is required.' });
        return;
      }
      const allowedMetrics: ForecastMetric[] = [
        'revenue',
        'operatingExpenses',
        'demandUnits',
        'cashRequirement',
      ];
      if (!allowedMetrics.includes(metric)) {
        res.status(400).json({ error: 'Unsupported forecast metric.' });
        return;
      }

      const allowedMethods: ForecastMethod[] = ['auto', 'moving_average', 'linear_trend', 'seasonal'];
      const chosenMethod: ForecastMethod = method || 'auto';
      if (!allowedMethods.includes(chosenMethod)) {
        res.status(400).json({ error: 'Unsupported forecast method.' });
        return;
      }

      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);

      const safeHorizon =
        typeof horizonMonths === 'number' && Number.isFinite(horizonMonths)
          ? Math.max(1, Math.min(24, Math.round(horizonMonths)))
          : 3;
      const forecast = runStatisticalForecast(check.dataset, metric, safeHorizon, chosenMethod);
      res.json(forecast);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Forecasting failed.' });
    }
  });

  // Protected Multi-Agent AI Command Center execution endpoint
  app.post('/api/ai/agent', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, agentType, task, dataset } = req.body as {
        workspaceId?: string;
        agentType?: AgentType;
        task?: string;
        dataset?: WorkspaceDataset;
      };

      const validAgents: AgentType[] = ['FINANCE', 'INVENTORY', 'CUSTOMER', 'OPERATIONS', 'EXECUTIVE'];
      if (!agentType || !validAgents.includes(agentType)) {
        res.status(400).json({ error: 'Valid agentType is required.' });
        return;
      }
      if (!task || typeof task !== 'string' || task.trim().length < 3 || task.length > 1000) {
        res.status(400).json({ error: 'Task description (3-1000 chars) is required.' });
        return;
      }
      const check = validateWorkspacePayload(workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (!canRunAgent(member.role, agentType)) {
        res.status(403).json({
          error: `Role "${member.role}" is not permitted to execute the ${agentType} agent.`,
        });
        return;
      }

      const result = await runSpecializedAgent(agentType, task.trim(), check.dataset, {
        workspaceId: member.workspaceId,
        uid: member.uid,
        userRole: member.role,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // Protected Conversational Business Assistant endpoint
  app.post('/api/ai/assistant', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, question, dataset } = req.body as {
        workspaceId?: string;
        question?: string;
        dataset?: WorkspaceDataset;
      };
      if (!question || typeof question !== 'string' || question.trim().length < 2 || question.length > 1000) {
        res.status(400).json({ error: 'Question (2-1000 chars) is required.' });
        return;
      }
      const check = validateWorkspacePayload(workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);

      const result = await runBusinessAssistantQuery(question.trim(), check.dataset, {
        workspaceId: member.workspaceId,
        uid: member.uid,
        userRole: member.role,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // Protected Business Digital Twin AI Exploration endpoint
  app.post('/api/twin/explore', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, question, focusNodeId, dataset } = req.body as {
        workspaceId?: string;
        question?: string;
        focusNodeId?: string;
        dataset?: WorkspaceDataset;
      };
      if (!question || typeof question !== 'string' || question.trim().length < 2 || question.length > 1000) {
        res.status(400).json({ error: 'Question (2-1000 chars) is required.' });
        return;
      }
      const check = validateWorkspacePayload(workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);

      const safeFocusNodeId =
        typeof focusNodeId === 'string' && focusNodeId.trim().length > 0 && focusNodeId.length <= 128
          ? focusNodeId.trim()
          : undefined;

      const exploration = await exploreDigitalTwinWithGemini(
        question.trim(),
        check.dataset,
        safeFocusNodeId,
      );
      res.json(exploration);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // Protected PDF Invoice Extraction endpoint (requires user confirmation before saving)
  app.post('/api/ai/extract-pdf', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, base64Data, mimeType, fileName } = req.body as {
        workspaceId?: string;
        base64Data?: string;
        mimeType?: string;
        fileName?: string;
      };
      if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim())) {
        res.status(400).json({ error: 'Valid workspaceId is required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (!['ADMIN', 'OWNER', 'ANALYST'].includes(member.role)) {
        res.status(403).json({ error: 'Your role cannot import or extract invoice records.' });
        return;
      }
      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'base64Data is required.' });
        return;
      }
      if (mimeType !== 'application/pdf') {
        res.status(400).json({ error: 'Only application/pdf documents are accepted for PDF extraction.' });
        return;
      }
      const pdfCheck = validatePdfBase64Payload(base64Data);
      if (!pdfCheck.ok) {
        res.status(400).json({ error: pdfCheck.error });
        return;
      }
      const safeFileName =
        typeof fileName === 'string' && fileName.trim()
          ? fileName.replace(/[\r\n<>]/g, '').trim().slice(0, 120)
          : 'invoice.pdf';

      const extracted = await extractPdfInvoiceWithGemini(
        pdfCheck.cleanBase64,
        mimeType,
        safeFileName,
      );
      res.json(extracted);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // --- Module 06: Autonomous Workflow Builder Endpoints ---

  const buildWorkflowCtx = (
    member: { workspaceId: string; uid: string; role: UserRole },
    dataset?: WorkspaceDataset,
    ownerOverride?: string,
    authorizedUidsOverride?: string[],
  ): WorkflowActorContext => {
    const ownerId =
      ownerOverride ||
      dataset?.profile?.ownerId ||
      dataset?.workflowDefinitions?.[0]?.ownerId ||
      member.uid;
    const authSet = new Set<string>([member.uid, ownerId, ...(authorizedUidsOverride || [])]);
    if (dataset?.profile?.authorizedUids) {
      for (const u of dataset.profile.authorizedUids) authSet.add(u);
    }
    return {
      workspaceId: member.workspaceId,
      uid: member.uid,
      userRole: member.role,
      ownerId,
      authorizedUids: Array.from(authSet),
    };
  };

  // AI Natural-Language Workflow Generator
  app.post('/api/workflows/generate', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, prompt, sopText, dataset } = req.body as {
        workspaceId?: string;
        prompt?: string;
        sopText?: string;
        dataset?: WorkspaceDataset;
      };
      if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 8 || prompt.length > 2000) {
        res.status(400).json({ error: 'Workflow description prompt (8-2000 chars) is required.' });
        return;
      }
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (!['OWNER', 'ADMIN', 'OPERATIONS_MANAGER', 'ANALYST'].includes(member.role)) {
        res.status(403).json({ error: `Role "${member.role}" cannot generate workflows.` });
        return;
      }
      const ctx = buildWorkflowCtx(member, check.dataset);
      const result = await generateWorkflowFromNaturalLanguage(
        ctx,
        prompt.trim(),
        check.dataset,
        typeof sopText === 'string' ? sopText : undefined,
      );
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // AI Workflow Auditor (logic explanation, missing steps, error-handling recommendations)
  app.post('/api/workflows/explain', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, workflow, dataset } = req.body as {
        workspaceId?: string;
        workflow?: WorkflowDefinition;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || workflow?.workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      if (!workflow || typeof workflow !== 'object') {
        res.status(400).json({ error: 'workflow payload is required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const analysis = await analyzeWorkflowWithGemini(workflow, check.dataset);
      res.json(analysis);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // Authorized Workflow Opportunity Discovery + Starter Templates
  app.post('/api/workflows/discover', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, uploadedSopText, dataset } = req.body as {
        workspaceId?: string;
        uploadedSopText?: string;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildWorkflowCtx(member, check.dataset);
      const safeSop = typeof uploadedSopText === 'string' ? uploadedSopText.slice(0, 20000) : undefined;
      const suggestions = discoverWorkflowOpportunities(ctx, check.dataset, safeSop);
      const templates = getStarterWorkflowTemplates(ctx);
      res.json({ suggestions, templates });
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Workflow discovery failed.' });
    }
  });

  // Deterministic Graph Lifecycle Validation & Draft/Publish Builder
  app.post('/api/workflows/validate', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, name, nodes, edges, action, existingWorkflow, patch } = req.body as {
        workspaceId?: string;
        name?: string;
        nodes?: WorkflowNode[];
        edges?: WorkflowEdge[];
        action?: 'VALIDATE' | 'CREATE' | 'UPDATE' | 'PUBLISH';
        existingWorkflow?: WorkflowDefinition;
        patch?: Partial<WorkflowDefinition>;
      };
      if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim())) {
        res.status(400).json({ error: 'Valid workspaceId is required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const ctx = buildWorkflowCtx(
        member,
        undefined,
        existingWorkflow?.ownerId,
        existingWorkflow?.authorizedUids,
      );

      if (action === 'CREATE') {
        const created = createWorkflow(ctx, {
          name: name || 'Untitled Workflow',
          description: patch?.description,
          triggerType: patch?.triggerType,
          nodes: nodes || [],
          edges: edges || [],
          aiExplanation: patch?.aiExplanation,
        });
        res.json(created);
        return;
      }
      if (action === 'UPDATE' && existingWorkflow) {
        const updated = updateWorkflow(ctx, existingWorkflow, patch || { name, nodes, edges });
        res.json(updated);
        return;
      }
      if (action === 'PUBLISH' && existingWorkflow) {
        const published = publishWorkflow(ctx, existingWorkflow);
        res.json(published);
        return;
      }

      const validation = validateWorkflow({
        name: name || existingWorkflow?.name || 'Workflow',
        nodes: nodes || existingWorkflow?.nodes || [],
        edges: edges || existingWorkflow?.edges || [],
      });
      res.json({ validation });
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Workflow validation error.' });
    }
  });

  // Dry-Run Workflow Simulator (Zero Real-World Mutations)
  app.post('/api/workflows/simulate', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, workflow, triggerPayload, dataset } = req.body as {
        workspaceId?: string;
        workflow?: WorkflowDefinition;
        triggerPayload?: Record<string, unknown>;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || workflow?.workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      if (!workflow || typeof workflow !== 'object') {
        res.status(400).json({ error: 'workflow definition is required for simulation.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildWorkflowCtx(member, check.dataset, workflow.ownerId, workflow.authorizedUids);
      const output = await simulateWorkflow(
        ctx,
        workflow,
        triggerPayload && typeof triggerPayload === 'object' ? triggerPayload : {},
        check.dataset,
      );
      res.json(output);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Workflow simulation failed.' });
    }
  });

  // Durable Live Workflow Execution (Enforces RBAC, Kill Switch, Idempotency & Approval Gates)
  app.post('/api/workflows/execute', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, workflow, triggerPayload, idempotencyKey, dataset } = req.body as {
        workspaceId?: string;
        workflow?: WorkflowDefinition;
        triggerPayload?: Record<string, unknown>;
        idempotencyKey?: string;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || workflow?.workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      if (!workflow || typeof workflow !== 'object') {
        res.status(400).json({ error: 'workflow definition is required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildWorkflowCtx(member, check.dataset, workflow.ownerId, workflow.authorizedUids);
      const output = await executeWorkflow(
        ctx,
        workflow,
        triggerPayload && typeof triggerPayload === 'object' ? triggerPayload : {},
        typeof idempotencyKey === 'string' ? idempotencyKey : '',
        check.dataset,
        check.dataset.workflowExecutions || [],
      );
      res.json(output);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Workflow execution failed.' });
    }
  });

  // Pause Workflow / Kill Switch
  app.post('/api/workflows/pause', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, workflow, activeExecution } = req.body as {
        workspaceId?: string;
        workflow?: WorkflowDefinition;
        activeExecution?: WorkflowExecution | null;
      };
      if (!workspaceId || !workflow) {
        res.status(400).json({ error: 'workspaceId and workflow are required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const ctx = buildWorkflowCtx(member, undefined, workflow.ownerId, workflow.authorizedUids);
      const result = pauseWorkflow(ctx, workflow, activeExecution);
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Pause failed.' });
    }
  });

  // Resume Execution
  app.post('/api/workflows/resume', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, workflow, execution, dataset, approvedNodeIds } = req.body as {
        workspaceId?: string;
        workflow?: WorkflowDefinition;
        execution?: WorkflowExecution;
        dataset?: WorkspaceDataset;
        approvedNodeIds?: string[];
      };
      const check = validateWorkspacePayload(workspaceId || workflow?.workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok || !workflow || !execution) {
        res.status(check.ok ? 400 : check.status).json({ error: check.ok ? 'workflow and execution are required.' : check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildWorkflowCtx(member, check.dataset, workflow.ownerId, workflow.authorizedUids);
      const output = await resumeWorkflow(
        ctx,
        workflow,
        execution,
        check.dataset,
        Array.isArray(approvedNodeIds) ? approvedNodeIds : [],
      );
      res.json(output);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Resume failed.' });
    }
  });

  // Human Approval Gate: Approve & Resume
  app.post('/api/workflows/approve', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, approval, workflow, execution, dataset, decisionNote } = req.body as {
        workspaceId?: string;
        approval?: WorkflowApproval;
        workflow?: WorkflowDefinition;
        execution?: WorkflowExecution;
        dataset?: WorkspaceDataset;
        decisionNote?: string;
      };
      const check = validateWorkspacePayload(workspaceId || approval?.workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok || !approval || !workflow || !execution) {
        res.status(check.ok ? 400 : check.status).json({
          error: check.ok ? 'approval, workflow, and execution are required.' : check.error,
        });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildWorkflowCtx(member, check.dataset, approval.ownerId, approval.authorizedUids);
      const output = await approveWorkflowAction(
        ctx,
        approval,
        workflow,
        execution,
        check.dataset,
        typeof decisionNote === 'string' ? decisionNote : '',
      );
      res.json(output);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Approval action failed.' });
    }
  });

  // Human Approval Gate: Reject / Request Changes (Zero Downstream Execution)
  app.post('/api/workflows/reject', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, approval, execution, decisionNote, requestChanges } = req.body as {
        workspaceId?: string;
        approval?: WorkflowApproval;
        execution?: WorkflowExecution;
        decisionNote?: string;
        requestChanges?: boolean;
      };
      if (!workspaceId || !approval || !execution) {
        res.status(400).json({ error: 'workspaceId, approval, and execution are required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const ctx = buildWorkflowCtx(member, undefined, approval.ownerId, approval.authorizedUids);
      const result = rejectWorkflowAction(
        ctx,
        approval,
        execution,
        typeof decisionNote === 'string' ? decisionNote : '',
        Boolean(requestChanges),
      );
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof WorkflowEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof WorkflowEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Rejection failed.' });
    }
  });

  // --- Module 07: Predictive Risk Intelligence Endpoints ---

  const buildRiskCtx = (
    member: { workspaceId: string; uid: string; role: UserRole },
    dataset?: WorkspaceDataset,
  ): RiskActorContext => {
    const ownerId = dataset?.profile?.ownerId || member.uid;
    const authSet = new Set<string>([member.uid, ownerId]);
    if (dataset?.profile?.authorizedUids) {
      for (const u of dataset.profile.authorizedUids) authSet.add(u);
    }
    return {
      workspaceId: member.workspaceId,
      uid: member.uid,
      userRole: member.role,
      ownerId,
      authorizedUids: Array.from(authSet),
    };
  };

  app.post('/api/risks/evaluate', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, dataset } = req.body as {
        workspaceId?: string;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildRiskCtx(member, check.dataset);
      const result = evaluateWorkspaceRisks(ctx, check.dataset);
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof RiskEngineError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof RiskEngineError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Risk evaluation failed.' });
    }
  });

  app.post('/api/risks/predict', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, horizonMonths, dataset } = req.body as {
        workspaceId?: string;
        horizonMonths?: number;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildRiskCtx(member, check.dataset);
      validateRiskWorkspaceAndDataQuality(ctx, check.dataset);
      const safeHorizon =
        typeof horizonMonths === 'number' && Number.isFinite(horizonMonths)
          ? Math.max(1, Math.min(12, Math.round(horizonMonths)))
          : 3;
      const report = runRiskPredictions(check.dataset, safeHorizon, false);
      res.json(report);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof RiskEngineError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Risk prediction failed.' });
    }
  });

  app.post('/api/risks/investigate', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, alert, dataset } = req.body as {
        workspaceId?: string;
        alert?: RiskAlert;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || alert?.workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      if (!alert || typeof alert !== 'object') {
        res.status(400).json({ error: 'alert payload is required for investigation.' });
        return;
      }
      if (alert.workspaceId && alert.workspaceId !== check.workspaceId) {
        res.status(403).json({ error: 'Alert does not belong to the target workspace.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (member.role === 'VIEWER') {
        res.status(403).json({ error: 'Viewer role cannot execute AI risk investigations.' });
        return;
      }
      const ctx = buildRiskCtx(member, check.dataset);
      const report = await investigateRiskWithGemini(ctx, alert, check.dataset);
      res.json(report);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof RiskEngineError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/risks/demo-scenario', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId } = req.body as { workspaceId?: string };
      if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim())) {
        res.status(400).json({ error: 'Valid workspaceId is required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const ctx = buildRiskCtx(member);
      const demoBundle = buildSyntheticRiskDemoScenario(ctx);
      res.json(demoBundle);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to generate synthetic risk demo.' });
    }
  });

  // --- Module 08: Business Knowledge Graph Endpoints ---

  const buildKnowledgeCtx = (
    member: { workspaceId: string; uid: string; role: UserRole },
    req: AuthenticatedRequest,
    dataset?: WorkspaceDataset,
  ): KnowledgeActorContext => {
    const ownerId = dataset?.profile?.ownerId || member.uid;
    const authSet = new Set<string>([member.uid, ownerId]);
    if (dataset?.profile?.authorizedUids) {
      for (const u of dataset.profile.authorizedUids) authSet.add(u);
    }
    return {
      workspaceId: member.workspaceId,
      uid: member.uid,
      userRole: member.role,
      ownerId,
      authorizedUids: Array.from(authSet),
      actorLabel: req.user?.email || member.uid,
    };
  };

  app.post('/api/knowledge/sync', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, dataset, similarityThreshold } = req.body as {
        workspaceId?: string;
        dataset?: WorkspaceDataset;
        similarityThreshold?: number;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (member.role === 'VIEWER') {
        res.status(403).json({ error: 'Viewer role cannot synchronize or modify the Knowledge Graph.' });
        return;
      }
      const ctx = buildKnowledgeCtx(member, req, check.dataset);
      const delta = syncKnowledgeGraphFromWorkspace(ctx, check.dataset, similarityThreshold);
      res.json(delta);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof KnowledgeGraphError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof KnowledgeGraphError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Knowledge Graph sync failed.' });
    }
  });

  app.post('/api/knowledge/extract', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, title, documentType, content, documentDate, similarityThreshold, dataset } = req.body as {
        workspaceId?: string;
        title?: string;
        documentType?: KnowledgeDocument['documentType'];
        content?: string;
        documentDate?: string;
        similarityThreshold?: number;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (member.role === 'VIEWER') {
        res.status(403).json({ error: 'Viewer role cannot extract documents into the Knowledge Graph.' });
        return;
      }
      const allowedTypes: KnowledgeDocument['documentType'][] = [
        'INVOICE',
        'CONTRACT',
        'MEETING_RECORD',
        'BUSINESS_REPORT',
        'SOP',
        'OPERATIONAL_LOG',
        'OTHER',
      ];
      const safeDocType = documentType && allowedTypes.includes(documentType) ? documentType : 'OTHER';
      const ctx = buildKnowledgeCtx(member, req, check.dataset);
      validateKnowledgeWorkspaceContext(ctx, check.dataset);
      const currentState = extractStateFromDataset(check.dataset);
      const bundle = await extractKnowledgeFromDocumentWithGemini(
        ctx,
        {
          title: title || '',
          documentType: safeDocType,
          content: content || '',
          documentDate,
          similarityThreshold,
        },
        currentState,
      );
      res.json(bundle);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof KnowledgeGraphError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof KnowledgeGraphError ? err.code : undefined });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/knowledge/resolve-entity', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, candidateId, decision, note, dataset } = req.body as {
        workspaceId?: string;
        candidateId?: string;
        decision?: 'MERGE' | 'REJECT';
        note?: string;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      if (!candidateId || typeof candidateId !== 'string') {
        res.status(400).json({ error: 'candidateId is required.' });
        return;
      }
      if (decision !== 'MERGE' && decision !== 'REJECT') {
        res.status(400).json({ error: 'decision must be MERGE or REJECT.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (member.role === 'VIEWER') {
        res.status(403).json({ error: 'Viewer role cannot resolve or merge entities.' });
        return;
      }
      const ctx = buildKnowledgeCtx(member, req, check.dataset);
      validateKnowledgeWorkspaceContext(ctx, check.dataset);
      const state = extractStateFromDataset(check.dataset);
      const result = applyEntityResolutionDecision(ctx, state, candidateId.trim(), decision, note);
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof KnowledgeGraphError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof KnowledgeGraphError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Entity resolution failed.' });
    }
  });

  app.post('/api/knowledge/resolve-contradiction', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, winningFactId, note, dataset } = req.body as {
        workspaceId?: string;
        winningFactId?: string;
        note?: string;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      if (!winningFactId || typeof winningFactId !== 'string') {
        res.status(400).json({ error: 'winningFactId is required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (member.role === 'VIEWER') {
        res.status(403).json({ error: 'Viewer role cannot resolve knowledge contradictions.' });
        return;
      }
      const ctx = buildKnowledgeCtx(member, req, check.dataset);
      validateKnowledgeWorkspaceContext(ctx, check.dataset);
      const state = extractStateFromDataset(check.dataset);
      const result = resolveKnowledgeFactContradiction(ctx, state, winningFactId.trim(), note);
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof KnowledgeGraphError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof KnowledgeGraphError ? err.code : undefined });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Contradiction resolution failed.' });
    }
  });

  app.post('/api/knowledge/query', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        workspaceId,
        rootEntityId,
        searchQuery,
        depth,
        entityTypes,
        relationshipTypes,
        basisFilter,
        asOfDate,
        includeSuperseded,
        dataset,
      } = req.body as {
        workspaceId?: string;
        rootEntityId?: string;
        searchQuery?: string;
        depth?: number;
        entityTypes?: KnowledgeEntityType[];
        relationshipTypes?: string[];
        basisFilter?: 'ALL' | KnowledgeRelationBasis;
        asOfDate?: string;
        includeSuperseded?: boolean;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildKnowledgeCtx(member, req, check.dataset);
      validateKnowledgeWorkspaceContext(ctx, check.dataset);
      const state = extractStateFromDataset(check.dataset);
      const result = queryKnowledgeGraph(state, {
        rootEntityId,
        searchQuery,
        depth,
        entityTypes,
        relationshipTypes,
        basisFilter,
        asOfDate,
        includeSuperseded,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof KnowledgeGraphError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Knowledge Graph query failed.' });
    }
  });

  app.post('/api/knowledge/ask', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, question, dataset } = req.body as {
        workspaceId?: string;
        question?: string;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const ctx = buildKnowledgeCtx(member, req, check.dataset);
      validateKnowledgeWorkspaceContext(ctx, check.dataset);
      const state = extractStateFromDataset(check.dataset);
      const result = await askKnowledgeAssistantWithGemini(ctx, question || '', state);
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof KnowledgeGraphError) {
        res.status(err.statusCode).json({ error: err.message, code: err instanceof KnowledgeGraphError ? err.code : undefined });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // --- Module 09: Executive Voice Assistant Endpoints ---

  app.post('/api/voice/transcribe', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, base64Audio, mimeType } = req.body as {
        workspaceId?: string;
        base64Audio?: string;
        mimeType?: string;
      };
      if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim())) {
        res.status(400).json({ error: 'Valid workspaceId is required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const result = await transcribeAudioWithGemini(base64Audio || '', mimeType || '');
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof VoiceServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/voice/tts', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, text, voiceName } = req.body as {
        workspaceId?: string;
        text?: string;
        voiceName?: string;
      };
      if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim())) {
        res.status(400).json({ error: 'Valid workspaceId is required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const result = await synthesizeSpeechWithGemini(text || '', voiceName);
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof VoiceServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/voice/converse', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, utterance, inputMode, responseMode, conversationHistory, dataset } = req.body as {
        workspaceId?: string;
        utterance?: string;
        inputMode?: 'VOICE' | 'TEXT';
        responseMode?: VoiceResponseMode;
        conversationHistory?: VoiceHistoryTurnInput[];
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const output = await converseWithVoiceAssistant(
        {
          workspaceId: member.workspaceId,
          uid: member.uid,
          userRole: member.role,
          dataset: check.dataset,
        },
        {
          utterance: utterance || '',
          inputMode: inputMode === 'VOICE' ? 'VOICE' : 'TEXT',
          responseMode: responseMode === 'DETAILED' ? 'DETAILED' : 'CONCISE',
          conversationHistory: Array.isArray(conversationHistory) ? conversationHistory : [],
        },
      );
      res.json(output);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof VoiceServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/voice/execute-action', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, pendingAction, dataset } = req.body as {
        workspaceId?: string;
        pendingAction?: VoicePendingAction;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      const prepared = validateAndPrepareVoiceActionExecution(
        {
          workspaceId: member.workspaceId,
          uid: member.uid,
          userRole: member.role,
          dataset: check.dataset,
        },
        pendingAction as VoicePendingAction,
        check.dataset,
      );
      res.json(prepared);
    } catch (err) {
      if (err instanceof WorkspaceAuthError || err instanceof VoiceServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Action validation failed.' });
    }
  });

  // --- Module 10: Multi-Company Portfolio Intelligence Endpoints ---

  const authorizePortfolioCompanies = async (
    req: AuthenticatedRequest,
    portfolioId: string | undefined,
    companies: PortfolioCompanyInput[] | undefined,
  ) => {
    if (!portfolioId || typeof portfolioId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(portfolioId.trim())) {
      throw new PortfolioAuthError(400, 'Valid portfolioId is required.');
    }
    if (!Array.isArray(companies) || companies.length === 0 || companies.length > 25) {
      throw new PortfolioAuthError(400, 'Between 1 and 25 company payloads are required.');
    }
    const member = await verifyPortfolioAccess(req.idToken!, req.user!.uid, portfolioId.trim());
    for (const c of companies) {
      if (!c || typeof c !== 'object') {
        throw new PortfolioAuthError(400, 'Invalid company entry in portfolio payload.');
      }
      if (countDatasetRecords(c.dataset) > MAX_DATASET_RECORDS) {
        throw new PortfolioAuthError(400, `Company "${c.workspaceId}" dataset exceeds record cap.`);
      }
      await verifyPortfolioWorkspaceAuthorization(req.idToken!, req.user!.uid, member, c.workspaceId);
    }
    return member;
  };

  app.post('/api/portfolio/verify-access', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { portfolioId, workspaceId } = req.body as {
        portfolioId?: string;
        workspaceId?: string;
      };
      if (!portfolioId || !workspaceId) {
        res.status(400).json({ error: 'portfolioId and workspaceId are required.' });
        return;
      }
      const member = await verifyPortfolioAccess(req.idToken!, req.user!.uid, portfolioId.trim());
      const wsAuth = await verifyPortfolioWorkspaceAuthorization(
        req.idToken!,
        req.user!.uid,
        member,
        workspaceId.trim(),
      );
      res.json({ authorized: true, portfolioRole: member.role, ...wsAuth });
    } catch (err) {
      if (err instanceof PortfolioAuthError || err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Access check failed.' });
    }
  });

  app.post('/api/portfolio/evaluate', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { portfolio, companies, normalizedBy } = req.body as {
        portfolio?: Portfolio;
        companies?: PortfolioCompanyInput[];
        normalizedBy?: 'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE';
      };
      if (!portfolio || typeof portfolio !== 'object') {
        res.status(400).json({ error: 'portfolio configuration is required.' });
        return;
      }
      await authorizePortfolioCompanies(req, portfolio.id, companies);
      const norm =
        normalizedBy === 'REVENUE_RATIO' || normalizedBy === 'PER_EMPLOYEE' ? normalizedBy : 'NONE';
      const result = evaluatePortfolioMetrics(portfolio, companies!, norm, req.user!.uid);
      res.json(result);
    } catch (err) {
      if (err instanceof PortfolioAuthError || err instanceof PortfolioEngineError || err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Portfolio evaluation failed.' });
    }
  });

  app.post('/api/portfolio/insights', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { portfolio, companies } = req.body as {
        portfolio?: Portfolio;
        companies?: PortfolioCompanyInput[];
      };
      if (!portfolio || typeof portfolio !== 'object') {
        res.status(400).json({ error: 'portfolio configuration is required.' });
        return;
      }
      await authorizePortfolioCompanies(req, portfolio.id, companies);
      const evalOut = evaluatePortfolioMetrics(portfolio, companies!, 'NONE', req.user!.uid);
      res.json({
        insights: evalOut.insights,
        excludedWorkspaces: evalOut.consolidatedReport.excludedWorkspaces,
      });
    } catch (err) {
      if (err instanceof PortfolioAuthError || err instanceof PortfolioEngineError || err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Cross-company insight detection failed.' });
    }
  });

  app.post('/api/portfolio/ask', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { portfolio, companies, question } = req.body as {
        portfolio?: Portfolio;
        companies?: PortfolioCompanyInput[];
        question?: string;
      };
      if (!portfolio || typeof portfolio !== 'object') {
        res.status(400).json({ error: 'portfolio configuration is required.' });
        return;
      }
      await authorizePortfolioCompanies(req, portfolio.id, companies);
      const evalOut = evaluatePortfolioMetrics(portfolio, companies!, 'NONE', req.user!.uid);
      const answer = await askPortfolioExecutiveAgent(
        portfolio,
        evalOut.snapshots,
        evalOut.consolidatedReport,
        evalOut.insights,
        question || '',
      );
      res.json({ answer, evaluation: evalOut });
    } catch (err) {
      if (err instanceof PortfolioAuthError || err instanceof PortfolioEngineError || err instanceof PortfolioAiError || err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  // ============================================================
  // Module 11: Intelligent Data Connector APIs
  // ============================================================

  const isConnectorWriter = (role: UserRole) =>
    role === 'ADMIN' || role === 'OWNER' || role === 'ANALYST' || role === 'OPERATIONS_MANAGER';

  const isConnectorAdmin = (role: UserRole) =>
    role === 'ADMIN' || role === 'OWNER';

  app.get('/api/connectors/catalog', requireFirebaseAuth, (_req, res) => {
    res.json({
      catalog: CONNECTOR_CATALOG,
      targetFields: TARGET_ENTITY_FIELDS,
    });
  });

  app.post('/api/connectors/credentials', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, connectorId, secret } = req.body as {
        workspaceId?: string;
        connectorId?: string;
        secret?: {
          apiKey?: string;
          apiKeyHeader?: string;
          bearerToken?: string;
          username?: string;
          password?: string;
          oauthAccessToken?: string;
          oauthRefreshToken?: string;
          oauthExpiresAt?: string;
          webhookSecret?: string;
        };
      };
      if (!workspaceId || !connectorId || !secret || typeof secret !== 'object') {
        res.status(400).json({ error: 'workspaceId, connectorId, and secret object are required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (!isConnectorAdmin(member.role)) {
        res.status(403).json({ error: 'Only workspace owners or admins can store connector credentials.' });
        return;
      }
      const stored = storeConnectorCredential(workspaceId.trim(), connectorId.trim(), secret);
      res.json({
        credentialRefId: stored.credentialRefId,
        hasStoredSecret: true,
        updatedAt: stored.updatedAt,
        maskedPreview: maskSecret(
          secret.bearerToken || secret.apiKey || secret.oauthAccessToken || secret.webhookSecret || secret.password,
        ),
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store credentials.' });
    }
  });

  app.post('/api/connectors/test', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, connector, rawFileText, rawFileBase64, inlineRecords } = req.body as {
        workspaceId?: string;
        connector?: DataConnector;
        rawFileText?: string;
        rawFileBase64?: string;
        inlineRecords?: Array<Record<string, unknown>>;
      };
      if (!workspaceId || !connector) {
        res.status(400).json({ error: 'workspaceId and connector are required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (connector.workspaceId !== workspaceId.trim()) {
        res.status(403).json({ error: 'Connector workspace mismatch.' });
        return;
      }
      const adapter = getConnectorAdapter(connector.providerId);
      const credentials = getConnectorCredential(workspaceId.trim(), connector.id);
      const result = await adapter.testConnection({
        connector,
        credentials,
        rawFileText,
        rawFileBase64,
        inlineRecords,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Connection test failed.' });
    }
  });

  app.post('/api/connectors/disconnect', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, connectorId, providerId } = req.body as {
        workspaceId?: string;
        connectorId?: string;
        providerId?: DataConnector['providerId'];
      };
      if (!workspaceId || !connectorId || !providerId) {
        res.status(400).json({ error: 'workspaceId, connectorId, and providerId are required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (!isConnectorAdmin(member.role)) {
        res.status(403).json({ error: 'Only workspace owners or admins can disconnect connectors.' });
        return;
      }
      const adapter = getConnectorAdapter(providerId);
      const result = await adapter.disconnect(connectorId.trim(), workspaceId.trim());
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Disconnect failed.' });
    }
  });

  app.post('/api/connectors/preview', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        workspaceId,
        connector,
        mappingRules,
        existingRecords,
        rawFileText,
        rawFileBase64,
        inlineRecords,
      } = req.body as {
        workspaceId?: string;
        connector?: DataConnector;
        mappingRules?: ConnectorMappingRule[];
        existingRecords?: Array<Record<string, unknown>>;
        rawFileText?: string;
        rawFileBase64?: string;
        inlineRecords?: Array<Record<string, unknown>>;
      };
      if (!workspaceId || !connector) {
        res.status(400).json({ error: 'workspaceId and connector are required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (connector.workspaceId !== workspaceId.trim()) {
        res.status(403).json({ error: 'Connector workspace mismatch.' });
        return;
      }
      const adapter = getConnectorAdapter(connector.providerId);
      const credentials = getConnectorCredential(workspaceId.trim(), connector.id);
      const ctx = {
        connector,
        credentials,
        mappingRules,
        existingWorkspaceRecords: existingRecords || [],
        rawFileText,
        rawFileBase64,
        inlineRecords,
      };
      const fetched = await adapter.fetchRecords(ctx);
      if (fetched.errorMessage || fetched.authError || fetched.rateLimited) {
        res.status(fetched.authError ? 401 : fetched.rateLimited ? 429 : 400).json({
          error: fetched.errorMessage || 'Failed to fetch preview records.',
        });
        return;
      }
      const normalized = await adapter.normalizeRecords(fetched.records, ctx);
      const validated = await adapter.validateRecords(normalized, ctx);
      const suggestedRules =
        mappingRules && mappingRules.length > 0
          ? mappingRules
          : inferMappingRules(fetched.detectedHeaders, connector.targetEntity);

      const errorIdxSet = new Set(validated.errors.map((e) => e.rowIndex - 1));
      const previewRows = normalized.normalized.map((item, idx) => ({
        ...item.record,
        _sourceSystemId: item.sourceSystemId,
        _action: item.action,
        _hasError: errorIdxSet.has(idx),
      }));

      res.json({
        connectorId: connector.id,
        targetEntity: connector.targetEntity,
        detectedHeaders: fetched.detectedHeaders,
        suggestedRules,
        normalizedRecords: previewRows.slice(0, 100),
        conflicts: validated.conflicts.slice(0, 50),
        errors: validated.errors.slice(0, 50),
        summary: {
          totalRows: fetched.records.length,
          validRows: validated.validRecords.length,
          toAdd: validated.validRecords.filter((r) => r.action === 'ADD').length,
          toUpdate: validated.validRecords.filter((r) => r.action === 'UPDATE').length,
          toSkipDuplicate: validated.validRecords.filter((r) => r.action === 'SKIP').length,
          failedRows: validated.errors.length,
          conflictRows: validated.conflicts.length,
        },
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Connector preview failed.' });
    }
  });

  app.post('/api/connectors/sync', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        workspaceId,
        connector,
        mode,
        mappingRules,
        existingRecords,
        rawFileText,
        rawFileBase64,
        inlineRecords,
        sinceCursor,
      } = req.body as {
        workspaceId?: string;
        connector?: DataConnector;
        mode?: 'INITIAL' | 'INCREMENTAL';
        mappingRules?: ConnectorMappingRule[];
        existingRecords?: Array<Record<string, unknown>>;
        rawFileText?: string;
        rawFileBase64?: string;
        inlineRecords?: Array<Record<string, unknown>>;
        sinceCursor?: string;
      };
      if (!workspaceId || !connector) {
        res.status(400).json({ error: 'workspaceId and connector are required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (!isConnectorWriter(member.role)) {
        res.status(403).json({ error: 'Viewer role cannot execute connector synchronization.' });
        return;
      }
      if (connector.workspaceId !== workspaceId.trim()) {
        res.status(403).json({ error: 'Connector workspace mismatch.' });
        return;
      }

      const startedAt = new Date().toISOString();
      const adapter = getConnectorAdapter(connector.providerId);
      const credentials = getConnectorCredential(workspaceId.trim(), connector.id);
      const ctx = {
        connector,
        credentials,
        mappingRules,
        existingWorkspaceRecords: existingRecords || [],
        rawFileText,
        rawFileBase64,
        inlineRecords,
        sinceCursor: mode === 'INCREMENTAL' ? (sinceCursor ?? connector.lastIncrementalCursor) : undefined,
      };

      const rawInput = inlineRecords || [];
      const result = await adapter.synchronizeRecords(rawInput, ctx);
      const completedAt = new Date().toISOString();

      res.json({
        syncResult: result,
        startedAt,
        completedAt,
        effectiveMode: mode || (connector.lastIncrementalCursor ? 'INCREMENTAL' : 'INITIAL'),
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Connector sync failed.' });
    }
  });

  app.post('/api/connectors/ai-assist', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, task, targetEntity, headers, sampleRows, errors, existingEntityNames } = req.body as {
        workspaceId?: string;
        task?: ConnectorAiTask;
        targetEntity?: ConnectorTargetEntity;
        headers?: string[];
        sampleRows?: Array<Record<string, unknown>>;
        errors?: ConnectorSyncErrorItem[];
        existingEntityNames?: string[];
      };
      if (!workspaceId || !task || !targetEntity) {
        res.status(400).json({ error: 'workspaceId, task, and targetEntity are required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const result = await assistConnectorWithGemini({
        task,
        targetEntity,
        headers: headers || [],
        sampleRows: sampleRows || [],
        errors: errors || [],
        existingEntityNames: existingEntityNames || [],
        geminiModel: getGeminiModel(),
      });
      res.json(result);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/connectors/oauth/state', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, connectorId, providerId, stateToVerify } = req.body as {
        workspaceId?: string;
        connectorId?: string;
        providerId?: string;
        stateToVerify?: string;
      };
      if (stateToVerify) {
        const verified = verifySignedOAuthState(stateToVerify);
        if (!verified.valid || !verified.payload) {
          res.status(400).json(verified);
          return;
        }
        if (verified.payload.uid !== req.user!.uid) {
          res.status(403).json({ valid: false, reason: 'OAuth state token does not belong to the authenticated user.' });
          return;
        }
        if (workspaceId && verified.payload.workspaceId !== workspaceId.trim()) {
          res.status(403).json({ valid: false, reason: 'OAuth state workspace mismatch.' });
          return;
        }
        await verifyWorkspaceMembership(req.idToken!, req.user!.uid, verified.payload.workspaceId);
        res.status(200).json(verified);
        return;
      }
      if (!workspaceId || !connectorId || !providerId) {
        res.status(400).json({ error: 'workspaceId, connectorId, and providerId are required.' });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      if (!isConnectorAdmin(member.role)) {
        res.status(403).json({ error: 'Only workspace owners or admins can initiate OAuth flows.' });
        return;
      }
      const state = createSignedOAuthState({
        workspaceId: workspaceId.trim(),
        connectorId: connectorId.trim(),
        uid: req.user!.uid,
        providerId,
      });
      const oauthConfigured = Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
      res.json({
        state,
        oauthConfigured,
        message: oauthConfigured
          ? 'Signed HMAC OAuth state generated.'
          : 'OAuth client credentials (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET) are not configured on the server; configure them before authenticating external OAuth providers.',
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'OAuth state generation failed.' });
    }
  });

  const processedWebhookEvents = new Set<string>();

  app.post('/api/connectors/webhook/:workspaceId/:connectorId', computeRateLimiter, async (req, res) => {
    try {
      const { workspaceId, connectorId } = req.params;
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(connectorId)) {
        res.status(400).json({ error: 'Invalid workspaceId or connectorId.' });
        return;
      }
      const creds = getConnectorCredential(workspaceId, connectorId);
      if (!creds?.webhookSecret) {
        res.status(401).json({
          signatureVerified: false,
          error: 'Webhook signing secret is not configured in server vault for this connector.',
        });
        return;
      }
      const sigHeader =
        (req.headers['x-nexus-signature'] as string | undefined) ||
        (req.headers['x-hub-signature-256'] as string | undefined);
      const rawBuf = (req as express.Request & { rawBody?: Buffer }).rawBody || JSON.stringify(req.body || {});
      const signatureVerified = verifyWebhookHmacSignature(rawBuf, sigHeader, creds.webhookSecret);

      if (!signatureVerified) {
        res.status(401).json({
          signatureVerified: false,
          status: 'REJECTED_SIGNATURE',
          error: 'Invalid or missing HMAC-SHA256 webhook signature.',
        });
        return;
      }

      const body = (req.body || {}) as {
        eventId?: string;
        eventType?: string;
        targetEntity?: ConnectorTargetEntity;
        sourceIdField?: string;
        records?: Array<Record<string, unknown>>;
      };
      const eventId = String(body.eventId || `evt_${Date.now()}`);
      const dedupKey = `${workspaceId}::${connectorId}::${eventId}`;
      if (processedWebhookEvents.has(dedupKey)) {
        res.status(200).json({
          signatureVerified: true,
          status: 'DUPLICATE_IGNORED',
          eventId,
          recordCount: 0,
          message: `Duplicate webhook event "${eventId}" ignored cleanly.`,
        });
        return;
      }

      const records = Array.isArray(body.records) ? body.records : [];
      const targetEntity = body.targetEntity || 'sales';
      const adapter = getConnectorAdapter('webhook_ingestion');
      const fakeConnector: DataConnector = {
        id: connectorId,
        workspaceId,
        ownerId: 'webhook',
        authorizedUids: [],
        name: 'Webhook',
        providerId: 'webhook_ingestion',
        category: 'WEBHOOK',
        authType: 'HMAC_WEBHOOK',
        targetEntity,
        sourceIdField: body.sourceIdField || 'id',
        syncMode: 'WEBHOOK',
        syncIntervalMinutes: 0,
        status: 'CONNECTED',
        hasStoredSecret: true,
        totalImportedCount: 0,
        lastAddedCount: 0,
        lastUpdatedCount: 0,
        lastSkippedCount: 0,
        createdBy: 'webhook',
      };
      const syncOut = await adapter.synchronizeRecords(records, {
        connector: fakeConnector,
        credentials: creds,
        inlineRecords: records,
      });

      processedWebhookEvents.add(dedupKey);
      if (processedWebhookEvents.size > 5000) {
        processedWebhookEvents.clear();
      }

      res.json({
        signatureVerified: true,
        status: 'PROCESSED',
        eventId,
        eventType: body.eventType || 'records.upsert',
        recordCount: records.length,
        syncResult: syncOut,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Webhook ingestion failed.' });
    }
  });

  // ============================================================
  // Module 12: Business Decision Memory APIs
  // ============================================================

  app.post('/api/decisions/snapshot', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, decisionId, snapshotVersion, dataset } = req.body as {
        workspaceId?: string;
        decisionId?: string;
        snapshotVersion?: number;
        dataset?: WorkspaceDataset;
      };
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (!decisionId) {
        res.status(400).json({ error: 'decisionId is required.' });
        return;
      }
      const snapshot = captureDecisionSnapshot({
        snapshotId: `dsnap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: check.workspaceId,
        ownerId: req.user!.uid,
        authorizedUids: [req.user!.uid],
        decisionId,
        snapshotVersion: Number(snapshotVersion || 1),
        capturedBy: req.user!.uid,
        dataset: check.dataset,
      });
      res.json({ snapshot });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Snapshot capture failed.' });
    }
  });

  app.post('/api/decisions/evaluate-outcome', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, metric, actualValueInput, dataset, measurementDate, sourceNote } = req.body as {
        workspaceId?: string;
        metric?: DecisionOutcomeMetric;
        actualValueInput?: number | null;
        dataset?: WorkspaceDataset;
        measurementDate?: string;
        sourceNote?: string;
      };
      if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId.trim()) || !metric) {
        res.status(400).json({ error: 'Valid workspaceId and metric are required.' });
        return;
      }
      const cleanWs = workspaceId.trim();
      if (metric.workspaceId && metric.workspaceId !== cleanWs) {
        res.status(403).json({ error: 'Metric workspaceId does not match target workspaceId.' });
        return;
      }
      if (dataset) {
        const check = validateWorkspacePayload(cleanWs, dataset);
        if (!check.ok) {
          res.status(check.status).json({ error: check.error });
          return;
        }
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, cleanWs);
      const evaluated = evaluateDecisionOutcome({
        metric,
        actualValueInput,
        dataset,
        measurementDate,
        sourceNote,
      });
      res.json({ outcomeMetric: evaluated });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Outcome evaluation failed.' });
    }
  });

  app.post('/api/decisions/learn', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, ownerId, authorizedUids, decisions, assumptions, outcomes, reviews, existingLessons, queryText } = req.body as {
        workspaceId?: string;
        ownerId?: string;
        authorizedUids?: string[];
        decisions?: BusinessDecision[];
        assumptions?: DecisionAssumption[];
        outcomes?: DecisionOutcomeMetric[];
        reviews?: DecisionReview[];
        existingLessons?: DecisionLesson[];
        queryText?: string;
      };
      if (!workspaceId) {
        res.status(400).json({ error: 'workspaceId is required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const newLessons = analyzeDecisionLessons({
        workspaceId: workspaceId.trim(),
        ownerId: ownerId || req.user!.uid,
        authorizedUids: authorizedUids || [req.user!.uid],
        createdBy: req.user!.uid,
        decisions: decisions || [],
        assumptions: assumptions || [],
        outcomes: outcomes || [],
        reviews: reviews || [],
        existingLessons: existingLessons || [],
      });
      const reminders = buildFollowUpReminders(decisions || [], reviews || [], outcomes || []);
      const similar = queryText
        ? findSimilarDecisions({
            queryText,
            decisions: decisions || [],
            outcomes: outcomes || [],
          })
        : [];
      res.json({ newLessons, reminders, similar });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Decision learning analysis failed.' });
    }
  });

  app.post('/api/decisions/advisor', requireFirebaseAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        workspaceId,
        mode,
        question,
        decision,
        evidence,
        assumptions,
        outcomes,
        snapshot,
        reviews,
        decisions,
        lessons,
      } = req.body as {
        workspaceId?: string;
        mode?: 'ADVISOR' | 'SUMMARY';
        question?: string;
        decision?: BusinessDecision;
        evidence?: DecisionEvidenceRecord[];
        assumptions?: DecisionAssumption[];
        outcomes?: DecisionOutcomeMetric[];
        snapshot?: DecisionSnapshot;
        reviews?: DecisionReview[];
        decisions?: BusinessDecision[];
        lessons?: DecisionLesson[];
      };
      if (!workspaceId) {
        res.status(400).json({ error: 'workspaceId is required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());

      if (mode === 'SUMMARY') {
        if (!decision) {
          res.status(400).json({ error: 'decision payload is required for SUMMARY mode.' });
          return;
        }
        const out = await summarizeDecisionWithGemini({
          decision,
          evidence: evidence || [],
          assumptions: assumptions || [],
          outcomes: outcomes || [],
          snapshot,
          reviews: reviews || [],
          geminiModel: getGeminiModel(),
        });
        res.json(out);
        return;
      }

      if (!question || !question.trim()) {
        res.status(400).json({ error: 'question is required for ADVISOR mode.' });
        return;
      }
      const advisorOut = await askDecisionAdvisorWithGemini({
        question: question.trim(),
        decisions: decisions || [],
        assumptions: assumptions || [],
        outcomes: outcomes || [],
        lessons: lessons || [],
        geminiModel: getGeminiModel(),
      });
      res.json(advisorOut);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.statusCode).json({ error: classified.message, code: classified.code });
    }
  });

  app.post('/api/decisions/sync-knowledge', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, ownerId, authorizedUids, decisions, existingEntities } = req.body as {
        workspaceId?: string;
        ownerId?: string;
        authorizedUids?: string[];
        decisions?: BusinessDecision[];
        existingEntities?: WorkspaceDataset['knowledgeEntities'];
      };
      if (!workspaceId) {
        res.status(400).json({ error: 'workspaceId is required.' });
        return;
      }
      await verifyWorkspaceMembership(req.idToken!, req.user!.uid, workspaceId.trim());
      const out = buildDecisionKnowledgeGraphEntries({
        workspaceId: workspaceId.trim(),
        ownerId: ownerId || req.user!.uid,
        authorizedUids: authorizedUids || [req.user!.uid],
        decisions: decisions || [],
        existingEntities: existingEntities || [],
      });
      res.json(out);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Decision KG sync failed.' });
    }
  });

  // ============================================================
  // Final System Integration: Unified Event Bus & 12-Step Demo
  // ============================================================

  app.post('/api/events/dispatch', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        workspaceId,
        dataset,
        eventId,
        eventType,
        sourceEntity,
        sourceEntityId,
        timestamp,
        payload,
        version,
        correlationId,
        idempotencyKey,
        runCrossModuleReactions,
      } = req.body as {
        workspaceId?: string;
        dataset?: WorkspaceDataset;
        eventId?: string;
        eventType?: BusinessEventType;
        sourceEntity?: string;
        sourceEntityId?: string;
        timestamp?: string;
        payload?: Record<string, unknown>;
        version?: string;
        correlationId?: string;
        idempotencyKey?: string;
        runCrossModuleReactions?: boolean;
      };

      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (!['OWNER', 'ADMIN', 'OPERATIONS_MANAGER', 'ANALYST'].includes(member.role)) {
        res.status(403).json({ error: `Role "${member.role}" cannot dispatch business events.` });
        return;
      }

      const ownerId = check.dataset.profile?.ownerId || req.user!.uid;
      const authorizedUids = check.dataset.profile?.authorizedUids || [req.user!.uid];
      const out = dispatchBusinessEvent(
        {
          workspaceId: check.workspaceId,
          uid: req.user!.uid,
          userRole: member.role,
          ownerId,
          authorizedUids,
          actorLabel: req.user!.email || req.user!.uid,
        },
        check.dataset,
        {
          eventId,
          eventType: eventType as BusinessEventType,
          sourceEntity: sourceEntity || '',
          sourceEntityId: sourceEntityId || '',
          timestamp,
          payload,
          version,
          correlationId,
          idempotencyKey,
          runCrossModuleReactions,
        },
      );
      res.json(out);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (err instanceof EventBusError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Event dispatch failed.' });
    }
  });

  app.post('/api/ecosystem/run-e2e-demo', requireFirebaseAuth, computeRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const { workspaceId, dataset, confirmSyntheticDemo, runLiveAi } = req.body as {
        workspaceId?: string;
        dataset?: WorkspaceDataset;
        confirmSyntheticDemo?: boolean;
        runLiveAi?: boolean;
      };
      if (confirmSyntheticDemo !== true) {
        res.status(400).json({
          error: 'Explicit confirmSyntheticDemo: true confirmation is required before running synthetic E2E scenario.',
        });
        return;
      }
      const check = validateWorkspacePayload(workspaceId || dataset?.profile?.workspaceId, dataset);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const member = await verifyWorkspaceMembership(req.idToken!, req.user!.uid, check.workspaceId);
      if (!['OWNER', 'ADMIN', 'ANALYST', 'OPERATIONS_MANAGER'].includes(member.role)) {
        res.status(403).json({ error: `Role "${member.role}" cannot run the end-to-end integration demo.` });
        return;
      }

      const ownerId = check.dataset.profile?.ownerId || req.user!.uid;
      const authorizedUids = check.dataset.profile?.authorizedUids || [req.user!.uid];
      const out = await runTwelveStepEcosystemDemo(
        {
          workspaceId: check.workspaceId,
          uid: req.user!.uid,
          userRole: member.role,
          ownerId,
          authorizedUids,
          actorLabel: req.user!.email || req.user!.uid,
        },
        check.dataset,
        { runLiveAi: Boolean(runLiveAi) },
      );
      res.json(out);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'End-to-end ecosystem demo failed.' });
    }
  });

  // Vite middleware in dev, static serving in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NexusOS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NexusOS server:', err);
  process.exit(1);
});
