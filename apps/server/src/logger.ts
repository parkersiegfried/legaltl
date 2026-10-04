import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

export interface LoggerSettings {
  /** pino level; defaults to "info". Query text is only ever logged at "debug". */
  level?: string;
  /** Pretty-print for local development; JSON otherwise. */
  pretty?: boolean;
  /** Explicit destination (used by tests to capture output). Disables pretty-printing. */
  destination?: DestinationStream;
}

/**
 * Create the app logger. Never pass document text or excerpts to it (CLAUDE.md §11).
 * Per-request child loggers carry `requestId` (see app.ts).
 */
export function createLogger(settings: LoggerSettings = {}): Logger {
  const level = settings.level ?? 'info';
  if (settings.destination) {
    return pino({ level }, settings.destination);
  }
  if (settings.pretty) {
    return pino({
      level,
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' },
      },
    });
  }
  return pino({ level });
}
