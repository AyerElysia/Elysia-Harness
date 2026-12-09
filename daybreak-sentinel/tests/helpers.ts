/**
 * Test harness pieces shared by the Host behavior specs: a structural Agent
 * for the pre-step waterfall, and one synthetic pre-step that commits what the
 * gate injected the way the real loop commits an admitted message.
 */
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'

/** Signal used by the synthetic steps. */
export const SIGNAL = new AbortController().signal

/** What one synthetic pre-step decided. */
export interface StepResult {
  /** Messages the gate appended after the proposed message. */
  readonly injected: readonly UserMessage[]
}

/**
 * Build a structurally complete Agent around one session.
 * @param session - live session the Agent drives.
 * @param followup - wake sink; tests record the follow-up message.
 * @param inject - passive insert sink; tests record the pending message.
 * @returns the Agent and the mutable status holder.
 */
export function testAgent(
  session: Session,
  followup: (message: UserMessage) => void = () => {},
  inject: (message: UserMessage) => void = () => { throw new Error('the test agent does not accept pending context') },
): { readonly agent: Agent; status: { value: 'idle' | 'running' } } {
  const status: { value: 'idle' | 'running' } = { value: 'idle' }
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    model: unsupportedModel(),
    inbox: unsupportedInbox(),
    get status() { return status.value },
    ctx: new Context(),
    send: () => {},
    followup,
    steer: () => {},
    inject,
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  return { agent, status }
}

/**
 * Run the real pre-step waterfall and append the gate's snapshot to the surface.
 * @param ctx - Host context whose global gate listener is attached.
 * @param agent - Agent proposing the step.
 * @param step - step number inside the synthetic turn.
 * @param messages - messages the turn proposes; default one synthetic user message.
 * @returns the messages the gate injected after the proposed message.
 */
/** Read and clear direct follow-up messages queued by the no-queue delivery path. */
export function takeDirect(agent: Agent): readonly UserMessage[] {
  const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep]
  agent.inbox.clear()
  if (queued.length > 0) return queued
  // A real loop may claim a waking follow-up immediately and commit it to the
  // Session before the test reads the inbox. Read those relay messages back.
  return agent.session.snapshotEvents()
    .filter(event => event.type === 'user/message')
    .map(event => event.data)
    .filter((message): message is UserMessage => typeof message === 'object' && message !== null
      && (message as { readonly source?: { readonly kind?: unknown } }).source?.kind === 'daybreak-sentinel-context-relay')
}

export async function firePreStep(
  ctx: Context,
  agent: Agent,
  step = 1,
  messages?: readonly UserMessage[],
): Promise<StepResult> {
  const proposed = createUserMessage({ content: [{ type: 'text', text: `step ${String(step)}` }], source: { kind: 'user' } })
  const turnMessages = messages === undefined ? [proposed] : [...messages]
  const decision = await agentEvents(ctx, agent).waterfall(
    'agent/pre-step',
    {
      modelSelection: { provider: 'mock', model: 'mock' },
      messages: turnMessages,
      turn: 1,
      step,
      signal: SIGNAL,
    },
    () => Promise.resolve({ kind: 'enter' as const, messages: turnMessages }),
  )
  if (decision.kind !== 'enter') throw new Error('the gate rejected the synthetic step')
  const injected = decision.messages.filter(message => !turnMessages.includes(message))
  for (const message of injected) {
    agent.session.append('user/message', message, { surfaceOp: 'append' })
  }
  return { injected }
}

/**
 * Extract the text blocks of one user message.
 * @param message - message to read.
 * @returns the concatenated text blocks.
 */
export function textOf(message: UserMessage): string {
  return message.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

/** One fresh session for a structural Agent. */
export function newSession(id = 's1'): Session {
  return Session.create(SessionId(id))
}

/** Wait for real timers (the batching tests exercise the real scheduler). */
export async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}