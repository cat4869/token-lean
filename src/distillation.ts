export const DEFAULT_BACKGROUND_DISTILL_MIN_CHARS = 10_000
export const DEFAULT_BACKGROUND_DISTILL_MIN_SAVINGS = 2_000

export type DistillationResult = {
  output: string
  changed: boolean
  reason: string
  originalChars: number
  distilledChars: number
  assistantTextParts: number
}

function normalizeSdkMessages(value: any): any[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.data)) return value.data
  return []
}

function getMessageRole(message: any): string | undefined {
  return message?.info?.role ?? message?.role
}

function getPartContents(part: any): string[] {
  if ((part?.type === "text" || part?.type === "reasoning") && typeof part.text === "string") {
    return part.text.length > 0 ? [part.text] : []
  }
  if (part?.type === "tool" && typeof part?.state?.output === "string") {
    return part.state.output.length > 0 ? [part.state.output] : []
  }
  if (part?.type !== "tool_result") return []
  if (typeof part.content === "string") return part.content.length > 0 ? [part.content] : []
  if (!Array.isArray(part.content)) return []
  return part.content.flatMap((block: any) =>
    (block?.type === "text" || block?.type === "reasoning") && typeof block.text === "string" && block.text.length > 0
      ? [block.text]
      : [],
  )
}

/**
 * Rebuild an OMO background_output result from the exact assistant text that is
 * already present in the flattened result. Reasoning and nested tool output
 * remain recoverable in the child session referenced by sessionId.
 */
export function distillBackgroundResult(
  original: string,
  messagesValue: any,
  minChars = DEFAULT_BACKGROUND_DISTILL_MIN_CHARS,
  minSavings = DEFAULT_BACKGROUND_DISTILL_MIN_SAVINGS,
): DistillationResult {
  const unchanged = (reason: string): DistillationResult => ({
    output: original,
    changed: false,
    reason,
    originalChars: original.length,
    distilledChars: original.length,
    assistantTextParts: 0,
  })

  if (original.length < minChars) return unchanged("below-min-chars")

  const taskResultStart = original.lastIndexOf("Task Result\n\nTask ID:")
  if (taskResultStart < 0) return unchanged("missing-task-result-header")
  const separatorIndex = original.indexOf("\n\n---\n\n", taskResultStart)
  if (separatorIndex < 0) return unchanged("missing-task-result-separator")
  const contentStart = separatorIndex + "\n\n---\n\n".length

  const messages = normalizeSdkMessages(messagesValue)
  const chunks: Array<{ text: string; assistantText: boolean }> = []
  for (const message of messages) {
    const role = getMessageRole(message)
    if (role !== "assistant" && role !== "tool") continue
    for (const part of Array.isArray(message?.parts) ? message.parts : []) {
      for (const text of getPartContents(part)) {
        chunks.push({
          text,
          assistantText: role === "assistant" && part?.type === "text",
        })
      }
    }
  }

  const matched: Array<{ text: string; assistantText: boolean; start: number; end: number }> = []
  let cursor = contentStart
  for (const chunk of chunks) {
    const start = original.indexOf(chunk.text, cursor)
    if (start < 0) continue
    const end = start + chunk.text.length
    matched.push({ ...chunk, start, end })
    cursor = end
  }
  if (matched.length === 0) return unchanged("no-returned-child-parts")

  const rawEnd = matched[matched.length - 1].end
  const rawBody = original.slice(contentStart, rawEnd).trim()
  const reconstructed = matched.map((chunk) => chunk.text).join("\n\n").trim()
  if (rawBody !== reconstructed) return unchanged("body-reconstruction-mismatch")

  const assistantTexts = matched.filter((chunk) => chunk.assistantText).map((chunk) => chunk.text)
  if (assistantTexts.length === 0) return unchanged("no-returned-assistant-text")

  const distilledBody = assistantTexts.join("\n\n")
  const output = original.slice(0, contentStart) + distilledBody + original.slice(rawEnd)
  if (original.length - output.length < minSavings) return unchanged("below-min-savings")

  return {
    output,
    changed: true,
    reason: "distilled",
    originalChars: original.length,
    distilledChars: output.length,
    assistantTextParts: assistantTexts.length,
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Remove only OMO-owned metadata/resume wrappers tied to the known child ID. */
export function compressKnownTaskEnvelope(output: string, sessionId: string): string {
  if (!sessionId) return output
  const alreadyMarked = output.includes("[result compressed by token-lean")
  const escaped = escapeRegExp(sessionId)
  const metadataBlock = /<task_metadata>[\s\S]*?<\/task_metadata>/g
  const matchingSessionLine = new RegExp(
    `(?:^|\\r?\\n)[ \\t]*(?:session_id[ \\t]*:[ \\t]*${escaped}|<session_id>[ \\t]*${escaped}[ \\t]*<\\/session_id>)[ \\t]*(?=\\r?\\n|$)`,
  )
  const resume = new RegExp(
    `\\n+to continue: task\\(task_id=["']${escaped}["'][^\\n]*\\)\\s*$`,
  )
  const compressed = output
    .replace(metadataBlock, (block) => matchingSessionLine.test(block) ? "" : block)
    .replace(resume, "")
    .trimEnd()
  if (compressed === output.trimEnd()) return output
  if (alreadyMarked) return compressed
  return compressed + `\n[result compressed by token-lean, full session: ${sessionId}]`
}
