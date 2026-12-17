/** What Google confirms about the person who signed in. */
export interface IGoogleProfile {
  /** Google's stable account ID. Never changes, unlike the email. */
  googleId: string;
  /** Lowercase. Only returned when Google has verified it. */
  email: string;
  name: string;
}

export interface IGoogleVerifier {
  /** Checks the access token with Google and returns the account. Throws AppError when it is not valid for this app. */
  verifyAccessToken(accessToken: string): Promise<IGoogleProfile>;
}
