/** Every response from every service has this shape. */
export interface IApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  /** Stable machine-readable error code, errors only. */
  code?: string;
  /** Field name to message, validation errors only. */
  errors?: Record<string, string>;
}
