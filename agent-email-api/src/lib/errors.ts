import { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { ProviderError, TokenExpiredError, InvalidTokenError, RateLimitError, NotFoundError } from "../providers/types.js";

/**
 * API Error response format (agent-optimized)
 */
export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    action_required?: string;
    auth_url?: string;
    retry_after?: number;
  };
}

/**
 * API Success response format
 */
export interface ApiSuccess<T> {
  success: true;
  data: T;
  pagination?: {
    has_more: boolean;
    next_cursor?: string;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

/**
 * Create a success response
 */
export function success<T>(
  data: T,
  pagination?: { hasMore: boolean; nextCursor?: string }
): ApiSuccess<T> {
  const response: ApiSuccess<T> = { success: true, data };
  if (pagination) {
    response.pagination = {
      has_more: pagination.hasMore,
      next_cursor: pagination.nextCursor,
    };
  }
  return response;
}

/**
 * Create an error response
 */
export function error(
  code: string,
  message: string,
  details?: unknown,
  extra?: { action_required?: string; auth_url?: string; retry_after?: number }
): ApiError {
  return {
    success: false,
    error: {
      code,
      message,
      ...(details && { details }),
      ...extra,
    },
  };
}

/**
 * Global error handler for Hono
 */
export function errorHandler(err: Error, c: Context) {
  console.error("Error:", err);

  // Zod validation errors
  if (err instanceof ZodError) {
    return c.json(
      error(
        "validation_error",
        "Invalid request body",
        err.errors.map((e) => ({
          path: e.path.join("."),
          message: e.message,
        }))
      ),
      400
    );
  }

  // HTTP exceptions (from our middleware)
  if (err instanceof HTTPException) {
    return c.json(error("http_error", err.message), err.status);
  }

  // Provider-specific errors
  if (err instanceof TokenExpiredError) {
    return c.json(
      error("token_expired", err.message, undefined, {
        action_required: "refresh_token_or_reauth",
      }),
      401
    );
  }

  if (err instanceof InvalidTokenError) {
    return c.json(
      error("invalid_token", err.message, undefined, {
        action_required: "redirect_user_to_oauth",
      }),
      401
    );
  }

  if (err instanceof RateLimitError) {
    return c.json(
      error("rate_limit", err.message, undefined, {
        retry_after: err.retryAfter,
      }),
      429
    );
  }

  if (err instanceof NotFoundError) {
    return c.json(error("not_found", err.message), 404);
  }

  if (err instanceof ProviderError) {
    return c.json(error(err.code, err.message), err.statusCode || 500);
  }

  // Unknown errors
  return c.json(error("internal_error", "An unexpected error occurred"), 500);
}

/**
 * Throw a consistent API error
 */
export class ApiException extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 400,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiException";
  }
}
