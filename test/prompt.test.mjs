// The prompter: ask, confirm and acknowledge over in-memory streams, and no answer without a terminal.
// Spec: guided-setup "A prompt without an answer".

import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, test } from 'node:test'

import { createPrompter } from '../lib/prompt.mjs'

/** A prompter over a terminal-like input that holds `text`, and the text written to the output. */
function session(text, { tty = true } = {}) {
  const input = new PassThrough()
  input.isTTY = tty
  const output = new PassThrough()
  const written = []
  output.on('data', chunk => written.push(chunk.toString()))
  if (text !== null) input.end(text)
  const prompter = createPrompter({ input, output })
  return { prompter, input, written: () => written.join('') }
}

describe('ask', () => {
  test('writes the question and returns the line, then the next line, then the empty answer at the end', async () => {
    const { prompter, written } = session('one\ntwo\n')
    assert.equal(await prompter.ask('First?'), 'one')
    assert.equal(await prompter.ask('Second?'), 'two')
    assert.equal(await prompter.ask('Third?'), '')
    assert.ok(written().includes('First?') && written().includes('Third?'))
    prompter.close()
  })

  test('an empty line is the empty answer', async () => {
    const { prompter } = session('\n')
    assert.equal(await prompter.ask('Q?'), '')
    prompter.close()
  })

  test('waits for a line that comes later', async () => {
    const { prompter, input } = session(null)
    const pending = prompter.ask('Q?')
    input.write('late\n')
    assert.equal(await pending, 'late')
    prompter.close()
    input.end()
  })
})

describe('confirm', () => {
  const answer = async text => {
    const { prompter } = session(text)
    const result = await prompter.confirm('Go?')
    prompter.close()
    return result
  }

  test('y and yes in any case are a yes', async () => {
    for (const text of ['y\n', 'yes\n', 'Y\n', 'YES\n', 'Yes\n', ' y \n']) assert.equal(await answer(text), true, text)
  })

  test('n, an empty line and anything else are a no', async () => {
    for (const text of ['n\n', 'no\n', '\n', 'yep\n', 'yess\n', 'sure\n']) assert.equal(await answer(text), false, text)
  })

  test('end of input is a no', async () => {
    assert.equal(await answer(''), false)
  })
})

describe('acknowledge', () => {
  const answer = async text => {
    const { prompter } = session(text)
    const result = await prompter.acknowledge('Type disposable:', 'disposable')
    prompter.close()
    return result
  }

  test('the exact word is accepted, and so is the word with surrounding white space', async () => {
    assert.equal(await answer('disposable\n'), true)
    assert.equal(await answer('disposable \n'), true)
    assert.equal(await answer('  disposable\t\n'), true)
  })

  test('another case, another word and an empty line are refused', async () => {
    assert.equal(await answer('Disposable\n'), false)
    assert.equal(await answer('DISPOSABLE\n'), false)
    assert.equal(await answer('yes\n'), false)
    assert.equal(await answer('dispos able\n'), false)
    assert.equal(await answer('\n'), false)
  })

  test('end of input is a no', async () => {
    assert.equal(await answer(''), false)
  })
})

describe('without a terminal', () => {
  test('each of the three throws an error that carries the question, and writes nothing', async () => {
    for (const [name, call] of [
      ['ask', p => p.ask('Which?')],
      ['confirm', p => p.confirm('Which?')],
      ['acknowledge', p => p.acknowledge('Which?', 'word')]
    ]) {
      const { prompter, written } = session('y\n', { tty: false })
      await assert.rejects(call(prompter), error => error.question === 'Which?' && error.message.includes('Which?'), name)
      assert.equal(written(), '', name)
      prompter.close()
    }
  })

  test('an input that does not say it is a terminal counts as none', async () => {
    const { prompter, input } = session('y\n')
    delete input.isTTY
    await assert.rejects(prompter.confirm('Go?'), /Go\?/)
  })
})
