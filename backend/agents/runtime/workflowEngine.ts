import { randomUUID } from "node:crypto";
import type {
  AuditSink,
  ExecutionContext,
  Planner,
  ToolResult,
  WorkflowPlan,
  WorkflowRunResult,
  WorkflowTelemetry,
} from "./types.js";
import { PolicyEngine } from "./policyEngine.js";
import { ToolRegistry } from "./toolRegistry.js";

export interface WorkflowOptions {
  readonly actorId: string;
  readonly maxSteps?: (number) | undefined;
  readonly approve?: ((step: WorkflowPlan["steps"][number]) => Promise<boolean>) | undefined;
  readonly audit?: (AuditSink) | undefined;
  /**
   * Telemetría opcional. Sin ella el motor hace exactamente lo mismo que antes;
   * con ella deja una fila por ejecución y otra por paso. Un fallo del almacén
   * se traga a propósito: se pierde la medida, nunca el trabajo.
   */
  readonly telemetry?: (WorkflowTelemetry) | undefined;
  /** Nombre del workflow; si falta, se usa el objetivo del plan. */
  readonly workflow?: (string) | undefined;
}

export class WorkflowEngine {
  constructor(
    private readonly planner: Planner,
    private readonly tools: ToolRegistry,
    private readonly policy = new PolicyEngine(),
  ) {}

  async run(task: string, options: WorkflowOptions): Promise<WorkflowRunResult> {
    const runId = randomUUID();
    const context: ExecutionContext = {
      runId,
      actorId: options.actorId,
      role: "executor",
      task,
      startedAt: new Date(),
      metadata: {},
    };
    const outputs: ToolResult[] = [];
    const maxSteps = Math.max(1, Math.min(options.maxSteps ?? 20, 100));

    let workflowName = options.workflow ?? "workflow";
    let runOpened = false;

    const finish = async (result: WorkflowRunResult): Promise<WorkflowRunResult> => {
      if (runOpened) {
        await this.track(() =>
          options.telemetry?.runFinished?.({
            runId: result.runId,
            status: result.status,
            finishedAt: new Date(),
            error: result.error,
          }),
        );
      }
      return result;
    };

    try {
      const plan = await this.planner.plan(task, context.metadata);
      workflowName = options.workflow ?? plan.goal;
      runOpened = true;
      await this.track(() =>
        options.telemetry?.runStarted?.({
          runId,
          actorId: options.actorId,
          agent: context.role,
          workflow: workflowName,
          task,
          startedAt: context.startedAt,
        }),
      );
      await this.audit(options, { runId, actorId: options.actorId, type: "plan", timestamp: new Date(), data: { plan } });
      if (plan.steps.length > maxSteps) return finish(await this.failed(runId, outputs, "Plan exceeds the step limit", options));

      for (const step of plan.steps) {
        if (step.requiresApproval) {
          const approved = options.approve ? await options.approve(step) : false;
          await this.audit(options, { runId, actorId: options.actorId, type: "approval_required", timestamp: new Date(), data: { stepId: step.id, approved } });
          if (!approved) return finish({ runId, status: "waiting_approval", completedSteps: outputs.length, outputs });
        }
        if (!step.tool) continue;
        const tool = step.tool;
        const decision = this.policy.evaluate(tool, context);
        if (!decision.allowed) {
          if (decision.requiresApproval) return finish({ runId, status: "waiting_approval", completedSteps: outputs.length, outputs, error: decision.reason });
          return finish(await this.failed(runId, outputs, decision.reason ?? "Policy denied tool", options));
        }
        await this.audit(options, { runId, actorId: options.actorId, type: "tool_requested", timestamp: new Date(), data: { stepId: step.id, tool: tool.name } });

        const stepStartedAt = Date.now();
        const result = await this.tools.execute(tool, context);
        const latencyMs = Math.max(0, Date.now() - stepStartedAt);
        outputs.push(result);

        await this.track(() =>
          options.telemetry?.stepFinished?.({
            runId,
            stepId: step.id,
            agent: context.role,
            workflow: workflowName,
            tool: tool.name,
            model: result.usage?.model,
            tokensIn: result.usage?.inputTokens ?? 0,
            tokensOut: result.usage?.outputTokens ?? 0,
            latencyMs,
            ok: result.ok,
            error: result.error,
            createdAt: new Date(),
          }),
        );

        await this.audit(options, { runId, actorId: options.actorId, type: "tool_completed", timestamp: new Date(), data: { stepId: step.id, ok: result.ok } });
        if (!result.ok && !result.retryable) return finish(await this.failed(runId, outputs, result.error ?? "Tool failed", options));
      }
      return finish({ runId, status: "completed", completedSteps: outputs.length, outputs });
    } catch (error) {
      return finish(await this.failed(runId, outputs, error instanceof Error ? error.message : "Workflow failed", options));
    }
  }

  private async failed(runId: string, outputs: ToolResult[], error: string, options: WorkflowOptions): Promise<WorkflowRunResult> {
    await this.audit(options, { runId, actorId: options.actorId, type: "workflow_failed", timestamp: new Date(), data: { error } });
    return { runId, status: "failed", completedSteps: outputs.length, outputs, error };
  }

  private async audit(options: WorkflowOptions, event: Parameters<AuditSink>[0]): Promise<void> {
    await options.audit?.(event);
  }

  /**
   * La telemetría no tumba una ejecución: si el almacén no responde, el agente
   * sigue y lo único que se pierde es la medida de ese paso.
   */
  private async track(emit: () => void | Promise<void> | undefined): Promise<void> {
    try {
      await emit();
    } catch {
      // Silencio deliberado: la medida es secundaria al trabajo del agente.
    }
  }
}
