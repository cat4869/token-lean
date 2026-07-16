/**
 * token-lean — comprehensive test suite.
 *
 * Coverage map:
 *   1. tool.definition          — compressToolDescription, fail-safes, filter, flag
 *   2. messages.transform       — reminder dedup, types, synthetic skip, error threshold
 *   3. messages.transform       — result strips, tool filter, sessionId marker, flag
 *   4. system.transform         — pass-through
 *   5. config loading           — all-true, missing-file fallback, partial config
 *   6. feature-flag matrix      — 8 combinations gate each hook independently
 *   7. long-running robustness  — memory leak, large-array perf, per-request isolation
 *
 * Run: bun test
 */
import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test"
import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs"
import * as tokenLeanModule from "../src/index.ts"
import {
  compressKnownTaskEnvelope,
  distillBackgroundResult,
} from "../src/distillation.ts"
import {
  CONFIG_PATH,
  getHooks,
  VERIFICATION_PROTOCOL_BLOCK,
  ORCHESTRATOR_BLOCK,
  UNKNOWN_REMINDER_BLOCK,
  LONG_READ_DESC,
  LONG_BASH_DESC,
  makeToolPart,
  makeMessage,
  makeMessagesWithReminders,
  TASK_RESULT_FULL,
  TASK_RESULT_CLEAN,
} from "./helpers"

const ALL_TRUE_CONFIG = JSON.stringify({
  reminderDedup: true,
  resultCompression: true,
  toolDescriptionCompress: true,
})

describe("OpenCode plugin module contract", () => {
  test("entry module exports only the default plugin factory", () => {
    expect(Object.keys(tokenLeanModule)).toEqual(["default"])
    expect(typeof tokenLeanModule.default).toBe("function")
  })
})

// Backup/restore the real config.json around the whole suite.
let originalConfig: string | null = null
beforeAll(() => {
  if (existsSync(CONFIG_PATH)) {
    originalConfig = readFileSync(CONFIG_PATH, "utf-8")
  }
})
afterAll(() => {
  if (originalConfig !== null) {
    writeFileSync(CONFIG_PATH, originalConfig)
  } else if (existsSync(CONFIG_PATH)) {
    // was created by tests only — leave the backup-correct state
    writeFileSync(CONFIG_PATH, ALL_TRUE_CONFIG)
  }
})

// Most tests assume all-features-on; set it explicitly before each.
beforeEach(() => {
  writeFileSync(CONFIG_PATH, ALL_TRUE_CONFIG)
})

// ===========================================================================
// 1. tool.definition — compressToolDescription
// ===========================================================================
describe("tool.definition — tool description compression", () => {
  test("compresses a long built-in description (read): shorter + keeps first sentence + keywords", async () => {
    const hooks = await getHooks()
    const input = { toolID: "read" }
    const output = { description: LONG_READ_DESC }
    await hooks["tool.definition"](input, output)

    expect(output.description.length).toBeLessThan(LONG_READ_DESC.length)
    expect(output.description).toContain("Reads a file or directory")
    expect(output.description).toContain("Supports:")
  })

  test("compresses bash description — keywords in first sentence so no Supports: suffix", async () => {
    const hooks = await getHooks()
    const input = { toolID: "bash" }
    const output = { description: LONG_BASH_DESC }
    await hooks["tool.definition"](input, output)

    // bash first sentence itself contains 'persistent'/'shell session'/'timeout'
    // -> firstHasKeywords=true -> only the first sentence is kept (no "Supports:" appended)
    expect(output.description.length).toBeLessThan(LONG_BASH_DESC.length)
    expect(output.description.toLowerCase()).toContain("shell")
    expect(output.description.toLowerCase()).toContain("persistent")
    expect(output.description).not.toContain("Supports:")
  })

  test("fail-safe 0: description < 200 chars is returned unchanged", async () => {
    const hooks = await getHooks()
    const short = "Short description under two hundred characters. Done."
    const input = { toolID: "read" }
    const output = { description: short }
    await hooks["tool.definition"](input, output)
    expect(output.description).toBe(short)
  })

  test("fail-safe 1: if compressed would be >= original length, keeps original", async () => {
    const hooks = await getHooks()
    // 201+ char single sentence, no period until the very end, no keywords.
    // firstSentence = entire string, no keywords -> compressed == original -> kept.
    const single = "A".repeat(250) + "."
    const input = { toolID: "read" }
    const output = { description: single }
    await hooks["tool.definition"](input, output)
    expect(output.description).toBe(single)
  })

  test("fail-safe 2: if compressed < 30 chars, keeps original", async () => {
    const hooks = await getHooks()
    // A first sentence of ~12 chars + padding to pass the 200-char gate but no
    // keyword and a body that doesn't add to firstSentence.
    const desc = "Tiny head.\n" + "x".repeat(220)
    const input = { toolID: "read" }
    const output = { description: desc }
    await hooks["tool.definition"](input, output)
    // firstSentence "Tiny head." = 10 chars + "Supports:"? no keywords -> 10 chars < 30 -> keep original
    expect(output.description).toBe(desc)
  })

  test("BUILTIN_TOOLS filter: only read/edit/bash/grep/glob/write/list/fetch are compressed", async () => {
    const hooks = await getHooks()
    const builtins = ["read", "edit", "bash", "grep", "glob", "write", "list", "fetch"]
    for (const id of builtins) {
      const output = { description: LONG_READ_DESC }
      await hooks["tool.definition"]({ toolID: id }, output)
      expect(output.description.length).toBeLessThan(LONG_READ_DESC.length)
    }
  })

  test("MCP/plugin tools are never compressed (e.g. context7_docs, task, background_output)", async () => {
    const hooks = await getHooks()
    for (const id of ["context7_docs", "task", "background_output", "webfetch", "custom_tool"]) {
      const output = { description: LONG_READ_DESC }
      await hooks["tool.definition"]({ toolID: id }, output)
      expect(output.description).toBe(LONG_READ_DESC)
    }
  })

  test("feature flag off (toolDescriptionCompress:false) -> no compression", async () => {
    writeFileSync(
      CONFIG_PATH,
      JSON.stringify({ toolDescriptionCompress: false, reminderDedup: true, resultCompression: true }),
    )
    const hooks = await getHooks()
    const output = { description: LONG_READ_DESC }
    await hooks["tool.definition"]({ toolID: "read" }, output)
    expect(output.description).toBe(LONG_READ_DESC)
  })

  test("missing toolID -> no-op (no throw)", async () => {
    const hooks = await getHooks()
    const output = { description: LONG_READ_DESC }
    await expect(hooks["tool.definition"]({}, output)).resolves.toBeUndefined()
    expect(output.description).toBe(LONG_READ_DESC)
  })

  test("non-string description -> no-op (no throw)", async () => {
    const hooks = await getHooks()
    const output: any = { description: 12345 }
    await expect(hooks["tool.definition"]({ toolID: "read" }, output)).resolves.toBeUndefined()
    expect(output.description).toBe(12345)
  })
})

