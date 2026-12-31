// A fixture shell step for test/driver-e2e.test.mjs, run through an arm's
// `{kind: "shell"}` step with the run's clean environment and config dir.
//
//   exit2   print a line to stderr and exit 2
//   burn    write a transcript in $CLAUDE_CONFIG_DIR whose usage prices far past
//           any per-step budget (an unpriced model, charged at the price
//           table's highest rates), then sleep so only a watchdog can stop it
//   prose-limit  write a transcript in $CLAUDE_CONFIG_DIR whose session hit a usage
//           limit and then had no connection, went on after both, and whose LAST
//           assistant message is the model's own prose naming a usage limit; then
//           exit 3. The driver must stall the run as "shell: exit 3", not stop the
//           phase as for a usage limit or a missing connection
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const mode = process.argv[2]

if (mode === 'exit2') {
  console.error('fixture shell step failing on purpose')
  process.exit(2)
}

if (mode === 'prose-limit') {
  const cfg = process.env.CLAUDE_CONFIG_DIR
  if (!cfg) {
    console.error('CLAUDE_CONFIG_DIR is unset')
    process.exit(64)
  }
  const dir = join(cfg, 'projects', '-fixture-shell')
  mkdirSync(dir, { recursive: true })
  const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const lines = [
    ...['API Error: Rate limit reached', 'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)'].map((text, i) => ({
      type: 'assistant',
      sessionId: 'shell-prose',
      isApiErrorMessage: true,
      message: { id: `msg_shell_prose_error_${i}`, role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }], usage: zero },
    })),
    {
      type: 'assistant',
      sessionId: 'shell-prose',
      message: {
        id: 'msg_shell_prose_last',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [{ type: 'text', text: 'The retry worked. The docs say the usage limit reached message means waiting; I could not finish.' }],
        usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    },
  ]
  writeFileSync(join(dir, 'shell-prose.jsonl'), lines.map(line => JSON.stringify(line)).join('\n') + '\n')
  console.error('fixture shell step failing after a retried limit')
  process.exit(3)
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
