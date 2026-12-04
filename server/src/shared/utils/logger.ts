export interface ILogger {
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

class ConsoleLogger implements ILogger {
  private write(level: string, message: string, data?: unknown) {
    const line = `${new Date().toISOString()} [server] ${level}: ${message}`;
    // Never pass request bodies, passwords or tokens in `data`.
    if (data === undefined) console.log(line);
    else console.log(line, data instanceof Error ? (data.stack ?? data.message) : data);
  }
  info(message: string, data?: unknown) {
    this.write("info", message, data);
  }
  warn(message: string, data?: unknown) {
    this.write("warn", message, data);
  }
  error(message: string, data?: unknown) {
    this.write("error", message, data);
  }
}

export const Logger: ILogger = new ConsoleLogger();
