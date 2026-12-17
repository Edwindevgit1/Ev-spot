/*
 * A tiny mail server for the end-to-end tests: the auth service sends its real emails here over SMTP, and nothing goes any
 * further. It keeps the newest message per address, so a test can read the code that was emailed. Test-only.
 */
import { createServer, type Server } from "node:net";

export class MailSink {
  private readonly _newest = new Map<string, string>();
  private readonly _server: Server;

  constructor() {
    this._server = createServer((socket) => {
      let buffer = "";
      let recipients: string[] = [];
      let message: string[] | null = null;
      const say = (line: string) => socket.write(`${line}\r\n`);
      const take = (line: string) => {
        if (message) {
          if (line !== ".") return void message.push(line);
          for (const to of recipients) this._newest.set(to, message.join("\n"));
          message = null;
          recipients = [];
          return say("250 kept");
        }
        const command = line.slice(0, 4).toUpperCase();
        if (command === "RCPT") recipients.push((/<([^>]*)>/.exec(line)?.[1] ?? "").toLowerCase());
        if (command === "DATA") {
          message = [];
          return say("354 go on");
        }
        if (command === "QUIT") {
          say("221 bye");
          return void socket.end();
        }
        say("250 ok");
      };
      socket.on("error", () => socket.destroy());
      socket.on("data", (d) => {
        buffer += d.toString("utf8");
        for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          take(line);
        }
      });
      say("220 mail sink");
    });
  }

  listen(port: number): Promise<void> {
    return new Promise((resolve) => this._server.listen(port, "127.0.0.1", resolve));
  }

  close(): void {
    this._server.close();
  }

  /** The 6-digit code in the newest email to this address. */
  codeFor(email: string): string | undefined {
    return this._newest.get(email.toLowerCase())?.match(/code is: (\d{6})/)?.[1];
  }
}
