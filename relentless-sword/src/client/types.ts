/**
 * Client-safe re-export of the shared wire types. The browser half imports the
 * same declarations the Host composes, so a field rename cannot drift between
 * the two programs.
 *
 * @module @elysium/relentless-sword/client/types
 */

export type {
  CapabilitySnapshot, PresetPrompt, ScopeKey, ScopeRef, SessionRowEntry, StepGate,
  ToolEntry, ToolGroupEntry, ToolOrigin, ToolPresetEntry, ToolScope,
} from '../types.ts'