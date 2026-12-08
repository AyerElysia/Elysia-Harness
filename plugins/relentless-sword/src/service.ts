/**
 * The Host service: session-scoped tool restrictions, static-tool locks, the
 * managed tool mounts, the model-facing special-tool face, and the tool-panel
 * snapshot.
 *
 * It registers no tools of its own. It pulls the real global tool definitions
 * from `ctx.tools`, and for every live Agent installs the stored `deny` mask
 * with the real `tools.restrict()` API. Preset-owned static tools stay visible
 * and locked; the panel never writes them.
 *
 * @module @elysium/relentless-sword/service
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { foldSessionTitle } from '@deepseek-ai/dsh-session-title'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type { PromptAssembly } from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CapabilitySnapshot, SessionRowEntry, SessionToolChange, SessionToolRow, SessionToolUpdate, SessionToolView,
  ToolEntry, ToolGroupEntry, ToolPresetEntry,
} from './types.ts'
import { isOfficialPreset } from './presets.ts'
import { RelentlessSwordStore } from './state.ts'
import { RelentlessSwordError } from './errors.ts'
import { MANAGED_SUITES, MANAGED_TOOL_IDS, SessionToolMounts } from './tool-mounts.ts'
import { editableDynamicTools, splitToolFace } from './tool-face.ts'
import { SESSION_CONTROL_TOOL_IDS, SESSION_CONTROL_TOOL_NAMES_ZH } from './session-tool-ids.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    relentlessSword: RelentlessSword
  }

  interface Events {
    /**
     * A session's tool surface changed.
     * @param change - what changed and which session it applies to.
     * @mode emit
     */
    'relentless-sword/change'(change: RelentlessSwordChange): undefined
  }
}

/** One observable change to a session's tool surface. */
export interface RelentlessSwordChange {
  /** Which kind of change happened. */
  readonly action: 'setTool' | 'setMode' | 'catalog' | 'toolPresets' | 'restriction'
  /** Session the change applies to; absent for the shared tool-preset library. */
  readonly sessionId?: string
  /** Tool id the change names. */
  readonly id?: string
  /** Enablement the change set, when it set one. */
  readonly enabled?: boolean
}

/** Resolved Host configuration. */
export interface HostConfig {
  /** Absolute directory holding the state document. */
  readonly stateDir: string
}

/** One installed restriction and the exact deny list it carries. */
interface AppliedRestriction {
  readonly deny: readonly string[]
  readonly release: () => void
}

/** One row of the model-facing Relentless-Sword tool face. */
interface FaceTool {
  readonly id: string
  readonly nameZh?: string
  readonly enabled: boolean
  readonly locked: boolean
  readonly failure?: string
}

/**
 * Turn a refusal into the wire failure a Remote caller discriminates on, and
 * rethrow anything else unchanged.
 * @param error - the caught failure.
 */
function fail(error: unknown): never {
  if (error instanceof RelentlessSwordError) {
    throw new RemoteError(`relentlessSword/${error.code}`, error.message, error.details)
  }
  throw error
}

/**
 * Host-side owner of the session tool panel.
 *
 * Construction registers the service and starts the state document; Remote
 * callers await {@link ready} first, so a snapshot never observes a half-built
 * runtime.
 */
export class RelentlessSword extends TypertRemoteService {
  /** Prerequisite services of the Host row. */
  static inject = ['agents', 'tools']

  /** Resolves once the document is open and the stored masks are installed. */
  readonly ready: Promise<void>

  private store: RelentlessSwordStore | undefined
  private readonly restrictions = new Map<string, AppliedRestriction>()
  private readonly presetStaticIds = new Map<string, ReadonlySet<string>>()
  private readonly toolMounts = new SessionToolMounts()
  private readonly faceContexts = new Map<string, () => void>()
  private readonly controlGuards = new Map<string, () => void>()
  private readonly faceToolIds = new Map<string, ReadonlySet<string>>()
  private readonly toolNames = new Map<string, string>(Object.entries(SESSION_CONTROL_TOOL_NAMES_ZH))
  private reconciling = false

  /** @param ctx - Host context carrying `agents` and `tools`. */
  private readonly config: HostConfig

  /**
   * @param ctx - Host context carrying `agents` and `tools`.
   * @param config - state directory.
   */
  constructor(ctx: Context, config: HostConfig) {
    super(ctx, 'relentlessSword', { namespace: 'relentlessSword' })
    this.config = config
    this.ready = this.start()
  }

