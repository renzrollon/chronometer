// A fixture shell step for test/driver-e2e.test.mjs, run through an arm's
// `{kind: "shell"}` step with the run's clean environment and config dir.
//
//   exit2   print a line to stderr and exit 2
//   burn    write a transcript in $CLAUDE_CONFIG_DIR whose usage prices far past
//           any per-step budget (an unpriced model, charged at the price
//           table's highest rates), then sleep so only a watchdog can stop it
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const mode = process.argv[2]

if (mode === 'exit2') {
  console.error('fixture shell step failing on purpose')
  process.exit(2)
}

if (mode === 'burn') {
  const cfg = process.env.CLAUDE_CONFIG_DIR
  if (!cfg) {
    console.error('CLAUDE_CONFIG_DIR is unset')
    process.exit(64)
  }
  const dir = join(cfg, 'projects', '-fixture-shell')
  mkdirSync(dir, { recursive: true })
  const line = {
    type: 'assistant',
    sessionId: 'shell-burn',
    message: {
      id: 'msg_shell_burn_1',
      role: 'assistant',
      model: 'claude-unpriced-fixture-1',
      content: [{ type: 'text', text: 'burning budget' }],
      usage: { input_tokens: 1_000_000, output_tokens: 5_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }
  writeFileSync(join(dir, 'shell-burn.jsonl'), JSON.stringify(line) + '\n')
  setTimeout(() => process.exit(0), 120_000)
} else {
  console.error(`unknown mode ${mode}`)
  process.exit(64)
}
