import test from 'node:test'
import assert from 'node:assert'
import { Writable } from 'node:stream'
import winston from 'winston'
import makeLogger from '../logger.js'

const exampleMessage = 'Example'
const getterMessage = 'getter failed'
const unreadable = 'Unable to read this value of the error'
const throwingGetter = {
  enumerable: true,
  get () {
    throw new Error(getterMessage)
  }
}

const makeTestLogger = () => {
  const lines = []
  const stream = new Writable({
    write (chunk, _encoding, callback) {
      lines.push(JSON.parse(chunk.toString()))
      callback()
    }
  })
  const logger = makeLogger({ loggers: [{ type: 'console' }] })
  logger.clear()
  logger.add(new winston.transports.Stream({ stream, format: winston.format.json() }))
  return { logger, lines }
}

test('Test logging errors that are hard to log', async (t) => {
  await t.test('It should log the error with the metadata', () => {
    const { logger, lines } = makeTestLogger()

    logger.error(new Error(exampleMessage), { requestId: 42 })

    assert.strictEqual(lines.length, 1)
    assert.strictEqual(lines[0].level, 'error')
    assert.strictEqual(lines[0].message, exampleMessage)
    assert.strictEqual(lines[0].requestId, 42)
    assert.match(lines[0].stack, /Error: Example/)
    assert.strictEqual(lines[0].loggingError, undefined)
  })

  await t.test('It should log the error if the metadata can not be read', () => {
    const { logger, lines } = makeTestLogger()

    logger.error(new Error(exampleMessage), Object.defineProperty({}, 'broken', throwingGetter))

    assert.strictEqual(lines.length, 1)
    assert.strictEqual(lines[0].message, exampleMessage)
    assert.match(lines[0].stack, /Error: Example/)
    assert.strictEqual(lines[0].loggingError, getterMessage)
  })

  await t.test('It should log the error if the message can not be read', () => {
    const { logger, lines } = makeTestLogger()

    logger.warn(Object.defineProperty(new Error(exampleMessage), 'message', throwingGetter))

    assert.strictEqual(lines.length, 1)
    assert.strictEqual(lines[0].level, 'warn')
    assert.strictEqual(lines[0].message, unreadable)
    assert.strictEqual(lines[0].loggingError, getterMessage)
  })

  await t.test('It should log the error if the stack can not be read', () => {
    const { logger, lines } = makeTestLogger()

    logger.warn(Object.defineProperty(new Error(exampleMessage), 'stack', throwingGetter))

    assert.strictEqual(lines.length, 1)
    assert.strictEqual(lines[0].message, exampleMessage)
    assert.strictEqual(lines[0].stack, unreadable)
    assert.strictEqual(lines[0].loggingError, getterMessage)
  })

  await t.test('It should use the console if the logger itself fails', (context) => {
    const { logger } = makeTestLogger()
    const consoleError = context.mock.method(console, 'error', () => undefined)
    context.mock.method(logger, 'log', () => {
      throw new Error('logger failed')
    })

    assert.doesNotThrow(() => logger.error(new Error(exampleMessage)))

    assert.strictEqual(consoleError.mock.callCount(), 1)
    const [label, info] = consoleError.mock.calls[0].arguments
    assert.strictEqual(label, 'LOGGER_FAILED')
    assert.strictEqual(info.message, exampleMessage)
    assert.strictEqual(info.loggingError, 'logger failed')
  })
})
