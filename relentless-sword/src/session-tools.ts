/**
 * Model-facing session tool face: one read-only view of the tools a session's
 * 工具 page actually renders, and one batch update limited to the switchable
 * rows a human can operate there.
 *
 * Both tools are ordinary global registrations with a step-time activation
 * condition. They are visible only while the calling session's 工具编辑模式 is
 * on and the session has explicitly enabled the tool; a mode-off session sees
 * neither schema nor dispatch. Registration itself is a load-time contribution;
 * the Host state remains the only owner of enablement.
 *
 * @module @elysium/relentless-sword/session-tools
 */

import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { SessionToolChange, SessionToolUpdate, SessionToolView } from './types.ts'
import { RelentlessSwordError } from './errors.ts'
import { SESSION_TOOLS_LIST_TOOL, SESSION_TOOLS_UPDATE_TOOL } from './session-tool-ids.ts'

export {
  SESSION_CONTROL_TOOL_IDS, SESSION_CONTROL_TOOL_NAMES_ZH, SESSION_TOOLS_LIST_NAME_ZH,
  SESSION_TOOLS_LIST_TOOL, SESSION_TOOLS_UPDATE_NAME_ZH, SESSION_TOOLS_UPDATE_TOOL,
} from './session-tool-ids.ts'

/** The Host operations the two tools delegate to. */
export interface SessionToolHost {
  /**
   * Read one live session's tool page.
   * @param sessionId - target session identity.
   * @returns the rows the page renders and the ids an update may change.
   */
  sessionToolView(sessionId: string): Promise<SessionToolView>
  /**
   * Apply a validated batch of switches to one session.
   * @param sessionId - target session identity.
   * @param changes - tool ids and their next enablement.
   * @param editingMode - optional next state of 工具编辑模式 for the target.
   * @returns the accepted changes and the refreshed page.
   */
  updateSessionTools(
    sessionId: string,
    changes: readonly SessionToolChange[],
    editingMode?: boolean,
  ): Promise<SessionToolUpdate>
  /**
   * Whether a calling session may execute one control tool in its next step.
   * @param sessionId - calling session identity.
   * @param toolId - one of the two control tool ids.
   * @returns true only while 工具编辑模式 is on and the tool is enabled.
   */
  sessionControlToolAvailable(sessionId: string, toolId: string): boolean
}

/** A refused session tool call with its stable code. */
export class SessionToolError extends HarnessError {
  /**
   * @param code - stable refusal code.
   * @param message - model-actionable explanation.
   * @param options - standard `cause` chaining.
   */
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'SessionToolError'
  }
}

/** One row of the output schema. */
const TOOL_ROW_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    id: { type: 'string' as const, required: true as const, description: '工具 id。' },
    name: { type: 'string' as const, description: '工具页面显示名。' },
    group: { type: 'string' as const, required: true as const, description: '快照分组。' },
    scope: { type: 'string' as const, required: true as const, enum: ['global', 'agent'], description: '注册作用域。' },
    origin: { type: 'string' as const, required: true as const, enum: ['static', 'dynamic'], description: '锁定预设行或可切换行。' },
    locked: { type: 'boolean' as const, required: true as const, description: '是否为只读预设工具。' },
    enabled: { type: 'boolean' as const, required: true as const, description: '该会话是否启用。' },
    failure: { type: 'string' as const, description: '注册或挂载失败原因。' },
  },
}

/** Common output fields shared by the view and the update result. */
const VIEW_SCHEMA = {
  sessionId: { type: 'string' as const, required: true as const, description: '目标会话 id。' },
  title: { type: 'string' as const, description: '会话标题。' },
  presetId: { type: 'string' as const, description: '当前预设 id。' },
  presetName: { type: 'string' as const, description: '当前预设显示名。' },
  orchestrated: { type: 'boolean' as const, required: true as const, description: '工具编辑模式是否开启。' },
  tools: {
    type: 'array' as const, required: true as const,
    description: '工具页面实际渲染的全部行；模式关闭时为空。',
    items: TOOL_ROW_SCHEMA,
  },
  updatableToolIds: {
    type: 'array' as const, required: true as const,
    description: '修改工具接受的工具 id；只包含页面中可操作开关的动态工具。',
    items: { type: 'string' as const },
  },
  notice: { type: 'string' as const, description: '页面不显示工具时的原因。' },
}

