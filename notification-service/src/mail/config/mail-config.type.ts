/** Sends the emails (sign-up and password codes). Without a host, development prints them to the terminal. */
export type MailConfig = {
  host?: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
};
