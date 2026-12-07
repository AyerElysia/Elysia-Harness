/**
 * The shared tool-face projection is the single source of truth for what the
 * tool page renders and what the model-facing update may change.
 */
import { describe, expect, it } from 'vitest'
import type { ToolEntry } from '../src/types.ts'
import { editableDynamicTools, splitToolFace } from '../src/tool-face.ts'

function row(overrides: Partial<ToolEntry> & Pick<ToolEntry, 'id' | 'origin'>): ToolEntry {
  return {
    group: overrides.origin === 'static' ? 'static' : 'registered',
    scope: overrides.origin === 'static' ? 'agent' : 'global',
    locked: overrides.origin === 'static',
    enabledBy: { 'session:s1': true },
    stepBy: { 'session:s1': 'active' },
    ...overrides,
  }
}

describe('tool-face projection', () => {
  it('shows the locked static row and hides its official-preset duplicate', () => {
    const tools = [
      row({ id: 'read', origin: 'static', sourcePresetId: 'standard' }),
      row({ id: 'read', origin: 'dynamic' }),
      row({ id: 'alpha_tool', origin: 'dynamic' }),
    ]
    const face = splitToolFace(tools, 'standard')
    expect(face.staticTools.map(tool => tool.id)).toEqual(['read'])
    expect(face.dynamicTools.map(tool => tool.id)).toEqual(['alpha_tool'])
    expect(editableDynamicTools(tools, 'standard').map(tool => tool.id)).toEqual(['alpha_tool'])
  })

  it('keeps a custom preset dynamic duplicate and drops the static copy', () => {
    const tools = [
      row({ id: 'read', origin: 'static', sourcePresetId: 'custom-demo' }),
      row({ id: 'read', origin: 'dynamic' }),
    ]
    const face = splitToolFace(tools, 'custom-demo')
    expect(face.staticTools).toEqual([])
    expect(face.dynamicTools.map(tool => tool.id)).toEqual(['read'])
    expect(editableDynamicTools(tools, 'custom-demo').map(tool => tool.id)).toEqual(['read'])
  })

  it('never treats a failed switch as editable', () => {
    const tools = [
      row({ id: 'broken', origin: 'dynamic', failure: '工具不可用' }),
      row({ id: 'alpha_tool', origin: 'dynamic' }),
    ]
    expect(editableDynamicTools(tools, undefined).map(tool => tool.id)).toEqual(['alpha_tool'])
  })
})
