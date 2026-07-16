import { Database } from "bun:sqlite"
import { distillBackgroundResult } from "../src/distillation.ts"

const dbPath = process.env.OPENCODE_DB_PATH
if (!dbPath) throw new Error("OPENCODE_DB_PATH is required")

const db = new Database(dbPath, { readonly: true, strict: true })
const backgrounds = db.query(`
  SELECT data
  FROM part
  WHERE json_extract(data, '$.tool') = 'background_output'
    AND json_extract(data, '$.state.status') = 'completed'
`).all() as Array<{ data: string }>

const messageRows = db.query(`
  SELECT id, data
  FROM message
  WHERE session_id = ?
  ORDER BY time_created, id
`)
const partRows = db.query(`
  SELECT data
  FROM part
  WHERE message_id = ?
  ORDER BY time_created, id
`)

const reasons = new Map<string, number>()
const savings: number[] = []
let eligibleOriginalChars = 0
let changedOriginalChars = 0
let savedChars = 0

for (const row of backgrounds) {
  const part = JSON.parse(row.data)
  const original = part?.state?.output
  const childSessionId = part?.state?.metadata?.sessionId
  if (typeof original !== "string" || typeof childSessionId !== "string") {
    reasons.set("invalid-parent", (reasons.get("invalid-parent") ?? 0) + 1)
    continue
  }

  if (original.length >= 10_000) eligibleOriginalChars += original.length
  const childMessages = (messageRows.all(childSessionId) as Array<{ id: string; data: string }>).map((message) => ({
    info: JSON.parse(message.data),
    parts: (partRows.all(message.id) as Array<{ data: string }>).map((childPart) => JSON.parse(childPart.data)),
  }))
  const result = distillBackgroundResult(original, childMessages, 10_000, 2_000)
  reasons.set(result.reason, (reasons.get(result.reason) ?? 0) + 1)
  if (result.changed) {
    const saved = result.originalChars - result.distilledChars
    changedOriginalChars += result.originalChars
    savedChars += saved
    savings.push(saved)
  }
}

savings.sort((a, b) => a - b)
const percentile = (p: number) => savings.length
  ? savings[Math.min(savings.length - 1, Math.floor((savings.length - 1) * p))]
  : 0
const mean = savings.length ? Math.round(savedChars / savings.length) : 0

console.log(JSON.stringify({
  backgrounds: backgrounds.length,
  reasons: Object.fromEntries([...reasons.entries()].sort()),
  eligibleOriginalChars,
  changedOriginalChars,
  savedChars,
  eligibleSavingsPercent: eligibleOriginalChars
    ? Number((savedChars / eligibleOriginalChars * 100).toFixed(2))
    : 0,
  changedSavingsPercent: changedOriginalChars
    ? Number((savedChars / changedOriginalChars * 100).toFixed(2))
    : 0,
  meanSavedChars: mean,
  medianSavedChars: percentile(0.5),
  p75SavedChars: percentile(0.75),
  p90SavedChars: percentile(0.9),
  p95SavedChars: percentile(0.95),
  maxSavedChars: savings.at(-1) ?? 0,
}, null, 2))

db.close()