// ===========================================================================
// 2. messages.transform — reminder dedup
// ===========================================================================
describe("messages.transform — reminder dedup", () => {
  test("first VERIFICATION_PROTOCOL occurrence is kept in full", async () => {
    const hooks = await getHooks()
    const output = { messages: makeMessagesWithReminders([VERIFICATION_PROTOCOL_BLOCK]) }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_first" }, output)
    const out = (output.messages[0].parts[0] as any).state.output
    expect(out).toBe(VERIFICATION_PROTOCOL_BLOCK)
  })

  test("second VERIFICATION_PROTOCOL occurrence is replaced with actionable summary", async () => {
    const hooks = await getHooks()
    const output = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_dedup_v" }, output)

    const first = (output.messages[0].parts[0] as any).state.output
    const second = (output.messages[1].parts[0] as any).state.output
    expect(first).toBe(VERIFICATION_PROTOCOL_BLOCK)
    expect(second).not.toBe(VERIFICATION_PROTOCOL_BLOCK)
    expect(second).toContain("验证协议摘要")
    expect(second).toContain("task(task_id=")
  })

  test("first ORCHESTRATOR kept, second replaced", async () => {
    const hooks = await getHooks()
    const output = {
      messages: makeMessagesWithReminders([ORCHESTRATOR_BLOCK, ORCHESTRATOR_BLOCK]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_dedup_o" }, output)
    const first = (output.messages[0].parts[0] as any).state.output
    const second = (output.messages[1].parts[0] as any).state.output
    expect(first).toBe(ORCHESTRATOR_BLOCK)
    expect(second).not.toBe(ORCHESTRATOR_BLOCK)
    expect(second).toContain("验证协议摘要")
  })

  test("VERIFICATION and ORCHESTRATOR are independent dedup types (both firsts kept)", async () => {
    const hooks = await getHooks()
    const output = {
      messages: makeMessagesWithReminders([VERIFICATION_PROTOCOL_BLOCK, ORCHESTRATOR_BLOCK]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_indep" }, output)
    expect((output.messages[0].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
    expect((output.messages[1].parts[0] as any).state.output).toBe(ORCHESTRATOR_BLOCK)
  })

  test("unknown reminder type is never deduped (always kept)", async () => {
    const hooks = await getHooks()
    const output = {
      messages: makeMessagesWithReminders([UNKNOWN_REMINDER_BLOCK, UNKNOWN_REMINDER_BLOCK]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_unknown" }, output)
    expect((output.messages[0].parts[0] as any).state.output).toBe(UNKNOWN_REMINDER_BLOCK)
    expect((output.messages[1].parts[0] as any).state.output).toBe(UNKNOWN_REMINDER_BLOCK)
  })

  test("synthetic parts are skipped (not deduped)", async () => {
    const hooks = await getHooks()
    const synthPart = makeToolPart({
      synthetic: true,
      state: { status: "completed", output: VERIFICATION_PROTOCOL_BLOCK },
    })
    const realPart = makeToolPart({
      state: { status: "completed", output: VERIFICATION_PROTOCOL_BLOCK },
    })
    const output = { messages: [makeMessage([synthPart]), makeMessage([realPart])] }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_synth" }, output)
    // synthetic left untouched; real one is the "first" real -> kept full
    expect((output.messages[0].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
    expect((output.messages[1].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
  })

  test("non-tool parts and non-completed states are skipped", async () => {
    const hooks = await getHooks()
    const output = {
      messages: [
        makeMessage([{ type: "text", state: { status: "completed", output: VERIFICATION_PROTOCOL_BLOCK } }]),
        makeMessage([{ type: "tool", state: { status: "running", output: VERIFICATION_PROTOCOL_BLOCK } }]),
        makeMessage([makeToolPart({ state: { status: "completed", output: VERIFICATION_PROTOCOL_BLOCK } })]),
      ],
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_skip" }, output)
    // none of the first two qualify; third is the first qualifying -> kept full
    expect((output.messages[2].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
  })

  test("non-string output is skipped (no throw)", async () => {
    const hooks = await getHooks()
    const output = {
      messages: [
        makeMessage([makeToolPart({ state: { status: "completed", output: 123 as any } })]),
        makeMessage([makeToolPart({ state: { status: "completed", output: VERIFICATION_PROTOCOL_BLOCK } })]),
      ],
    }
    await expect(
      hooks["experimental.chat.messages.transform"]({ sessionID: "ses_nonstr" }, output),
    ).resolves.toBeUndefined()
  })

  test("messages not an array -> no-op (no throw)", async () => {
    const hooks = await getHooks()
    const output: any = { messages: "not-an-array" }
    await expect(
      hooks["experimental.chat.messages.transform"]({ sessionID: "ses_noarr" }, output),
    ).resolves.toBeUndefined()
  })

  test("feature flag off (reminderDedup:false) -> no dedup, second occurrence kept", async () => {
    writeFileSync(
      CONFIG_PATH,
      JSON.stringify({ reminderDedup: false, resultCompression: true, toolDescriptionCompress: true }),
    )
    const hooks = await getHooks()
    const output = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_flagoff" }, output)
    expect((output.messages[1].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
  })

  test("error threshold: 3 errors in a session disable dedup for that session on next call", async () => {
    const hooks = await getHooks()
    const sid = "ses_threshold_unique"
    // Build a message whose `.parts` access throws (triggers msgError -> counter++).
    const throwingMsg = () => {
      const m: any = {}
      Object.defineProperty(m, "parts", {
        get() {
          throw new Error("boom")
        },
        configurable: true,
      })
      return m
    }
    // One call with 3 throwing messages => 3 increments, but loop continues (no early return mid-call).
    const out1 = { messages: [throwingMsg(), throwingMsg(), throwingMsg()] }
    await hooks["experimental.chat.messages.transform"]({ sessionID: sid }, out1)

    // Next call with a real dedup-able pair => early return, NO dedup happens.
    const out2 = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: sid }, out2)
    // second occurrence NOT replaced because dedup disabled for this session
    expect((out2.messages[1].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
  })
})

// ===========================================================================
// 3. messages.transform — result boilerplate stripping
// ===========================================================================
describe("messages.transform — result compression", () => {
  test("task() full result: known wrappers stripped, markdown preserved, marker appended", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      tool: "task",
      state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_xyz" } },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    const output = (messages[0].parts[0] as any).state.output

    expect(output).not.toContain("<task_metadata>")
    expect(output).not.toContain("## SUBAGENT WORK COMPLETED")
    expect(output).not.toContain("**Subagent Response:**")
    expect(output).not.toContain('to continue: task(task_id=')
    expect(output).toMatch(/^---\s*$/m)
    expect(output).toContain("Created file `src/foo.ts`")
    expect(output).toContain("[result compressed by token-lean, full session: ses_xyz]")
  })

  test("background_output() result is also compressed", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      tool: "background_output",
      state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_bg" } },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).not.toContain("<task_metadata>")
    expect(output).toContain("[result compressed by token-lean, full session: ses_bg]")
  })

  test("tool filter: non-task/background_output tools are untouched", async () => {
    const hooks = await getHooks()
    for (const tool of ["read", "edit", "bash", "grep", "glob", "write", "custom"]) {
      const messages = [makeMessage([makeToolPart({
        tool,
        state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_x" } },
      })])]
      await hooks["experimental.chat.messages.transform"]({}, { messages })
      expect((messages[0].parts[0] as any).state.output).toBe(TASK_RESULT_FULL)
    }
  })

  test("intentional consecutive newlines are preserved", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      state: { status: "completed", output: "line1\n\n\n\n\nline2", metadata: { sessionId: "ses_nl" } },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe("line1\n\n\n\n\nline2")
  })

  test("standalone markdown separator lines are preserved", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      state: { status: "completed", output: "a\n---\nb", metadata: {} },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe("a\n---\nb")
  })

  test("clean output with no matching boilerplate is unchanged and gets no marker", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      state: { status: "completed", output: TASK_RESULT_CLEAN, metadata: { sessionId: "ses_clean" } },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).toBe(TASK_RESULT_CLEAN)
    expect(output).not.toContain("[result compressed by token-lean")
  })

  test("feature flag off (resultCompression:false) -> untouched", async () => {
    writeFileSync(
      CONFIG_PATH,
      JSON.stringify({ reminderDedup: true, resultCompression: false, toolDescriptionCompress: true }),
    )
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_xyz" } },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe(TASK_RESULT_FULL)
  })

  test("non-string output -> no-op (no throw)", async () => {
    const hooks = await getHooks()
    const structured = { structured: true }
    const messages: any[] = [makeMessage([makeToolPart({
      state: { status: "completed", output: structured as any, metadata: { sessionId: "ses_s" } },
    })])]
    await expect(hooks["experimental.chat.messages.transform"]({}, { messages })).resolves.toBeUndefined()
    expect(messages[0].parts[0].state.output).toEqual(structured)
  })

  test("sessionId marker only appended when metadata.sessionId is a non-empty string", async () => {
    const hooks = await getHooks()
    for (const metadata of [{}, { sessionId: "" }]) {
      const messages = [makeMessage([makeToolPart({
        state: { status: "completed", output: "a\n---\nb", metadata },
      })])]
      await hooks["experimental.chat.messages.transform"]({}, { messages })
      const output = (messages[0].parts[0] as any).state.output
      expect(output).toBe("a\n---\nb")
      expect(output).not.toContain("[result compressed by token-lean")
    }
  })
})

describe("messages.transform result compression edge cases", () => {
  test("non-string state.output -> no crash, no change", async () => {
    const hooks = await getHooks()
    const messages: any[] = [makeMessage([makeToolPart({
      state: { status: "completed", output: undefined, metadata: { sessionId: "ses_non_string" } },
    })])]
    await expect(hooks["experimental.chat.messages.transform"]({}, { messages })).resolves.toBeUndefined()
    expect(messages[0].parts[0].state.output).toBeUndefined()
  })

  test("empty string state.output -> no crash, no marker", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart()])]
    await expect(hooks["experimental.chat.messages.transform"]({}, { messages })).resolves.toBeUndefined()
    expect((messages[0].parts[0] as any).state.output).toBe("")
  })

  for (const status of ["pending", "running", "error"]) {
    test(`state.status ${status} -> skipped`, async () => {
      const hooks = await getHooks()
      const messages = [makeMessage([makeToolPart({
        state: { status, output: TASK_RESULT_FULL, metadata: { sessionId: `ses_${status}` } },
      })])]
      await hooks["experimental.chat.messages.transform"]({}, { messages })
      expect((messages[0].parts[0] as any).state.output).toBe(TASK_RESULT_FULL)
    })
  }

  test("marked output with residual OMO envelope is self-healed without duplicate marker", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      state: {
        status: "completed",
        output: `Report\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n[result compressed by token-lean, full session: ses_child]\n\nto continue: task(task_id="ses_child", prompt="...")`,
        metadata: { sessionId: "ses_child" },
      },
    })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).toContain("Report")
    expect(output).not.toContain("<task_metadata>")
    expect(output).not.toContain("to continue:")
    expect(output.match(/\[result compressed by token-lean/g)?.length).toBe(1)
  })

  test("idempotency: calling hook 3x produces single marker", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({
      state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_idempotent" } },
    })])]
    for (let i = 0; i < 3; i++) {
      await hooks["experimental.chat.messages.transform"]({}, { messages })
    }
    const output = (messages[0].parts[0] as any).state.output
    expect(output.match(/\[result compressed by token-lean/g)?.length).toBe(1)
  })

  test("missing metadata entirely -> strips applied, no marker, no crash", async () => {
    const hooks = await getHooks()
    const messages: any[] = [makeMessage([makeToolPart({
      state: { status: "completed", output: TASK_RESULT_FULL, metadata: undefined },
    })])]
    await expect(hooks["experimental.chat.messages.transform"]({}, { messages })).resolves.toBeUndefined()
    const output = messages[0].parts[0].state.output
    expect(output).not.toContain("<task_metadata>")
    expect(output).not.toContain("[result compressed by token-lean")
  })

  test("read tool with markdown separator preserved", async () => {
    const hooks = await getHooks()
    const original = "line1\n---\nline2"
    const messages = [makeMessage([makeToolPart({ tool: "read", state: {
      status: "completed", output: original, metadata: { sessionId: "ses_read" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe(original)
  })

  test("read tool with intentional blank lines preserved", async () => {
    const hooks = await getHooks()
    const original = "para1\n\n\npara2"
    const messages = [makeMessage([makeToolPart({ tool: "read", state: {
      status: "completed", output: original, metadata: { sessionId: "ses_read_blank" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe(original)
  })

  test("bash tool with git log output preserved", async () => {
    const hooks = await getHooks()
    const original = "commit abc\n\n\ncommit def\n---\nsummary"
    const messages = [makeMessage([makeToolPart({ tool: "bash", state: {
      status: "completed", output: original, metadata: { sessionId: "ses_bash" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe(original)
  })

  test("synthetic part -> skipped for compression", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({ synthetic: true, state: {
      status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_synthetic" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    expect((messages[0].parts[0] as any).state.output).toBe(TASK_RESULT_FULL)
  })

  test("multiple task tools in one message -> each compressed independently", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([
      makeToolPart({ state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_one" } } }),
      makeToolPart({ state: { status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_two" } } }),
    ])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    const outputs = messages[0].parts.map((part: any) => part.state.output)
    expect(outputs[0]).toContain("full session: ses_one")
    expect(outputs[1]).toContain("full session: ses_two")
    expect(outputs.every((output: string) => !output.includes("<task_metadata>"))).toBe(true)
  })
})

describe("messages.transform integration: dedup + compression", () => {
  test("same task output with reminder and boilerplate -> both processed in one pass", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({ state: {
      status: "completed",
      output: `${VERIFICATION_PROTOCOL_BLOCK}\n${TASK_RESULT_FULL}`,
      metadata: { sessionId: "ses_same_part" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({ sessionID: "req_same_part" }, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).toContain("THE SUBAGENT JUST CLAIMED THIS TASK IS DONE")
    expect(output).not.toContain("<task_metadata>")
    expect(output).toContain("full session: ses_same_part")
  })

  test("dedup crosses messages while compression applies per part", async () => {
    const hooks = await getHooks()
    const messages = ["ses_cross_1", "ses_cross_2"].map((sid) => makeMessage([makeToolPart({ state: {
      status: "completed",
      output: `${VERIFICATION_PROTOCOL_BLOCK}\n${TASK_RESULT_FULL}`,
      metadata: { sessionId: sid },
    } })]))
    await hooks["experimental.chat.messages.transform"]({ sessionID: "req_cross" }, { messages })
    const outputs = messages.map((message) => (message.parts[0] as any).state.output)
    expect(outputs[0]).toContain("THE SUBAGENT JUST CLAIMED THIS TASK IS DONE")
    expect(outputs[1]).toContain("验证协议摘要")
    expect(outputs.every((output) => !output.includes("<task_metadata>"))).toBe(true)
    expect(outputs[0]).toContain("full session: ses_cross_1")
    expect(outputs[1]).toContain("full session: ses_cross_2")
  })

  test("reminderDedup off, resultCompression on -> only compression applies", async () => {
    writeFileSync(CONFIG_PATH, JSON.stringify({ reminderDedup: false, resultCompression: true, toolDescriptionCompress: true }))
    const hooks = await getHooks()
    const original = `${VERIFICATION_PROTOCOL_BLOCK}\n${TASK_RESULT_FULL}`
    const messages = [makeMessage([makeToolPart({ state: {
      status: "completed", output: original, metadata: { sessionId: "ses_compression_only" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({}, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).toContain("THE SUBAGENT JUST CLAIMED THIS TASK IS DONE")
    expect(output).not.toContain("<task_metadata>")
  })

  test("resultCompression off, reminderDedup on -> only dedup applies", async () => {
    writeFileSync(CONFIG_PATH, JSON.stringify({ reminderDedup: true, resultCompression: false, toolDescriptionCompress: true }))
    const hooks = await getHooks()
    const messages = [0, 1].map(() => makeMessage([makeToolPart({ state: {
      status: "completed",
      output: `${VERIFICATION_PROTOCOL_BLOCK}\n${TASK_RESULT_FULL}`,
      metadata: { sessionId: "ses_dedup_only" },
    } })]))
    await hooks["experimental.chat.messages.transform"]({ sessionID: "req_dedup_only" }, { messages })
    const second = (messages[1].parts[0] as any).state.output
    expect(second).toContain("验证协议摘要")
    expect(second).toContain("<task_metadata>")
    expect(second).not.toContain("[result compressed by token-lean")
  })

  test("ordering safety: dedup output feeds into compression", async () => {
    const hooks = await getHooks()
    const messages = [makeMessage([makeToolPart({ state: {
      status: "completed",
      output: `${VERIFICATION_PROTOCOL_BLOCK}\n\n\n${VERIFICATION_PROTOCOL_BLOCK}\n\n\n${TASK_RESULT_FULL}`,
      metadata: { sessionId: "ses_ordering" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({ sessionID: "req_ordering" }, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).toContain("验证协议摘要")
    expect(output).not.toContain("<task_metadata>")
  })

  test("dedup error threshold does not disable resultCompression", async () => {
    const hooks = await getHooks()
    const sessionID = "ses_integration_threshold"
    const throwingMsg = () => {
      const message: any = {}
      Object.defineProperty(message, "parts", { get() { throw new Error("integration boom") } })
      return message
    }
    await hooks["experimental.chat.messages.transform"](
      { sessionID },
      { messages: [throwingMsg(), throwingMsg(), throwingMsg()] },
    )
    const messages = [makeMessage([makeToolPart({ state: {
      status: "completed", output: TASK_RESULT_FULL, metadata: { sessionId: "ses_after_errors" },
    } })])]
    await hooks["experimental.chat.messages.transform"]({ sessionID }, { messages })
    const output = (messages[0].parts[0] as any).state.output
    expect(output).not.toContain("<task_metadata>")
    expect(output).toContain("full session: ses_after_errors")
  })
})

// ===========================================================================
// 4. system.transform — pass-through
// ===========================================================================
describe("system.transform — pass-through", () => {
  test("does not modify output.system", async () => {
    const hooks = await getHooks()
    const sys = "ORIGINAL SYSTEM PROMPT"
    const output: any = { system: sys }
    await hooks["experimental.chat.system.transform"]({}, output)
    expect(output.system).toBe(sys)
  })

  test("no output.system field -> still no throw", async () => {
    const hooks = await getHooks()
    const output: any = {}
    await expect(hooks["experimental.chat.system.transform"]({}, output)).resolves.toBeUndefined()
  })
})

// ===========================================================================
// 5. config loading
// ===========================================================================
describe("config loading", () => {
  test("all flags true (explicit) compresses all three surfaces", async () => {
    writeFileSync(CONFIG_PATH, ALL_TRUE_CONFIG)
    const hooks = await getHooks()
    // tool.definition works
    const td: any = { description: LONG_READ_DESC }
    await hooks["tool.definition"]({ toolID: "read" }, td)
    expect(td.description.length).toBeLessThan(LONG_READ_DESC.length)
  })

  test("missing config.json falls back to all-features-enabled defaults", async () => {
    // remove config, fresh factory reads defaults via catch
    const tmp = CONFIG_PATH + ".bak_test"
    copyFileSync(CONFIG_PATH, tmp)
    writeFileSync(CONFIG_PATH, "") // empty file -> JSON.parse throws -> catch -> defaults
    const hooks = await getHooks()
    // defaults have reminderDedup:true, so dedup runs:
    const output = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_missing_cfg" }, output)
    expect((output.messages[1].parts[0] as any).state.output).not.toBe(VERIFICATION_PROTOCOL_BLOCK)
    // restore
    copyFileSync(tmp, CONFIG_PATH)
  })

  test("partial config: unlisted flags are undefined -> those hooks no-op (documented behavior)", async () => {
    writeFileSync(CONFIG_PATH, JSON.stringify({ reminderDedup: false }))
    const hooks = await getHooks()
    // reminderDedup explicitly false -> dedup skipped
    const mt = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_partial" }, mt)
    expect((mt.messages[1].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)

    // toolDescriptionCompress undefined (falsy) -> no compression
    const td: any = { description: LONG_READ_DESC }
    await hooks["tool.definition"]({ toolID: "read" }, td)
    expect(td.description).toBe(LONG_READ_DESC)
  })
})

// ===========================================================================
// 6. feature-flag combination matrix
// ===========================================================================
describe("feature-flag matrix — each flag gates only its own hook", () => {
  const combos: Array<{ r: boolean; c: boolean; t: boolean }> = []
  for (const r of [false, true]) for (const c of [false, true]) for (const t of [false, true]) {
    combos.push({ r, c, t })
  }

  for (const { r, c, t } of combos) {
    const label = `reminderDedup=${r} resultCompression=${c} toolDescriptionCompress=${t}`
    test(label, async () => {
      writeFileSync(
        CONFIG_PATH,
        JSON.stringify({ reminderDedup: r, resultCompression: c, toolDescriptionCompress: t }),
      )
      const hooks = await getHooks()

      // Both features share messages.transform: each tool output contains a reminder and task boilerplate.
      const mt = { messages: [
        makeMessage([makeToolPart({ state: {
          status: "completed",
          output: `${VERIFICATION_PROTOCOL_BLOCK}\n${TASK_RESULT_FULL}`,
          metadata: { sessionId: "ses_m1" },
        } })]),
        makeMessage([makeToolPart({ state: {
          status: "completed",
          output: `${VERIFICATION_PROTOCOL_BLOCK}\n${TASK_RESULT_FULL}`,
          metadata: { sessionId: "ses_m2" },
        } })]),
      ] }
      await hooks["experimental.chat.messages.transform"]({ sessionID: `ses_matrix_${r}_${c}_${t}` }, mt)
      const secondOutput = (mt.messages[1].parts[0] as any).state.output
      const deduped = !secondOutput.includes("THE SUBAGENT JUST CLAIMED THIS TASK IS DONE")
      expect(deduped).toBe(r)

      const compressedResult = !secondOutput.includes("<task_metadata>")
      expect(compressedResult).toBe(c)

      // toolDescriptionCompress gate
      const td: any = { description: LONG_READ_DESC }
      await hooks["tool.definition"]({ toolID: "read" }, td)
      const compressedDesc = td.description !== LONG_READ_DESC
      expect(compressedDesc).toBe(t)
    })
  }
})

// ===========================================================================
// 7. long-running robustness
// ===========================================================================
describe("long-running robustness", () => {
  test("per-request seenTypes isolation: two separate calls each keep their first occurrence", async () => {
    const hooks = await getHooks()
    // call 1
    const o1 = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_iso1" }, o1)
    // call 2 (fresh request) — its first occurrence should ALSO be kept in full
    const o2 = {
      messages: makeMessagesWithReminders([VERIFICATION_PROTOCOL_BLOCK]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_iso2" }, o2)
    expect((o1.messages[1].parts[0] as any).state.output).not.toBe(VERIFICATION_PROTOCOL_BLOCK)
    expect((o2.messages[0].parts[0] as any).state.output).toBe(VERIFICATION_PROTOCOL_BLOCK)
  })

  test("FIXED — dedupErrorCounts FIFO eviction: oldest evicted on overflow, session re-enabled on next access", async () => {
    writeFileSync(
      CONFIG_PATH,
      JSON.stringify({
        reminderDedup: true,
        resultCompression: true,
        toolDescriptionCompress: true,
        dedupErrorMapMax: 5,
      }),
    )
    const hooks = await getHooks()

    const throwingMsg = () => {
      const m: any = {}
      Object.defineProperty(m, "parts", {
        get() {
          throw new Error("boom")
        },
        configurable: true,
      })
      return m
    }
    const registerOneError = (sid: string) =>
      hooks["experimental.chat.messages.transform"](
        { sessionID: sid },
        { messages: [throwingMsg()] },
      )

    const victimSid = "ses_victim_unique"
    for (let i = 0; i < 3; i++) await registerOneError(victimSid)

    const victimOutputBefore = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: victimSid }, victimOutputBefore)
    expect((victimOutputBefore.messages[1].parts[0] as any).state.output).toBe(
      VERIFICATION_PROTOCOL_BLOCK,
    )

    for (let i = 0; i < 5; i++) await registerOneError(`ses_push_${i}`)

    const victimOutputAfter = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"]({ sessionID: victimSid }, victimOutputAfter)
    expect((victimOutputAfter.messages[0].parts[0] as any).state.output).toBe(
      VERIFICATION_PROTOCOL_BLOCK,
    )
    expect((victimOutputAfter.messages[1].parts[0] as any).state.output).not.toBe(
      VERIFICATION_PROTOCOL_BLOCK,
    )
  })

  test("default-cap no-leak: 1200 distinct erroring sessions never grow Map beyond 1000", async () => {
    const hooks = await getHooks()
    const throwingMsg = () => {
      const m: any = {}
      Object.defineProperty(m, "parts", {
        get() {
          throw new Error("boom")
        },
        configurable: true,
      })
      return m
    }
    for (let i = 0; i < 1200; i++) {
      await hooks["experimental.chat.messages.transform"](
        { sessionID: `ses_leak_${i}` },
        { messages: [throwingMsg()] },
      )
    }
    const evictedFirstSession = {
      messages: makeMessagesWithReminders([
        VERIFICATION_PROTOCOL_BLOCK,
        VERIFICATION_PROTOCOL_BLOCK,
      ]),
    }
    await hooks["experimental.chat.messages.transform"](
      { sessionID: "ses_leak_0" },
      evictedFirstSession,
    )
    expect((evictedFirstSession.messages[1].parts[0] as any).state.output).not.toBe(
      VERIFICATION_PROTOCOL_BLOCK,
    )
  })

  test("performance: 5000 messages process in well under 1s", async () => {
    const hooks = await getHooks()
    const big: any[] = []
    for (let i = 0; i < 5000; i++) {
      big.push(makeMessage([makeToolPart({ state: { status: "completed", output: VERIFICATION_PROTOCOL_BLOCK } })]))
    }
    const output = { messages: big }
    const start = performance.now()
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_perf" }, output)
    const elapsed = performance.now() - start
    // first occurrence kept, all 4999 others replaced
    let kept = 0
    let replaced = 0
    for (const m of output.messages) {
      const o = (m.parts[0] as any).state.output
      if (o === VERIFICATION_PROTOCOL_BLOCK) kept++
      else replaced++
    }
    expect(kept).toBe(1)
    expect(replaced).toBe(4999)
    expect(elapsed).toBeLessThan(1000)
  })

  test("performance: tool.definition compression across all 8 built-ins is sub-ms aggregate", async () => {
    const hooks = await getHooks()
    const start = performance.now()
    for (const id of ["read", "edit", "bash", "grep", "glob", "write", "list", "fetch"]) {
      const o: any = { description: LONG_READ_DESC }
      await hooks["tool.definition"]({ toolID: id }, o)
    }
    expect(performance.now() - start).toBeLessThan(100)
  })

  test("resultCompression perf: 500 messages × 2 task tool parts each < 100ms", async () => {
    const hooks = await getHooks()
    const messages = Array.from({ length: 500 }, (_, index) => makeMessage([
      makeToolPart({ state: {
        status: "completed",
        output: TASK_RESULT_FULL,
        metadata: { sessionId: `ses_perf_${index}_a` },
      } }),
      makeToolPart({ state: {
        status: "completed",
        output: TASK_RESULT_FULL,
        metadata: { sessionId: `ses_perf_${index}_b` },
      } }),
    ]))
    const start = performance.now()
    await hooks["experimental.chat.messages.transform"]({ sessionID: "ses_result_perf" }, { messages })
    const elapsed = performance.now() - start
    expect(messages.every((message) => message.parts.every(
      (part: any) => !part.state.output.includes("<task_metadata>") &&
        part.state.output.includes("[result compressed by token-lean"),
    ))).toBe(true)
    expect(elapsed).toBeLessThan(100)
  })
})

// ===========================================================================
// 8. event path — persisted task/background result optimization
// ===========================================================================
describe("event result optimization", () => {
  const assistantOne = "First assistant finding with exact evidence."
  const reasoning = "private reasoning trace that should not be copied to the parent context"
  const toolOutput = "very large nested tool output that stays in the child session"
  const assistantTwo = "Final assistant report with paths, tests, and residual risk."
  const taskBody = [assistantOne, reasoning, toolOutput, assistantTwo].join("\n\n")
  const backgroundOutput = `<system-reminder>outer prefix</system-reminder>\n\nTask Result\n\nTask ID: bg_test\nDescription: probe\nDuration: 1s\nSession ID: ses_child\n\n---\n\n${taskBody}\n\n<system-reminder>outer suffix</system-reminder>`
  const childMessages = { data: [
    { info: { role: "assistant" }, parts: [
      { type: "text", text: assistantOne },
      { type: "reasoning", text: reasoning },
    ] },
    { info: { role: "tool" }, parts: [
      { type: "tool_result", content: toolOutput },
    ] },
    { info: { role: "assistant" }, parts: [
      { type: "text", text: assistantTwo },
    ] },
  ] }

  test("distills exact flattened child content to all assistant text", () => {
    const result = distillBackgroundResult(backgroundOutput, childMessages, 0, 0)
    expect(result.changed).toBe(true)
    expect(result.assistantTextParts).toBe(2)
    expect(result.output).toContain(assistantOne)
    expect(result.output).toContain(assistantTwo)
    expect(result.output).not.toContain(reasoning)
    expect(result.output).not.toContain(toolOutput)
    expect(result.output).toContain("outer prefix")
    expect(result.output).toContain("outer suffix")
  })

  test("fails open when the flattened body cannot be reconstructed exactly", () => {
    const changedBody = backgroundOutput.replace(toolOutput, toolOutput + " altered")
    const result = distillBackgroundResult(changedBody, childMessages, 0, 0)
    expect(result.changed).toBe(false)
    expect(result.reason).toBe("body-reconstruction-mismatch")
    expect(result.output).toBe(changedBody)
  })

  test("minimum size and savings gates keep small results byte-identical", () => {
    const sizeGate = distillBackgroundResult(backgroundOutput, childMessages, 100_000, 0)
    const savingsGate = distillBackgroundResult(backgroundOutput, childMessages, 0, 100_000)
    expect(sizeGate.reason).toBe("below-min-chars")
    expect(savingsGate.reason).toBe("below-min-savings")
    expect(sizeGate.output).toBe(backgroundOutput)
    expect(savingsGate.output).toBe(backgroundOutput)
  })

  test("known task envelope removes only wrappers tied to the child session", () => {
    const original = `Report\n---\nkeep separator\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n\nto continue: task(task_id="ses_child", load_skills=[], run_in_background=false, prompt="...")`
    const output = compressKnownTaskEnvelope(original, "ses_child")
    expect(output).toContain("Report\n---\nkeep separator")
    expect(output).not.toContain("<task_metadata>")
    expect(output).not.toContain("to continue:")
    expect(output).toContain("full session: ses_child")
  })

  test("known task envelope removes a real OMO multi-field metadata block", () => {
    const original = `Report\n<task_metadata>\nsession_id: ses_child\ntask_id: ses_child\nsubagent: Sisyphus-Junior\ncategory: quick\n</task_metadata>`
    const output = compressKnownTaskEnvelope(original, "ses_child")
    expect(output).not.toContain("<task_metadata>")
    expect(output).not.toContain("subagent: Sisyphus-Junior")
    expect(output).toContain("Report")
    expect(output).toContain("full session: ses_child")
  })

  test("known task envelope cleans marked residual wrappers without duplicating marker", () => {
    const original = `Report\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n[result compressed by token-lean, full session: ses_child]\n\nto continue: task(task_id="ses_child", prompt="...")`
    const output = compressKnownTaskEnvelope(original, "ses_child")
    expect(output).toContain("Report")
    expect(output).not.toContain("<task_metadata>")
    expect(output).not.toContain("to continue:")
    expect(output.match(/\[result compressed by token-lean/g)?.length).toBe(1)
  })

  test("known task envelope fails open on mismatched session metadata", () => {
    const original = `<task_metadata>\nsession_id: ses_other\n</task_metadata>\nReport`
    expect(compressKnownTaskEnvelope(original, "ses_child")).toBe(original)
  })

  test("background event fetches child, PATCHes distilled part, and keeps recovery marker", async () => {
    writeFileSync(CONFIG_PATH, JSON.stringify({
      reminderDedup: true,
      resultCompression: true,
      backgroundResultDistillation: true,
      backgroundDistillMinChars: 0,
      backgroundDistillMinSavings: 0,
      toolDescriptionCompress: true,
    }))
    const updates: any[] = []
    const client = {
      session: { messages: async () => childMessages },
      part: { update: async (request: any) => {
        updates.push(request)
        return { data: request.part }
      } },
    }
    const hooks = await getHooks(client, new URL("http://127.0.0.1:4096"))
    await hooks.event!({ event: {
      type: "message.part.updated",
      properties: { part: {
        id: "prt_1",
        sessionID: "ses_parent",
        messageID: "msg_1",
        type: "tool",
        tool: "background_output",
        state: {
          status: "completed",
          output: backgroundOutput,
          metadata: { sessionId: "ses_child" },
        },
      } },
    } } as any)
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({
      sessionID: "ses_parent",
      messageID: "msg_1",
      partID: "prt_1",
      directory: "/test/project",
    })
    const body = updates[0].part
    expect(body.state.output).toContain(assistantOne)
    expect(body.state.output).toContain(assistantTwo)
    expect(body.state.output).not.toContain(reasoning)
    expect(body.state.output).not.toContain(toolOutput)
    expect(body.state.output).toContain("full session: ses_child")
  })

  test("v2 message.part.updated.1 event with direct part is supported", async () => {
    const updates: any[] = []
    const hooks = await getHooks({ part: { update: async (request: any) => {
      updates.push(request)
      return { data: request.part }
    } } }, new URL("http://127.0.0.1:4096"))
    await hooks.event!({
      event: {
        type: "message.part.updated.1",
        sessionID: "ses_parent",
        part: {
          id: "prt_v2",
          sessionID: "ses_parent",
          messageID: "msg_v2",
          type: "tool",
          tool: "task",
          state: {
            status: "completed",
            output: `Exact report\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n\nto continue: task(task_id="ses_child", prompt="...")`,
            metadata: { sessionId: "ses_child" },
          },
        },
      },
    } as any)
    expect(updates).toHaveLength(1)
    const patchedOutput = updates[0].part.state.output
    expect(patchedOutput).toContain("[result compressed by token-lean, full session: ses_child]")
  })

  test("legacy plugin client uses the injected raw PATCH transport", async () => {
    const requests: any[] = []
    const hooks = await getHooks({ _client: { patch: async (request: any) => {
      requests.push(request)
      return { data: request.body }
    } } })

    await hooks.event!({ event: {
      type: "message.part.updated",
      properties: { part: {
        id: "prt_legacy",
        sessionID: "ses_parent",
        messageID: "msg_legacy",
        type: "tool",
        tool: "task",
        state: {
          status: "completed",
          output: `Legacy report\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n\nto continue: task(task_id="ses_child", prompt="...")`,
          metadata: { sessionId: "ses_child" },
        },
      } },
    } } as any)

    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      url: "/session/{sessionID}/message/{messageID}/part/{partID}",
      path: {
        sessionID: "ses_parent",
        messageID: "msg_legacy",
        partID: "prt_legacy",
      },
      query: { directory: "/test/project" },
      headers: { "Content-Type": "application/json" },
    })
    expect(requests[0].body.state.output).toContain("full session: ses_child")
  })

  test("task event PATCHes exact metadata/resume cleanup without querying child messages", async () => {
    let patchedOutput = ""
    const client = {
      session: { messages: async () => { throw new Error("must not query") } },
      part: { update: async (request: any) => {
        patchedOutput = request.part.state.output
        return { data: request.part }
      } },
    }
    const hooks = await getHooks(client, new URL("http://127.0.0.1:4096"))
    await hooks.event!({ event: {
      type: "message.part.updated",
      properties: { part: {
        id: "prt_2",
        sessionID: "ses_parent",
        messageID: "msg_2",
        type: "tool",
        tool: "task",
        state: {
          status: "completed",
          output: `Exact report\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n\nto continue: task(task_id="ses_child", prompt="...")`,
          metadata: { sessionId: "ses_child" },
        },
      } },
    } } as any)
    expect(patchedOutput).toContain("Exact report")
    expect(patchedOutput).not.toContain("task_metadata")
    expect(patchedOutput).not.toContain("to continue:")
    expect(patchedOutput).toContain("full session: ses_child")
  })

  test("marked event with residual OMO envelope PATCHes once without duplicate marker", async () => {
    let patchedOutput = ""
    const hooks = await getHooks({ part: { update: async (request: any) => {
      patchedOutput = request.part.state.output
      return { data: request.part }
    } } })
    await hooks.event!({ event: {
      type: "message.part.updated",
      properties: { part: {
        id: "prt_dirty_marked",
        sessionID: "ses_parent",
        messageID: "msg_dirty_marked",
        type: "tool",
        tool: "task",
        state: {
          status: "completed",
          output: `Report\n<task_metadata>\nsession_id: ses_child\n</task_metadata>\n[result compressed by token-lean, full session: ses_child]\n\nto continue: task(task_id="ses_child", prompt="...")`,
          metadata: { sessionId: "ses_child" },
        },
      } },
    } } as any)
    expect(patchedOutput).toContain("Report")
    expect(patchedOutput).not.toContain("task_metadata")
    expect(patchedOutput).not.toContain("to continue:")
    expect(patchedOutput.match(/\[result compressed by token-lean/g)?.length).toBe(1)
  })

  test("marker event is idempotent and does not PATCH again", async () => {
    let calls = 0
    const hooks = await getHooks({ part: { update: async () => { calls++ } } })
    await hooks.event!({ event: {
        type: "message.part.updated",
        properties: { part: {
          id: "prt_3",
          sessionID: "ses_parent",
          messageID: "msg_3",
          type: "tool",
          tool: "task",
          state: {
            status: "completed",
            output: "Report\n[result compressed by token-lean, full session: ses_child]",
            metadata: { sessionId: "ses_child" },
          },
        } },
    } } as any)
    expect(calls).toBe(0)
  })

  test("non-target and incomplete parts are untouched", async () => {
    let calls = 0
    const hooks = await getHooks({ part: { update: async () => { calls++ } } })
    for (const part of [
        { type: "tool", tool: "read", state: { status: "completed", output: "x" } },
        { type: "tool", tool: "task", state: { status: "running", output: "x" } },
        { type: "text", text: "x" },
      ]) {
        await hooks.event!({ event: {
          type: "message.part.updated",
          properties: { part: { id: "p", sessionID: "s", messageID: "m", ...part } },
        } } as any)
    }
    expect(calls).toBe(0)
  })
})
