import winston from 'winston'
import makeLoggers from './loggers/index.js'

/**
 * @typedef {import('./models/schemas/logger.js').Logger} LoggerType
 * @typedef {import('./models/enums/level.js').LevelType} LevelType
 */

/** @type {LoggerType[]} */
const defaultLoggers = [
  {
    type: 'console'
  }
]

const levels = {
  fatal: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  trace: 5
}

/**
 * Get the message of an error, also if it isn't a string
 * @param {Error} error
 * @returns {string}
 */
const getErrorMessage = (error) => {
  if (typeof error.message === 'string') {
    return error.message
  }
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * Read a value of an error, reading it can fail if it's a getter
 * @param {() => string} read
 * @returns {string}
 */
const readSafe = (read) => {
  try {
    return String(read())
  } catch {
    return 'Unable to read this value of the error'
  }
}

/**
 * Log an error, a problem while logging never throws.
 * If it fails, try it again with less data, and use the console as last resort.
 * @param {object} params
 * @param {LoggerType} params.logger
 * @param {string} params.level
 * @param {Error} params.error
 * @param {any[]} params.rest
 * @returns {LoggerType}
 */
const logError = ({ logger, level, error, rest }) => {
  try {
    return logger.log({
      ...Object.assign({}, ...rest.filter((x) => x && typeof x === 'object')),
      level,
      message: getErrorMessage(error),
      error,
      stack: error.stack
    })
  } catch (loggingError) {
    const safeInfo = {
      level,
      message: readSafe(() => error.message),
      stack: readSafe(() => error.stack),
      loggingError: readSafe(() => loggingError.message)
    }
    try {
      return logger.log(safeInfo)
    } catch {
      // eslint-disable-next-line no-console
      console.error('LOGGER_FAILED', safeInfo)
      return logger
    }
  }
}

/**
 * Creates a Winston logger instance with custom log levels and transports.
 * Also attaches global process event handlers for uncaught exceptions, unhandled rejections, and warnings.
 * @param {object} [options={}] - Logger configuration options.
 * @param {Array<{[key: string]: string}>} [options.loggers=defaultLoggers] - Array of logger transport configurations.
 * @param {string} [options.level='info'] - Minimum log level for the logger.
 * @param {object} [options.meta={}] - Default metadata to include in all log messages.
 * @param {boolean} [options.exitOnError=false] - Whether the logger should exit on error.
 * @returns {LoggerType} Winston logger instance with custom level wrappers.
 * These handlers will log errors and warnings using the logger, and are only attached once per process.
 * @example
 * import createLogger from './logger.js';
 * const logger = createLogger({ level: 'debug', meta: { service: 'api' } });
 * logger.info('Service started');
 */
export default ({ loggers = defaultLoggers, level = 'info', meta = {}, exitOnError = false } = {}) => {
  const winstonLoggers = makeLoggers({ winston, loggers })

  const logger = winston.createLogger({
    level,
    levels,
    defaultMeta: meta,
    transports: winstonLoggers,
    exitOnError
  })

  const wrapLevel = (lvl) => {
    const orig = logger[lvl].bind(logger)
    const wrapped = (first, ...rest) => (
      first instanceof Error
        ? logError({ logger, level: lvl, error: first, rest })
        : orig(first, ...rest)
    )
    Object.assign(logger, { [lvl]: wrapped })
  }

  ;['fatal', 'error', 'warn', 'info', 'debug', 'trace'].forEach((lvl) => {
    if (typeof logger[lvl] === 'function') wrapLevel(lvl)
  })

  // Winston handles uncaughtException and unhandledRejection via transport
  // handleExceptions and handleRejections options.
  // exitOnError controls whether the process exits after logging.

  // Only attach warning handler (not handled by Winston transports)
  if (!process.__trojsLoggerHandlersAttached) {
    process.__trojsLoggerHandlersAttached = true

    process.on('warning', (warning) => {
      try {
        logger.warn(
          warning instanceof Error
            ? warning
            : (
                new Error(
                  `${warning.name}: ${warning.message}\n${warning.stack || ''}`
                )
              )
        )
      } catch {
        // eslint-disable-next-line no-console
        console.warn('PROCESS_WARNING', warning)
      }
    })
  }

  return logger
}
