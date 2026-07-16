/**
 * Mock factories + fixtures for token-lean tests.
 *
 * Shapes mirror exactly what src/index.ts reads:
 *   messages.transform -> input.sessionID, output.messages[].parts[]
 *     part: { type, synthetic?, state?: { status, output, metadata?: { sessionId } } }
 *   tool.execute.after  -> input.tool, output.output, output.metadata?.sessionId
 *   tool.definition     -> input.toolID, output.description
 *   system.transform    -> output.system
 */
import type { Plugin } from "@opencode-ai/plugin"
import { fileURLToPath } from "node:url"

export const CONFIG_PATH = fileURLToPath(new URL("../config.json", import.meta.url))

// --- Plugin invocation helper ---
export async function getHooks(client: unknown = {}, serverUrl?: URL) {
  const mod = await import("../src/index.ts")
  const factory: Plugin = mod.default
  return factory({
    client: client as any,
    directory: "/test/project",
    serverUrl,
  } as any)
}

// --- Reminder block fixtures (match audit-confirmed anchors in src) ---

export const VERIFICATION_PROTOCOL_BLOCK = `<system-reminder>
**THE SUBAGENT JUST CLAIMED THIS TASK IS DONE.**
This is the full verification protocol. Adversarial verification required.
1. Read the diff.
2. Run lsp_diagnostics.
3. Run tests.
4. Gate check.
</system-reminder>`

export const ORCHESTRATOR_BLOCK = `<system-reminder>
**BOULDER STATE:** active
Plan step 3 of 7. Continue execution.
Evidence ledger updated.
</system-reminder>`

export const UNKNOWN_REMINDER_BLOCK = `<system-reminder>
Some random reminder that is neither verification nor orchestrator.
</system-reminder>`

// --- Tool description fixtures ---

export const LONG_READ_DESC = `Reads a file or directory from the local filesystem. If the path does not exist, an error is returned.

Usage:
- The filePath parameter should be an absolute path.
- By default, this tool returns up to 2000 lines from the start of the file.
- The offset parameter is the line number to start from (1-indexed).
- To read later sections, call this tool again with a larger offset.
- Use the grep tool to find specific content in large files or files with long lines.
- If you are unsure of the correct file path, use the glob tool to look up filenames by glob pattern.
- Contents are returned with each line prefixed by its line number as \`<line>: <content>\`. For example, if a file has contents "foo\\n", you will receive "1: foo\\n". For directories, entries are returned one per line (without line numbers) with a trailing \`/\` for subdirectories.
- Any line longer than 2000 characters is truncated.
- Call this tool in parallel when you know there are multiple files you want to read.
- Avoid tiny repeated slices (30 line chunks). If you need more context, read a larger window.
- This tool can read image files and PDFs and return them as file attachments.`

export const LONG_BASH_DESC = `Executes a given bash command in a persistent shell session with optional timeout, ensuring proper handling and security measures.

Be aware: OS: darwin, Shell: zsh

All commands run in the current working directory by default. Use the \`workdir\` parameter if you need to run a command in a different directory. AVOID using \`cd <directory> && <command>\` patterns - use \`workdir\` instead.

Use \`/var/folders/2w/m3fyx6nd4672tcvtjnvcxgdm0000gn/T/opencode\` for temporary work outside the workspace. This directory has already been created, already exists, and is pre-approved for external directory access.

IMPORTANT: This tool is for terminal operations like git, npm, docker, etc. DO NOT use it for file operations (reading, writing, editing, searching, finding files) - use the specialized tools for this instead.`

// --- Mock factories ---

export interface MockPart {
  type: string
  tool?: string
  synthetic?: boolean
  state?: {
    status: string
    output?: string
    metadata?: { sessionId?: string }
  }
}

export interface MockMessage {
  parts: MockPart[]
}

export function makeToolPart(overrides: Partial<MockPart> = {}): MockPart {
  return {
    type: "tool",
    tool: "task",
    state: {
      status: "completed",
      output: "",
      metadata: { sessionId: "ses_test" },
    },
    ...overrides,
  }
}

export function makeMessage(parts: MockPart[]): MockMessage {
  return { parts }
}

/** Build a messages array carrying reminder blocks in tool outputs. */
export function makeMessagesWithReminders(
  reminders: string[],
  sessionId = "ses_test",
): MockMessage[] {
  return [
    makeMessage([
      makeToolPart({
        state: { status: "completed", output: reminders[0] ?? "", metadata: { sessionId } },
      }),
    ]),
    ...(reminders.slice(1).map((r) =>
      makeMessage([
        makeToolPart({
          state: { status: "completed", output: r, metadata: { sessionId } },
        }),
      ])
    )),
  ]
}

/** A realistic task() result with all boilerplate that should be stripped. */
export const TASK_RESULT_FULL = `<task_metadata>
<task_id>bg_abc123</task_id>
<session_id>ses_xyz</session_id>
<category>deep</category>
</task_metadata>

## SUBAGENT WORK COMPLETED

**Subagent Response:**

I implemented the feature. Created file \`src/foo.ts\` with the new function.

---

to continue: task(task_id="ses_xyz", prompt="more work")
`

export const TASK_RESULT_CLEAN = `Just a clean result with no boilerplate at all.`
