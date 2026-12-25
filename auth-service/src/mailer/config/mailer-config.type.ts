export type MailerConfig = {
  /** "memory" keeps emails in this process instead of sending them: the integration tests only. */
  kind: "service" | "memory";
};
