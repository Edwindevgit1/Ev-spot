// Google sign-in and sign-up requests, kept apart from auth.dto.ts so the Google flow can change on its own.

export interface IGoogleLoginRequestDTO {
  /** The access token the Google sign-in button returns. */
  accessToken: string;
}

export interface IGoogleSignUpRequestDTO {
  accessToken: string;
  /** Owners must use email sign-up (they give a mobile number). */
  role: "user" | "owner";
}