/**
 * Build the read-only view tool.
 * @param host - session tool face reader.
 * @returns the definition registered with `ctx.tools.register()`.
 */
export function buildSessionToolsListTool(host: SessionToolHost): ToolDefinition {
  return defineTool({
    name: SESSION_TOOLS_LIST_TOOL,
    description: '查看指定会话的“工具”页面实际显示的工具。'
      + '需要目标会话存在且在线。返回页面中的静态锁定行与可切换行，以及当前可由修改工具变更的 tool id。'
      + '目标会话未开启工具编辑模式时，工具页面不显示任何工具，返回空列表与说明。'
      + '本工具只在调用会话开启工具编辑模式并被人工启用后可用。',
    parameters: {
      sessionId: {
        type: 'string', required: true,
        description: '目标会话 id；可以是当前会话，也可以是同一宿主上的其他在线会话。',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: VIEW_SCHEMA,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      try {
        exec.signal.throwIfAborted()
        const view = await host.sessionToolView(args.sessionId)
        return { ...view, tools: [...view.tools], updatableToolIds: [...view.updatableToolIds] }
      } catch (error: unknown) {
        refusal(error)
      }
    },
  })
}

/**
 * Build the batch update tool.
 * @param host - session tool face reader and writer.
 * @returns the definition registered with `ctx.tools.register()`.
 */
export function buildSessionToolsUpdateTool(host: SessionToolHost): ToolDefinition {
  return defineTool({
    name: SESSION_TOOLS_UPDATE_TOOL,
    description: '修改指定会话“工具”页面上的工具开关，并可开启或关闭该会话的工具编辑模式。'
      + '只提供 editingMode 时可以单独切换模式；同时提供 changes 时会在模式下批量应用。'
      + '只能修改该会话工具页面实际显示、且开关可操作的动态工具；预设静态工具、被预设静态行遮挡的工具、注册失败的工具以及两个会话工具自身都会被拒绝。'
      + '所有变更先整体校验，任一工具不在允许范围则整批拒绝，不会部分写入。'
      + '本工具只在调用会话开启工具编辑模式并被人工启用后可用。',
    parameters: {
      sessionId: {
        type: 'string', required: true,
        description: '目标会话 id。',
      },
      editingMode: {
        type: 'boolean',
        description: '可选：目标会话的工具编辑模式是否开启；true 开启后可修改工具开关，false 关闭。只切换模式时可省略 changes。',
      },
      changes: {
        type: 'array',
        description: '要修改的工具开关；省略则只切换工具编辑模式。同一 toolId 不得重复。',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            toolId: { type: 'string', required: true, description: '工具页面中的工具 id。' },
            enabled: { type: 'boolean', required: true, description: 'true 启用，false 关闭。' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          ...VIEW_SCHEMA,
          applied: {
            type: 'array', required: true as const,
            description: '本次提交的变更。',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                toolId: { type: 'string', required: true as const },
                enabled: { type: 'boolean', required: true as const },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      try {
        exec.signal.throwIfAborted()
        const result = await host.updateSessionTools(
          args.sessionId, args.changes ?? [], args.editingMode,
        )
        return {
          ...result,
          tools: [...result.tools],
          updatableToolIds: [...result.updatableToolIds],
          applied: [...result.applied],
        }
      } catch (error: unknown) {
        refusal(error)
      }
    },
  })
}

/**
 * Register both session tools against the Host row.
 * @param ctx - plugin context carrying the tools service.
 * @param host - session tool face implementation.
 * @returns nothing.
 */
export function registerSessionTools(ctx: Context, host: SessionToolHost): void {
  ctx.inject(['tools'], (scope) => {
    for (const definition of [buildSessionToolsListTool(host), buildSessionToolsUpdateTool(host)]) {
      scope.effect(
        () => scope.tools.register(definition, {
          when: ({ agent }) => host.sessionControlToolAvailable(agent.session.id, definition.name),
        }),
        `relentless-sword.tool.${definition.name}`,
      )
    }
  })
}

/**
 * Turn a Host refusal into a model-facing structured failure and rethrow
 * anything else unchanged.
 * @param error - the caught failure.
 */
function refusal(error: unknown): never {
  if (error instanceof RelentlessSwordError) {
    throw new SessionToolError(error.code, error.message, { cause: error })
  }
  throw error
}
