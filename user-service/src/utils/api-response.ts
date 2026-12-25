/** Every response from every service has this shape. */
export interface ApiResponseBody<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  /** Stable machine-readable error code, errors only. */
  code?: string;
  /** Field name to message, validation errors only. */
  errors?: Record<string, string>;
}

/** What a controller answers with. */
export const success = <T>(message: string, data?: T): ApiResponseBody<T> => ({ success: true, message, ...(data !== undefined ? { data } : {}) });
