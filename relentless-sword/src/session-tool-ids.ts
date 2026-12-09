/**
 * Stable ids and Chinese display names of the two model-facing session tool
 * controls. Ids are code, names are UI metadata; neither is persisted in the
 * state document.
 *
 * @module @elysium/relentless-sword/session-tool-ids
 */

/** Model-facing name of the session tool viewer. */
export const SESSION_TOOLS_LIST_TOOL = 'session_tools_list'

/** Model-facing name of the session tool updater. */
export const SESSION_TOOLS_UPDATE_TOOL = 'session_tools_update'

/** Chinese display name of the session tool viewer. */
export const SESSION_TOOLS_LIST_NAME_ZH = '查看会话工具'

/** Chinese display name of the session tool updater. */
export const SESSION_TOOLS_UPDATE_NAME_ZH = '修改会话工具'

/** Chinese display names of the two session tool-face controls. */
export const SESSION_CONTROL_TOOL_NAMES_ZH: Readonly<Record<string, string>> = {
  [SESSION_TOOLS_LIST_TOOL]: SESSION_TOOLS_LIST_NAME_ZH,
  [SESSION_TOOLS_UPDATE_TOOL]: SESSION_TOOLS_UPDATE_NAME_ZH,
}

/** The two tools a model-facing update may never switch itself. */
export const SESSION_CONTROL_TOOL_IDS: ReadonlySet<string> = new Set(Object.keys(SESSION_CONTROL_TOOL_NAMES_ZH))
