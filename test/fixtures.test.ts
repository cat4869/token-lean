import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import {
  compressKnownTaskEnvelope,
  distillBackgroundResult,
} from "../src/distillation.ts"

function fixture<T>(name: string): T {
  const path = fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url))
  return JSON.parse(readFileSync(path, "utf-8")) as T
}

describe("sanitized OMO formatter fixtures", () => {
  test("foreground task envelope is cleaned only for the matching child session", () => {
    const data = fixture<{ sessionId: string; original: string; expected: string }>("foreground-task")
    expect(compressKnownTaskEnvelope(data.original, data.sessionId)).toBe(data.expected)
    expect(compressKnownTaskEnvelope(data.original, "ses_other")).toBe(data.original)
  })

  test("small background result stays byte-identical below the size gate", () => {
    const data = fixture<{
      original: string
      messages: unknown[]
      minChars: number
      minSavings: number
      expectedReason: string
    }>("small-background")
    const result = distillBackgroundResult(data.original, data.messages, data.minChars, data.minSavings)
    expect(result.changed).toBe(false)
    expect(result.reason).toBe(data.expectedReason)
    expect(result.output).toBe(data.original)
  })

  test("large reconstructable background keeps assistant text and removes recoverable internals", () => {
    const data = fixture<{
      original: string
      messages: unknown[]
      minChars: number
      minSavings: number
      expectedReason: string
      expectedOutput: string
    }>("large-reconstructable-background")
    const result = distillBackgroundResult(data.original, data.messages, data.minChars, data.minSavings)
    expect(result.changed).toBe(true)
    expect(result.reason).toBe(data.expectedReason)
    expect(result.output).toBe(data.expectedOutput)
    expect(result.output).not.toContain("Reasoning block")
    expect(result.output).not.toContain("Nested tool output")
  })

  test("mismatch background fails open without changing output", () => {
    const data = fixture<{
      original: string
      messages: unknown[]
      minChars: number
      minSavings: number
      expectedReason: string
    }>("mismatch-background")
    const result = distillBackgroundResult(data.original, data.messages, data.minChars, data.minSavings)
    expect(result.changed).toBe(false)
    expect(result.reason).toBe(data.expectedReason)
    expect(result.output).toBe(data.original)
  })
})
