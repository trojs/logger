import * as Sentry from '@sentry/node'
import TransportStream from 'winston-transport'
import { LEVEL } from 'triple-beam'
import { ExtendedError } from '../helpers/extended-error.js'

/**
 * @enum {string}
 */
const SentrySeverity = {
  Debug: 'debug',
  Log: 'log',
  Info: 'info',
  Warning: 'warning',
  Error: 'error',
  Fatal: 'fatal'
}

/**
 * @type {{[key: string]: string}}
 */
const DEFAULT_LEVELS_MAP = {
  silly: SentrySeverity.Debug,
  verbose: SentrySeverity.Debug,
  info: SentrySeverity.Info,
  debug: SentrySeverity.Debug,
  warn: SentrySeverity.Warning,
  error: SentrySeverity.Error
}

const PERSONAL_DATA_KEYS = ['forwarded', '-ip', 'remote-', 'via', '-user']

/**
 * Privacy friendly defaults. Without these, Sentry also collects request
 * bodies, user info and database query data.
 * @type {Sentry.NodeOptions['dataCollection']}
 */
const DEFAULT_DATA_COLLECTION = {
  userInfo: false,
  cookies: { deny: PERSONAL_DATA_KEYS },
  httpHeaders: {
    request: { deny: PERSONAL_DATA_KEYS },
    response: { deny: PERSONAL_DATA_KEYS }
  },
  httpBodies: [],
  urlQueryParams: { deny: PERSONAL_DATA_KEYS },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: true, variables: false },
  frameContextLines: 7
}

/**
 * Get the defaults that can be set with environment variables.
 * @returns {{ dsn: string, environment: string, debug: boolean }}
 */
const getEnvironmentDefaults = () => ({
  dsn: process.env.SENTRY_DSN || '',
  environment:
    process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'production',
  debug: !!process.env.SENTRY_DEBUG
})

/**
 * Get the settings for the data that is sent to Sentry.
 * @param {Sentry.NodeOptions} settings
 * @returns {Pick<Sentry.NodeOptions, 'attachStacktrace' | 'dataCollection'>}
 */
const getPrivacySettings = ({ attachStacktrace, dataCollection }) => ({
  attachStacktrace: attachStacktrace ?? false,
  dataCollection: dataCollection ?? DEFAULT_DATA_COLLECTION
})

/**
 * @typedef {object} SentryTransportOptions
 * @property {Sentry.NodeOptions} [sentry] - Sentry configuration options.
 * @property {{[key: string]: string}} [levelsMap] - Custom levels map.
 * @property {boolean} [skipSentryInit] - Whether to skip Sentry initialization.
 * @property {boolean} [silent] - Whether to suppress logging.
 */

/**
 * @typedef {{[key: string]: string}} SeverityOptions
 */

/**
 * Custom Winston transport for Sentry.
 */
export class SentryTransport extends TransportStream {
  /**
   * @type {boolean}
   */
  silent = false

  /**
   * @type {SeverityOptions}
   */
  levelsMap = {}

  /**
   * @param {SentryTransportOptions} [opts] - Transport options.
   */
  constructor (opts) {
    super(opts)

    this.levelsMap = this.setLevelsMap(opts && opts.levelsMap)
    this.silent = (opts && opts.silent) || false

    if (!opts || !opts.skipSentryInit) {
      Sentry.init(SentryTransport.withDefaults((opts && opts.sentry) || {}))
    }
  }

  /**
   * Logs the message to Sentry.
   * @param {object} info - Log information.
   * @param {Function} callback - Callback function.
   * @returns {void}
   */
  log (info, callback) {
    setImmediate(() => {
      this.emit('logged', info)
    })

    if (this.silent) return callback()

    const { message, tags, user, ...meta } = info
    const winstonLevel = info[LEVEL]

    const sentryLevel = this.levelsMap[winstonLevel]

    // Normalize message to string
    let normalizedMessage = message
    if (!normalizedMessage || normalizedMessage === '') {
      // Try to get message from stack or error
      if (meta.stack) {
        normalizedMessage = (meta.stack.split('\n')[0] || '').trim()
      } else if (meta.error instanceof Error) {
        normalizedMessage = meta.error.message || meta.error.toString()
      } else {
        normalizedMessage = 'Empty log message'
      }
    } else if (typeof normalizedMessage !== 'string') {
      // Stringify non-string messages
      try {
        normalizedMessage = JSON.stringify(normalizedMessage)
      } catch {
        normalizedMessage = String(normalizedMessage)
      }
    }

    return Sentry.withScope((scope) => {
      if (tags !== undefined && SentryTransport.isObject(tags)) {
        scope.setTags(tags)
      }

      scope.setExtras(meta)

      if (user !== undefined && SentryTransport.isObject(user)) {
        scope.setUser(user)
      }

      // Capturing Errors / Exceptions
      if (SentryTransport.shouldLogException(sentryLevel)) {
        const error
          = Object.values(info).find((value) => value instanceof Error)
            ?? new ExtendedError({ ...info, message: normalizedMessage })
        Sentry.captureException(error, { tags, level: sentryLevel })
      } else {
        // Capturing Messages
        Sentry.captureMessage(normalizedMessage, sentryLevel)
      }
    })
  }

  /**
   * Ends the transport and flushes Sentry.
   * @param {...any} args - Arguments.
   * @returns {this}
   */
  end (...args) {
    // eslint-disable-next-line promise/catch-or-return
    Sentry.flush().then(() => super.end(...args))
    return this
  }

  /**
   * @returns {typeof Sentry}
   */
  get sentry () {
    return Sentry
  }

  /**
   * Sets the levels map.
   * @param {SeverityOptions} [options] - Custom levels map.
   * @returns {SeverityOptions}
   */
  setLevelsMap (options) {
    if (!options) {
      return DEFAULT_LEVELS_MAP
    }

    const customLevelsMap = Object.keys(options).reduce(
      (acc, winstonSeverity) => {
        acc[winstonSeverity] = options[winstonSeverity]
        return acc
      },
      {}
    )

    return {
      ...DEFAULT_LEVELS_MAP,
      ...customLevelsMap
    }
  }

  /**
   * Merges default Sentry options with user-provided options.
   * @param {Sentry.NodeOptions} options - Sentry options.
   * @returns {Sentry.NodeOptions}
   */
  static withDefaults (options) {
    const settings = { ...options }
    const defaults = getEnvironmentDefaults()

    return {
      ...settings,
      ...getPrivacySettings(settings),
      dsn: settings.dsn || defaults.dsn,
      serverName: settings.serverName || 'winston-transport-sentry-node',
      environment: settings.environment || defaults.environment,
      debug: settings.debug || defaults.debug,
      sampleRate: settings.sampleRate || 1.0,
      maxBreadcrumbs: settings.maxBreadcrumbs || 100
    }
  }

  /**
   * Checks if the given object is an object or function.
   * @param {any} obj - Object to check.
   * @returns {boolean}
   */
  static isObject (obj) {
    const type = typeof obj
    return type === 'function' || (type === 'object' && !!obj)
  }

  /**
   * Determines if the given level should log an exception.
   * @param {string} level - Sentry severity level.
   * @returns {boolean}
   */
  static shouldLogException (level) {
    return level === SentrySeverity.Fatal || level === SentrySeverity.Error
  }
}
