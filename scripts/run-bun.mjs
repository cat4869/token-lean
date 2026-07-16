#!/usr/bin/env node
import { spawnSync } from "node:child_process"

const args = process.argv.slice(2)
const pathEntries = (process.env.PATH || "")
  .split(":")
  .filter((entry) => entry && !entry.includes("node_modules/.bin"))

const env = {
  ...process.env,
  PATH: pathEntries.join(":"),
}

const result = spawnSync("bun", args, {
  env,
  stdio: "inherit",
})

if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}

process.exit(result.status ?? 1)
