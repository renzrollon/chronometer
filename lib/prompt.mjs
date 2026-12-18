// A prompter over an input and an output stream that are parameters.
// Spec: guided-setup "A prompt without an answer"; design D6, D26.
//
//   const prompter = createPrompter({ input, output })
//   await prompter.ask(question)               -> the line, or '' at end of input
//   await prompter.confirm(question)           -> true only for y or yes, any case
//   await prompter.acknowledge(question, word) -> true only when the trimmed answer is exactly `word`
//   prompter.close()
//
// Without a terminal (`input.isTTY` is not true) each of them throws an error that carries the
// question (`error.question`, and in its message) and writes nothing. End of input at a prompt is
// the empty answer, which is a no for `confirm` and `acknowledge`.

import { createInterface } from 'node:readline'

/** The error a prompt raises when nobody can answer it. */
export class NoTerminalError extends Error {
  constructor(question) {
    super(`cannot ask without a terminal: ${question}`)
    this.name = 'NoTerminalError'
    this.question = question
  }
}

/**
 * @param {{ input: import('node:stream').Readable, output: import('node:stream').Writable }} o
 */
export function createPrompter({ input, output }) {
  const lines = []
  const waiting = []
  let rl = null
  let ended = false

  function open() {
    if (rl) return
    rl = createInterface({ input, terminal: false, crlfDelay: Infinity })
    rl.on('line', line => {
      const next = waiting.shift()
      if (next) next(line)
      else lines.push(line)
    })
    rl.on('close', () => {
      ended = true
      while (waiting.length > 0) waiting.shift()('')
    })
  }

  function ask(question) {
    if (input?.isTTY !== true) return Promise.reject(new NoTerminalError(question))
    open()
    output.write(`${question} `)
    if (lines.length > 0) return Promise.resolve(lines.shift())
    if (ended) return Promise.resolve('')
    return new Promise(resolve => waiting.push(resolve))
  }

  return {
    ask,
    async confirm(question) {
      return /^(y|yes)$/i.test((await ask(question)).trim())
    },
    async acknowledge(question, word) {
      return (await ask(question)).trim() === word
    },
    close() {
      rl?.close()
    }
  }
}
