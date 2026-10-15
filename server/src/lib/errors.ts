export type ErrorCode =
  | "INVALID_CREDENTIALS"
  | "ACCOUNT_DISABLED"
  | "RATE_LIMITED"
  | "SESSION_EXPIRED"
  | "SESSION_REQUIRED"
  | "FORBIDDEN"
  | "MUST_CHANGE_PASSWORD"
  | "VALIDATION_ERROR"
  | "DUPLICATE_ACCOUNT"
  | "INVALID_REDIRECT_URI"
  | "INVALID_CLIENT"
  | "INVALID_GRANT"
  | "PKCE_VERIFICATION_FAILED"
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "INTERNAL_ERROR"
  | "NOT_READY"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "SERVICE_UNAVAILABLE";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fieldErrors?: Record<string, string>;

  constructor(
    code: ErrorCode,
    message: string,
    options?: { status?: number; fieldErrors?: Record<string, string>; cause?: unknown },
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.code = code;
    this.status = options?.status ?? defaultStatusFor(code);
    this.fieldErrors = options?.fieldErrors;
  }
}

function defaultStatusFor(code: ErrorCode): number {
  switch (code) {
    case "INVALID_CREDENTIALS":
    case "INVALID_GRANT":
    case "PKCE_VERIFICATION_FAILED":
    case "SESSION_EXPIRED":
      return 401;
    case "FORBIDDEN":
    case "MUST_CHANGE_PASSWORD":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
    case "DUPLICATE_ACCOUNT":
      return 409;
    case "VALIDATION_ERROR":
    case "INVALID_REQUEST":
    case "INVALID_REDIRECT_URI":
    case "INVALID_CLIENT":
    case "UNSUPPORTED_MEDIA_TYPE":
      return 400;
    case "RATE_LIMITED":
      return 429;
    case "PAYLOAD_TOO_LARGE":
      return 413;
    case "SESSION_REQUIRED":
      return 401;
    case "NOT_READY":
    case "SERVICE_UNAVAILABLE":
      return 503;
    case "INTERNAL_ERROR":
    default:
      return 500;
  }
}

export function toErrorPayload(error: unknown): {
  status: number;
  body: { error: { code: string; message: string; fieldErrors?: Record<string, string> } };
} {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    },
  };
}

export function validationError(fieldErrors: Record<string, string>, message = "Validation failed"): AppError {
  return new AppError("VALIDATION_ERROR", message, { fieldErrors });
}
