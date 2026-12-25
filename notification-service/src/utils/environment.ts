/** Not NODE_ENV alone: a built service is started with NODE_ENV=production in the end-to-end tests too. APP_ENV wins. */
export const currentEnvironment = (): string => process.env.APP_ENV || process.env.NODE_ENV || "development";

export const isProduction = (): boolean => currentEnvironment() === "production";
