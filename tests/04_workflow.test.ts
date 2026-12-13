import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset } from './helpers.ts';
import type { WorkflowDefinition } from '../src/types/nexus.ts';
import {
  approveWorkflowAction,
  createWorkflow,
  executeWorkflow,
  getStarterWorkflowTemplates,
  pauseWorkflow,
  publishWorkflow,
  rejectWorkflowAction,
  resumeWorkflow,
  simulateWorkflow,
  validateWorkflow,
  WorkflowEngineError,
  type WorkflowActorContext,
} from '../server/engines/workflowEngine.ts';

describe('Suite 7: Autonomous Workflow Builder Engine', () => {
  const ds = makeDemoDataset('ws_wf', 'u_admin');
  const actor: WorkflowActorContext = {
    workspaceId: 'ws_wf', uid: 'u_admin', userRole: 'ADMIN', ownerId: 'u_admin', authorizedUids: ['u_admin'],
  };

  it('rejects missing triggers, cycles, self-loops, and unapproved sensitive actions', () => {
    assert.equal(validateWorkflow({ name: 'NoTrig', nodes: [{ id: 'a', type: 'ACTION', label: 'A', description: '', config: {}, x: 0, y: 0 }], edges: [] }).valid, false);
    assert.equal(validateWorkflow({
      name: 'Cycle',
      nodes: [
        { id: 't', type: 'TRIGGER', label: 'T', description: '', config: {}, x: 0, y: 0 },
        { id: 'a', type: 'ACTION', label: 'A', description: '', config: {}, x: 100, y: 0 },
        { id: 'b', type: 'ACTION', label: 'B', description: '', config: {}, x: 200, y: 0 },
      ],
      edges: [
        { id: 'e1', sourceNodeId: 't', targetNodeId: 'a', branch: 'DEFAULT' },
        { id: 'e2', sourceNodeId: 'a', targetNodeId: 'b', branch: 'DEFAULT' },
        { id: 'e3', sourceNodeId: 'b', targetNodeId: 'a', branch: 'DEFAULT' },
      ],
    }).valid, false);

    const unsafePo = validateWorkflow({
      name: 'Unsafe PO',
      nodes: [
        { id: 't', type: 'TRIGGER', label: 'T', description: '', config: {}, x: 0, y: 0 },
        { id: 'po', type: 'ACTION', label: 'Issue PO', description: '', config: { actionType: 'CREATE_PURCHASE_ORDER' }, x: 100, y: 0 },
      ],
      edges: [{ id: 'e1', sourceNodeId: 't', targetNodeId: 'po', branch: 'DEFAULT' }],
    });
    assert.equal(unsafePo.valid, false);
    assert.deepEqual(unsafePo.requiresApprovalGates, ['po']);
  });

  it('enforces dry-run zero side effects, approval pause, idempotency, kill switch, approve/reject, and cross-record guards', async () => {
    const tpl = getStarterWorkflowTemplates(actor)[0];
    const created = createWorkflow(actor, { name: tpl.name, description: tpl.description, nodes: tpl.nodes, edges: tpl.edges });
    assert.equal(created.validation.valid, true);
    const pub = publishWorkflow(actor, created.workflow);
    assert.equal(pub.workflow.status, 'PUBLISHED');

    const sim = await simulateWorkflow(actor, pub.workflow, { sku: 'VLV-400', quantityOnHand: 20 }, ds);
    assert.equal(sim.execution.status, 'SIMULATED');
    assert.equal(sim.authorizedSideEffects.length, 0);

    const live = await executeWorkflow(actor, pub.workflow, { sku: 'VLV-400', quantityOnHand: 20 }, 'idem_1', ds, []);
    assert.equal(live.execution.status, 'WAITING_APPROVAL');
    assert.ok(live.createdApproval);
    assert.equal(live.authorizedSideEffects.length, 0);

    const dup = await executeWorkflow(actor, pub.workflow, {}, 'idem_1', ds, [live.execution]);
    assert.equal(dup.duplicatePrevented, true);

    const paused = pauseWorkflow(actor, pub.workflow, live.execution);
    await assert.rejects(() => executeWorkflow(actor, paused.workflow, {}, 'idem_2', ds, []), (e: unknown) => e instanceof WorkflowEngineError && e.code === 'WORKFLOW_PAUSED');
    await assert.rejects(() => resumeWorkflow(actor, paused.workflow, live.execution, ds, []), (e: unknown) => e instanceof WorkflowEngineError && e.code === 'WORKFLOW_PAUSED');

    await assert.rejects(() => approveWorkflowAction(actor, live.createdApproval!, pub.workflow, { ...live.execution, id: 'wfexec_other' }, ds, 'spoof'), (e: unknown) => e instanceof WorkflowEngineError && e.code === 'APPROVAL_EXECUTION_MISMATCH');
    const foreignWf: WorkflowDefinition = { ...pub.workflow, workspaceId: 'ws_other' };
    await assert.rejects(() => approveWorkflowAction(actor, live.createdApproval!, foreignWf, live.execution, ds, 'spoof'), (e: unknown) => e instanceof WorkflowEngineError && e.code === 'UNAUTHORIZED_WORKSPACE');

    const approved = await approveWorkflowAction(actor, live.createdApproval!, pub.workflow, live.execution, ds, 'OK');
    assert.equal(approved.updatedApproval.status, 'APPROVED');
    assert.equal(approved.resumeResult.execution.status, 'COMPLETED');
    assert.ok(approved.resumeResult.authorizedSideEffects.some((s) => s.collection === 'purchaseOrders'));

    const live2 = await executeWorkflow(actor, pub.workflow, { sku: 'VLV-400', quantityOnHand: 20 }, 'idem_rej', ds, []);
    const rej = rejectWorkflowAction(actor, live2.createdApproval!, live2.execution, 'Hold', false);
    assert.equal(rej.updatedApproval.status, 'REJECTED');
    assert.equal(rej.updatedExecution.status, 'CANCELLED');
    assert.throws(() => rejectWorkflowAction(actor, rej.updatedApproval, rej.updatedExecution, 'Again', false), (e: unknown) => e instanceof WorkflowEngineError && e.code === 'ALREADY_DECIDED');
    await assert.rejects(() => executeWorkflow({ ...actor, userRole: 'VIEWER' }, pub.workflow, {}, 'idem_v', ds, []), (e: unknown) => e instanceof WorkflowEngineError && e.code === 'PERMISSION_DENIED');
  });
});