  /**
   * Supply the panel-only Chinese name for any tool.
   * @param toolId - model-facing tool id.
   * @param nameZh - short Chinese display name.
   * @returns a disposer that restores the previous hint.
   */
  registerToolName(toolId: string, nameZh: string): () => void {
    const id = toolId.trim()
    const name = nameZh.trim()
    if (id === '' || name === '') {
      throw new Error('relentless-sword: a tool name hint needs a tool id and a Chinese name')
    }
    const previous = this.toolNames.get(id)
    this.toolNames.set(id, name)
    this.emit({ action: 'catalog', id })
    return () => {
      if (this.toolNames.get(id) !== name) return
      if (previous === undefined) this.toolNames.delete(id)
      else this.toolNames.set(id, previous)
      this.emit({ action: 'catalog', id })
    }
  }

  /**
   * Read the session's tool surface.
   * @param sessionId - the session whose view renders the panel.
   * @returns the snapshot the panel renders.
   * @throws RelentlessSwordError `SESSION_NOT_FOUND` when no live Agent owns the id.
   */
  @Remote('list')
  async list(sessionId: string): Promise<CapabilitySnapshot> {
    try {
      await this.ready
      const agent = this.requireAgent(sessionId)
      return await this.buildSnapshot(agent)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Render the system prompt the active session actually assembles.
   * @param sessionId - target session.
   * @returns the rendered prompt, or an empty string when no prompt service is mounted.
   */
  @Remote('readSystemPrompt')
  async readSystemPrompt(sessionId: string): Promise<string> {
    try {
      await this.ready
      const agent = this.requireAgent(sessionId)
      const prompt = this.ctx.get('systemPrompt') as
        | { assemble(context?: { scope?: ScopeKey }): Promise<PromptAssembly> }
        | undefined
      if (prompt === undefined) return ''
      const scope = scopeOf(agent.ctx)
      const assembly = await prompt.assemble(scope === undefined ? {} : { scope })
      return [
        ...assembly.sections.map(section => section.text),
        ...assembly.contexts.map(context => context.text),
      ].filter(text => text.trim() !== '').join('\n\n')
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Turn 工具编辑模式 on or off for one session.
   * @param sessionId - target session.
   * @param enabled - true installs the session tool mask, false releases it.
   * @returns after the document write is durable and the mask is reconciled.
   */
  @Remote('getMode')
  async getMode(sessionId: string): Promise<boolean> {
    try {
      await this.ready
      return this.requireStore().orchestrated(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  @Remote('setMode')
  async setMode(sessionId: string, enabled: boolean): Promise<void> {
    try {
      await this.ready
      await this.requireStore().setOrchestrated(sessionId, enabled)
      const agent = this.ctx.agents.get(SessionId(sessionId))
      if (agent !== undefined) {
        this.capturePresetStatics(agent)
        this.applyRestriction(agent)
        const store = this.requireStore()
        await this.toolMounts.reconcile(
          agent, store.orchestrated(sessionId), new Set(store.enabledTools(sessionId)),
          isOfficialPreset(agent.session.header.agentPreset),
        )
      }
      this.emit({ action: 'setMode', sessionId, enabled })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Enable or disable one global tool for one session.
   * @param sessionId - target session.
   * @param toolId - global tool id.
   * @param enabled - false removes it from this session's next step.
   * @returns after the document write is durable and the mask is reinstalled.
   * @throws RelentlessSwordError `TOOL_UNKNOWN`, `TOOL_STATIC_LOCKED`, or `MODE_REQUIRED`.
   */
  @Remote('setTool')
  async setTool(sessionId: string, toolId: string, enabled: boolean): Promise<void> {
    try {
      await this.ready
      const agent = this.requireAgent(sessionId)
      const store = this.requireStore()
      // The two model-facing controls are only switchable from a session whose
      // 工具编辑模式 is on; the page that owns their switches is hidden otherwise.
      if (SESSION_CONTROL_TOOL_IDS.has(toolId) && !store.orchestrated(sessionId)) {
        throw new RelentlessSwordError(
          'MODE_REQUIRED',
          `工具 ${JSON.stringify(toolId)} 只能在开启工具编辑模式后由人手动开启或关闭`,
          { sessionId, toolId },
        )
      }
      // Capture the preset-owned surface before any managed suite can mount.
      // Official presets lock preset-owned managed ids; custom presets keep
      // those special ids switchable through the session gate.
      this.capturePresetStatics(agent)
      const global = this.globalDefinitions()
      const staticIds = this.presetStaticIds.get(sessionId) ?? new Set()
      const official = isOfficialPreset(agent.session.header.agentPreset)
      if (official && !global.has(toolId) && staticIds.has(toolId)) {
        throw new RelentlessSwordError('TOOL_STATIC_LOCKED', '预设默认工具，不能关闭', { toolId, sessionId })
      }
      if (!global.has(toolId) && !MANAGED_TOOL_IDS.has(toolId)) {
        if (this.agentDefinitions(agent).has(toolId)) {
          throw new RelentlessSwordError('TOOL_STATIC_LOCKED', '预设默认工具，不能关闭', { toolId, sessionId })
        }
        throw new RelentlessSwordError('TOOL_UNKNOWN', `tool ${JSON.stringify(toolId)} is not a global tool`, { toolId, sessionId })
      }
      await store.setTool(sessionId, toolId, enabled)
      this.capturePresetStatics(agent)
      this.applyRestriction(agent)
      await this.toolMounts.reconcile(
        agent, store.orchestrated(sessionId), new Set(store.enabledTools(sessionId)),
        isOfficialPreset(agent.session.header.agentPreset),
      )
      this.emit({ action: 'setTool', sessionId, id: toolId, enabled })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Read one live session's tool page for the model-facing view tool.
   * @param sessionId - target session identity.
   * @returns the rows the page renders and the ids an update may change.
   * @throws RelentlessSwordError `SESSION_NOT_FOUND` when no live Agent owns the id.
   */
  async sessionToolView(sessionId: string): Promise<SessionToolView> {
    await this.ready
    return this.buildSessionToolView(this.requireAgent(sessionId))
  }

  /**
   * Apply a validated batch of tool switches for the model-facing update tool.
   * Every id is checked against the target session's rendered tool page before
   * a single document commit, so a bad id rejects the whole batch.
   * @param sessionId - target session identity.
   * @param changes - tool ids and their next enablement.
   * @param editingMode - optional next state of 工具编辑模式; when supplied alone it only toggles the mode.
   * @returns the accepted changes and the refreshed page.
   * @throws RelentlessSwordError `MODE_REQUIRED`, `TOOL_CHANGE_INVALID`, or `TOOL_NOT_EDITABLE`.
   */
  async updateSessionTools(
    sessionId: string,
    changes: readonly SessionToolChange[],
    editingMode?: boolean,
  ): Promise<SessionToolUpdate> {
    await this.ready
    const agent = this.requireAgent(sessionId)
    const store = this.requireStore()
    if (editingMode === false && changes.length > 0) {
      throw new RelentlessSwordError('TOOL_CHANGE_INVALID', '关闭工具编辑模式时不能同时修改工具', { sessionId })
    }
    if (editingMode !== undefined && store.orchestrated(sessionId) !== editingMode) {
      await this.setMode(sessionId, editingMode)
    }
    const before = await this.buildSessionToolView(agent)
    if (!before.orchestrated) {
      if (changes.length === 0) return { ...before, applied: [] }
      throw new RelentlessSwordError(
        'MODE_REQUIRED',
        `会话 ${JSON.stringify(sessionId)} 未开启工具编辑模式，工具页面不显示任何工具，无法修改`,
        { sessionId },
      )
    }
    if (changes.length === 0) {
      if (editingMode !== undefined) return { ...before, applied: [] }
      throw new RelentlessSwordError('TOOL_CHANGE_INVALID', '至少需要一个工具变更', { sessionId })
    }
    const allowed = new Set(before.updatableToolIds)
    const seen = new Set<string>()
    for (const change of changes) {
      const toolId = change.toolId.trim()
      if (toolId === '') {
        throw new RelentlessSwordError('TOOL_CHANGE_INVALID', '工具 id 不能为空', { sessionId })
      }
      if (seen.has(toolId)) {
        throw new RelentlessSwordError('TOOL_CHANGE_INVALID', `工具 ${JSON.stringify(toolId)} 在同一批变更中重复`, {
          sessionId, toolId,
        })
      }
      seen.add(toolId)
      if (SESSION_CONTROL_TOOL_IDS.has(toolId)) {
        throw new RelentlessSwordError(
          'TOOL_NOT_EDITABLE',
          `工具 ${JSON.stringify(toolId)} 只能由人在工具页面手动开启或关闭`,
          { sessionId, toolId },
        )
      }
      if (!allowed.has(toolId)) {
        throw new RelentlessSwordError(
          'TOOL_NOT_EDITABLE',
          `工具 ${JSON.stringify(toolId)} 不在该会话工具页的可修改范围内；只能修改页面中开关可操作的动态工具`,
          { sessionId, toolId, updatableToolIds: before.updatableToolIds },
        )
      }
    }
    const normalized = changes.map(change => ({ toolId: change.toolId.trim(), enabled: change.enabled }))
    await store.setTools(sessionId, normalized)
    this.capturePresetStatics(agent)
    this.applyRestriction(agent)
    await this.toolMounts.reconcile(
      agent, store.orchestrated(sessionId), new Set(store.enabledTools(sessionId)),
      isOfficialPreset(agent.session.header.agentPreset),
    )
    for (const change of normalized) {
      this.emit({ action: 'setTool', sessionId, id: change.toolId, enabled: change.enabled })
    }
    const after = await this.buildSessionToolView(agent)
    return { ...after, applied: normalized }
  }

  /**
   * Whether a calling session may execute one model-facing control tool in its
   * next step. The check is intentionally independent of the registration:
   * registration makes the tool known, this gate decides whether a session may
   * see or call it.
   * @param sessionId - calling session identity.
   * @param toolId - one of the two control tool ids.
   * @returns true only while 工具编辑模式 is on and the tool is enabled.
   */
  sessionControlToolAvailable(sessionId: string, toolId: string): boolean {
    const store = this.store
    if (store === undefined || !SESSION_CONTROL_TOOL_IDS.has(toolId)) return false
    return store.orchestrated(sessionId) && store.enabledTools(sessionId).includes(toolId)
  }

  /**
   * Save one named tool selection.
   * @param name - operator-provided display name.
   * @param tools - dynamic tool ids the preset switches on.
   * @returns the committed preset.
   */
  @Remote('createToolPreset')
  async createToolPreset(name: string, tools: readonly string[]): Promise<ToolPresetEntry> {
    try {
      await this.ready
      const global = this.globalDefinitions()
      const enabled = tools.filter(id => global.has(id) || MANAGED_TOOL_IDS.has(id))
      if (enabled.length === 0) {
        throw new RelentlessSwordError('TOOL_UNKNOWN', '当前没有开启任何工具，无法创建工具组')
      }
      const created = await this.requireStore().createToolPreset(name, enabled)
      this.emit({ action: 'toolPresets', id: created.id })
      return created
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Delete one named tool selection.
   * @param id - preset identity.
   * @returns after the document write is durable.
   */
  @Remote('deleteToolPreset')
  async deleteToolPreset(id: string): Promise<void> {
    try {
      await this.ready
      await this.requireStore().deleteToolPreset(id)
      this.emit({ action: 'toolPresets', id })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Open the document, install stored masks, and attach the Agent listeners. */
  private async start(): Promise<void> {
    const store = await RelentlessSwordStore.open(this.config.stateDir)
    this.store = store
    this.ctx.on('agent/created', ({ agent }) => {
      this.installFaceContext(agent)
      this.reconcile()
    })
    this.ctx.on('agent/disposed', ({ agent }) => {
      this.restrictions.get(agent.session.id)?.release()
      this.restrictions.delete(agent.session.id)
      this.presetStaticIds.delete(agent.session.id)
      this.faceContexts.get(agent.session.id)?.()
      this.faceContexts.delete(agent.session.id)
      this.controlGuards.get(agent.session.id)?.()
      this.controlGuards.delete(agent.session.id)
      this.faceToolIds.delete(agent.session.id)
      void void this.toolMounts.dispose(agent.session.id)
      this.toolMounts.forget(agent.session.id)
    })
    this.ctx.on('tools/change', () => {
      // Static preset rows may register after the Agent is created. Keep the
      // panel's static/id split current without rerunning a restrict install
      // whose own tools/change notification could race the previous mask.
      for (const agent of this.ctx.agents.list()) this.capturePresetStatics(agent)
    })
    this.ctx.effect(() => () => {
      this.disposeRestrictions()
      for (const dispose of this.controlGuards.values()) dispose()
      this.controlGuards.clear()
      return this.toolMounts.disposeAll()
    }, 'relentless-sword.restrictions')
    this.reconcile()
  }

  /**
   * Register the durable model-facing tool face. Developer messages are a
   * UI/history channel; this context is the copy the provider actually sends
   * on every request, so the model cannot mistake the advertised schema for the
   * enabled set. It remains present while tool-editing mode is off so the model
   * always knows the actual default surface after a mode change.
   */
  private installFaceContext(agent: Agent): void {
    const sessionId = agent.session.id
    if (!this.faceContexts.has(sessionId)) {
      const dispose = agent.ctx.systemPrompt.context({
        name: 'relentless-sword:tool-face',
        order: 900,
        text: () => this.faceContextText(sessionId),
      })
      this.faceContexts.set(sessionId, dispose)
    }
    if (this.controlGuards.has(sessionId)) return
    // A step admitted while the mode was on can outlive the switch. The
    // registration condition hides the next step; this guard closes the stale
    // admitted set at dispatch time as `UNKNOWN_TOOL`, never as a normal denial
    // the model could retry through another tool.
    const disposeGuard = agent.ctx.on('tools/pre-execute', async (exec, next) => {
      if (!SESSION_CONTROL_TOOL_IDS.has(exec.name)) return next()
      if (this.sessionControlToolAvailable(sessionId, exec.name)) return next()
      return {
        kind: 'deny',
        reason: `unknown tool "${exec.name}"`,
        info: { name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' },
      }
    })
    this.controlGuards.set(sessionId, disposeGuard)
  }

  private faceContextText(sessionId: string): string {
    const store = this.store
    if (store === undefined) return ''
    const tools = this.faceTools(this.requireAgent(sessionId))
    const currentIds = new Set(tools.map(tool => tool.id))
    const previousIds = this.faceToolIds.get(sessionId)
    const added = previousIds === undefined
      ? []
      : [...currentIds].filter(id => !previousIds.has(id)).sort()
    const removed = previousIds === undefined
      ? []
      : [...previousIds].filter(id => !currentIds.has(id)).sort()
    this.faceToolIds.set(sessionId, currentIds)

    const label = (id: string): string => {
      const tool = tools.find(candidate => candidate.id === id)
      if (tool === undefined) return id
      const name = tool.nameZh === undefined ? tool.id : `${tool.nameZh}（${tool.id}）`
      return tool.failure === undefined ? name : `${name}（不可用：${tool.failure}）`
    }
    const enabled = tools.filter(tool => tool.enabled).map(tool => tool.id)
    const disabled = tools.filter(tool => !tool.enabled).map(tool => tool.id)
    const orchestrated = store.orchestrated(sessionId)
    return [
      '[Relentless-Sword 工具面]',
      `工具编辑模式：${orchestrated ? '开启' : '关闭（当前生效的是默认工具面）'}`,
      `已启用：${enabled.map(label).join('、') || '无'}`,
      `未启用/不可用：${disabled.map(label).join('、') || '无'}`,
      '调用规则：只有“已启用”中的工具可以执行。',
      `本轮新增工具：${added.map(label).join('、') || '无'}`,
      `本轮移除工具：${removed.map(label).join('、') || '无'}`,
    ].join('\n')
  }

  /**
   * Build the current model-facing tool surface. This is the same surface the
   * panel renders: locked preset tools, global tools, and managed extension
   * tools, with their actual session enablement and mount failure state.
   * @param agent - live Agent whose scope is read.
   * @returns the face rows in stable order.
   */
  private faceTools(agent: Agent): readonly FaceTool[] {
    const store = this.requireStore()
    const sessionId = agent.session.id
    const global = this.globalDefinitions()
    const agentScope = this.agentDefinitions(agent)
    const staticIds = this.presetStaticIds.get(sessionId)
      ?? new Set([...agentScope.keys()].filter(name => !global.has(name)))
    const official = isOfficialPreset(agent.session.header.agentPreset)
    const orchestrated = store.orchestrated(sessionId)
    const allowed = new Set(store.enabledTools(sessionId))
    const managedNames = new Map(MANAGED_SUITES.flatMap(
      suite => suite.tools.map(tool => [tool.id, tool.nameZh] as const),
    ))
    const nameOf = (id: string): string | undefined => this.toolNames.get(id) ?? managedNames.get(id)
    const tools = new Map<string, FaceTool>()
    const add = (id: string, enabled: boolean, locked: boolean, failure?: string): void => {
      if (tools.has(id)) return
      const nameZh = nameOf(id)
      tools.set(id, {
        id,
        ...(nameZh === undefined ? {} : { nameZh }),
        enabled,
        locked,
        ...(failure === undefined ? {} : { failure }),
      })
    }

    // Locked preset rows. While editing mode is off, every preset static tool
    // is part of the default surface and executes without the RelentlessSword gate.
    const lockedStaticIds = orchestrated && !official
      ? new Set([...staticIds].filter(name => !MANAGED_TOOL_IDS.has(name)))
      : staticIds
    for (const name of lockedStaticIds) {
      if (agentScope.has(name)) add(name, true, true)
    }

    // Every global tool is listed, including disabled ones. The two session
    // control tools are never part of the default face: they run only while
    // 工具编辑模式 is on and the session explicitly enabled them.
    for (const name of [...global.keys()].sort()) {
      // These two exist only for the editing surface. A mode-off session does
      // not advertise them at all, matching their absent step schema.
      if (SESSION_CONTROL_TOOL_IDS.has(name) && !orchestrated) continue
      const enabled = SESSION_CONTROL_TOOL_IDS.has(name)
        ? allowed.has(name)
        : !orchestrated || allowed.has(name)
      add(name, enabled, false)
    }

    // While editing, every managed-suite declaration is visible: enabled tools
    // execute, disabled tools fail as UNKNOWN_TOOL, and missing packages are
    // reported as unavailable rather than silently disappearing.
    if (orchestrated) {
      for (const suite of MANAGED_SUITES) {
        for (const tool of suite.tools) {
          if ((official && staticIds.has(tool.id)) || global.has(tool.id)) continue
          const owned = this.toolMounts.owns(sessionId, tool.id)
          const present = agentScope.has(tool.id)
          const failure = this.toolMounts.failure(sessionId, tool.id)
            ?? (owned || present ? undefined : '工具不可用')
          add(tool.id, allowed.has(tool.id) && failure === undefined, false, failure)
        }
      }
    }

    // Preserve any agent-scoped tool not classified above, so the face is the
    // complete surface rather than an allow-list of RelentlessSword-owned names.
    for (const name of [...agentScope.keys()].sort()) {
      if (global.has(name) || tools.has(name) || MANAGED_TOOL_IDS.has(name)) continue
      add(name, true, false)
    }
    return [...tools.values()]
  }

  /** Reinstall every live Agent's stored deny mask and managed mounts when they differ. */
  private reconcile(): void {
    if (this.reconciling) return
    this.reconciling = true
    try {
      const store = this.requireStore()
      const agents = this.ctx.agents.list()
      for (const agent of agents) {
        this.capturePresetStatics(agent)
        this.installFaceContext(agent)
      }
      for (const agent of agents) this.applyRestriction(agent)
      for (const agent of agents) {
        const sessionId = agent.session.id
        void this.toolMounts.reconcile(
          agent, store.orchestrated(sessionId), new Set(store.enabledTools(sessionId)),
          isOfficialPreset(agent.session.header.agentPreset),
        ).then(() => {
          // Mounting a suite emits tools/change; the next snapshot sees it.
          this.emit({ action: 'catalog', sessionId })
        }, () => {
          // The snapshot reports the failed suite on its tool rows; the change
          // event only asks the panel to re-read it.
          this.emit({ action: 'restriction', sessionId })
        })
      }
    } finally {
      this.reconciling = false
    }
  }

  /**
   * Capture the preset-owned static tool ids before any managed suite is
   * mounted into the Agent scope. A later mount must not be mistaken for a
   * preset row.
   * @param agent - live Agent whose scope is read.
   */
  private capturePresetStatics(agent: Agent): void {
    const sessionId = agent.session.id
    const global = this.globalDefinitions()
    const ids = new Set(this.presetStaticIds.get(sessionId) ?? [])
    for (const name of this.agentDefinitions(agent).keys()) {
      if (global.has(name)) continue
      // A managed suite mounted into the Agent scope is not a preset row. A
      // same-id registration that is not owned by our mount is preset static:
      // official presets lock it, custom presets gate it through pre-execute.
      // Ownership, not the id alone, decides this.
      if (MANAGED_TOOL_IDS.has(name) && !ids.has(name)
        && (this.toolMounts.owns(sessionId, name) || this.toolMounts.everOwned(sessionId, name))) continue
      ids.add(name)
    }
    this.presetStaticIds.set(sessionId, ids)
  }

  /**
   * Install one Agent's stored deny mask.
   * @param agent - live Agent whose scope receives the restriction.
   */
  private applyRestriction(agent: Agent): void {
    const sessionId = agent.session.id
    const store = this.requireStore()
    const known = this.globalDefinitions()
    const allowed = new Set(store.enabledTools(sessionId))
    const desired = store.orchestrated(sessionId)
      ? [...known.keys()].filter(id => !allowed.has(id)).sort()
      : []
    const applied = this.restrictions.get(sessionId)
    if (applied !== undefined && sameNames(applied.deny, desired)) return
    applied?.release()
    this.restrictions.delete(sessionId)
    if (desired.length === 0) return
    try {
      const release = agent.ctx.tools.restrict({ deny: desired })
      this.restrictions.set(sessionId, { deny: desired, release })
    } catch {
      // The mask could not be installed. The panel still reads the stored
      // state; the restriction event asks it to refresh.
      this.emit({ action: 'restriction', sessionId })
    }
  }

  /** Lift every installed restriction owned by this plugin. */
  private disposeRestrictions(): void {
    for (const applied of this.restrictions.values()) applied.release()
    this.restrictions.clear()
  }

  /**
   * Project one session snapshot onto the model-facing session tool view.
   * @param agent - the live Agent behind the session.
   * @returns the exact tool page rows and the model-editable ids.
   */
  private async buildSessionToolView(agent: Agent): Promise<SessionToolView> {
    const snapshot = await this.buildSnapshot(agent)
    const session = snapshot.sessions[0]
    const sessionId = agent.session.id
    const key = `session:${sessionId}`
    const orchestrated = session?.orchestrated === true
    const base = {
      sessionId,
      ...(session?.title === undefined ? {} : { title: session.title }),
      ...(session?.presetId === undefined ? {} : { presetId: session.presetId }),
      ...(session?.presetName === undefined ? {} : { presetName: session.presetName }),
      orchestrated,
    }
    if (!orchestrated) {
      return {
        ...base,
        tools: [],
        updatableToolIds: [],
        notice: '工具编辑模式未开启：工具页面不显示任何工具。',
      }
    }
    const face = splitToolFace(snapshot.tools, session?.presetId)
    // The panel draws switchable rows above the read-only static card; keep the
    // model-facing view in the same visual order.
    const tools: SessionToolRow[] = [...face.dynamicTools, ...face.staticTools].map(tool => ({
      id: tool.id,
      ...(tool.nameZh === undefined ? {} : { name: tool.nameZh }),
      group: tool.group,
      scope: tool.scope,
      origin: tool.origin,
      locked: tool.locked,
      enabled: tool.enabledBy?.[key] ?? true,
      ...(tool.failure === undefined ? {} : { failure: tool.failure }),
    }))
    const updatableToolIds = editableDynamicTools(snapshot.tools, session?.presetId)
      .map(tool => tool.id)
      .filter(id => !SESSION_CONTROL_TOOL_IDS.has(id))
    return {
      ...base,
      tools,
      updatableToolIds,
      ...(tools.length === 0 ? { notice: '工具页面当前没有可显示的工具。' } : {}),
    }
  }

  /**
   * Compose one session's tool-panel snapshot.
   * @param agent - the live Agent behind the session.
   * @returns the snapshot the panel renders.
   */
  private async buildSnapshot(agent: Agent): Promise<CapabilitySnapshot> {
    const store = this.requireStore()
    const sessionId = agent.session.id
    const key = `${'session'}:${sessionId}`
    const official = isOfficialPreset(agent.session.header.agentPreset)
    const global = this.globalDefinitions()
    const agentScope = this.agentDefinitions(agent)
    const staticIds = this.presetStaticIds.get(sessionId)
      ?? new Set([...agentScope.keys()].filter(name => !global.has(name)))
    const orchestrated = store.orchestrated(sessionId)
    const allowed = new Set(store.enabledTools(sessionId))
    const presetId = agent.session.header.agentPreset
    let presetName: string | undefined
    if (presetId !== undefined) {
      const registry = this.ctx.get('agentPresets') as
        | {
            list(): Promise<readonly { id: string; name?: string }[]>
            readDocument?(id: string): Promise<{ name?: string }>
          }
        | undefined
      presetName = (await registry?.list())?.find(preset => preset.id === presetId)?.name
      if (presetName === undefined && registry?.readDocument !== undefined) {
        try {
          presetName = (await registry.readDocument(presetId)).name
        } catch {
          presetName = undefined
        }
      }
    }
    const title = foldSessionTitle(agent.session.snapshotEvents())?.title
    presetName ??= presetId
    const live = this.ctx.agents.get(SessionId(sessionId)) !== undefined

    // Official presets own their special-tool rows, including managed ids, and
    // those rows stay locked. A custom preset may also compose a managed id
    // (read/edit/glob, ...), but that copy is still a RelentlessSword special tool: it is
    // switchable through the session gate, not a locked preset row.
    const lockedStaticIds = official
      ? staticIds
      : new Set([...staticIds].filter(name => !MANAGED_TOOL_IDS.has(name)))
    const staticTools: ToolEntry[] = []
    for (const name of lockedStaticIds) {
      if (!agentScope.has(name)) continue
      staticTools.push({
        id: name,
        ...(this.toolNames.get(name) === undefined ? {} : { nameZh: this.toolNames.get(name) as string }),
        group: 'static',
        scope: 'agent',
        origin: 'static',
        locked: true,
        ...(presetId === undefined ? {} : { sourcePresetId: presetId }),
        enabledBy: { [key]: true },
        stepBy: { [key]: 'active' },
      })
    }

    const dynamicTools: ToolEntry[] = [...global.keys()].sort().map((name): ToolEntry => {
      const enabled = SESSION_CONTROL_TOOL_IDS.has(name)
        ? orchestrated && allowed.has(name)
        : !orchestrated || allowed.has(name)
      return {
        id: name,
        ...(this.toolNames.get(name) === undefined ? {} : { nameZh: this.toolNames.get(name) as string }),
        group: 'registered',
        scope: 'global',
        origin: 'dynamic',
        locked: false,
        enabledBy: { [key]: enabled },
        stepBy: { [key]: enabled ? 'active' : 'hidden' },
      }
    })
    // Managed suite rows are visible only while orchestrated. They are not
    // registered until the user turns one on; the default is off. Preset-owned
    // rows and real global rows keep their own origin.
    if (orchestrated) {
      for (const suite of MANAGED_SUITES) {
        for (const tool of suite.tools) {
          if ((official && staticIds.has(tool.id)) || global.has(tool.id)) continue
          if (dynamicTools.some(entry => entry.id === tool.id)) continue
          const enabled = allowed.has(tool.id)
          const failure = this.toolMounts.failure(sessionId, tool.id)
          dynamicTools.push({
            id: tool.id,
            nameZh: tool.nameZh,
            group: 'managed',
            scope: 'agent',
            origin: 'dynamic',
            locked: false,
            ...(failure === undefined ? {} : { failure }),
            enabledBy: { [key]: enabled },
            stepBy: { [key]: enabled ? 'active' : 'hidden' },
          })
        }
      }
    }
    // A global row shadowed by an Agent-scoped definition is displayed as the
    // static row only; the client derives that from the static id set.
    const groups: ToolGroupEntry[] = dynamicTools.length === 0
      ? []
      : [{
          id: 'registered',
          scope: 'global',
          origin: 'dynamic',
          atomic: false,
          locked: false,
          tools: dynamicTools.map(tool => tool.id),
        }]

    const sessions: SessionRowEntry[] = [{
      id: sessionId,
      ...(title === undefined ? {} : { title }),
      ...(agent.session.header.cwd === undefined ? {} : { workspace: agent.session.header.cwd }),
      ...(presetId === undefined ? {} : { presetId }),
      ...(presetName === undefined ? {} : { presetName }),
      live,
      orchestrated,
    }]

    return {
      tools: [...staticTools, ...dynamicTools],
      groups,
      sessions,
      toolPresets: store.toolPresets().map(preset => ({ ...preset, tools: [...preset.tools] })),
    }
  }

  /** Every globally registered tool definition, keyed by name. */
  private globalDefinitions(): ReadonlyMap<string, { readonly name: string; readonly description: string }> {
    return new Map(this.ctx.tools.definitions().map(definition => [definition.name, definition]))
  }

  /**
   * Every definition one Agent resolves: globals plus its preset's scoped rows.
   * @param agent - live Agent whose scope is read.
   */
  private agentDefinitions(agent: Agent): ReadonlyMap<string, { readonly name: string; readonly description: string }> {
    const key: ScopeKey | undefined = scopeOf(agent.ctx)
    if (key === undefined) return this.globalDefinitions()
    const all = new Map<string, { readonly name: string; readonly description: string }>()
    for (const scopeKey of scopeChainOf(key)) {
      for (const definition of this.ctx.tools.definitions(scopeKey)) all.set(definition.name, definition)
    }
    return all
  }

  /**
   * Resolve the live Agent behind one session.
   * @param sessionId - session identity.
   * @returns the live Agent.
   * @throws RelentlessSwordError `SESSION_NOT_FOUND` when no Agent owns the id.
   */
  private requireAgent(sessionId: string): Agent {
    const agent = this.agentOf(sessionId)
    if (agent === undefined) {
      throw new RelentlessSwordError('SESSION_NOT_FOUND', `session ${JSON.stringify(sessionId)} is not live`, { sessionId })
    }
    return agent
  }

  private agentOf(sessionId: string): Agent | undefined {
    return this.ctx.agents.get(SessionId(sessionId))
  }

  private requireStore(): RelentlessSwordStore {
    if (this.store === undefined) throw new Error('relentless-sword is not ready')
    return this.store
  }

  private emit(change: RelentlessSwordChange): void {
    this.ctx.emit('relentless-sword/change', change)
  }
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index])
}
