import { Database } from "bun:sqlite"
import { distillBackgroundResult } from "../src/distillation.ts"

const dbPath = process.env.OPENCODE_DB_PATH
const partID = process.env.TARGET_PART_ID
if (!dbPath || !partID) throw new Error("OPENCODE_DB_PATH and TARGET_PART_ID are required")

const db = new Database(dbPath, { readonly: true, strict: true })
const parentRow = db.query("SELECT data FROM part WHERE id = ?").get(partID) as { data: string } | null
if (!parentRow) throw new Error("target part not found")
const parent = JSON.parse(parentRow.data)
const childID = parent?.state?.metadata?.sessionId
const original = parent?.state?.output
if (typeof childID !== "string" || typeof original !== "string") throw new Error("invalid target part")

const messageRows = db.query("SELECT id, data FROM message WHERE session_id = ? ORDER BY time_created, id")
const partRows = db.query("SELECT data FROM part WHERE message_id = ? ORDER BY time_created, id")
const messages = (messageRows.all(childID) as Array<{ id: string; data: string }>).map((message) => ({
  info: JSON.parse(message.data),
  parts: (partRows.all(message.id) as Array<{ data: string }>).map((part) => JSON.parse(part.data)),
}))

const result = distillBackgroundResult(original, messages, 10_000, 2_000)
console.log(JSON.stringify({
  partID,
  childID,
  reason: result.reason,
  changed: result.changed,
  originalChars: result.originalChars,
  distilledChars: result.distilledChars,
  savedChars: result.originalChars - result.distilledChars,
  assistantTextParts: result.assistantTextParts,
}, null, 2))
db.close()
