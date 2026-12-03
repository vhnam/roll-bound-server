export const AuthErrorCode = {
	INVALID_INPUT: "INVALID_INPUT",
	INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
	UNAUTHENTICATED: "UNAUTHENTICATED",
	EMAIL_TAKEN: "EMAIL_TAKEN",
	ORIGIN_DENIED: "ORIGIN_DENIED",
	RATE_LIMITED: "RATE_LIMITED",
	AUTH_UNAVAILABLE: "AUTH_UNAVAILABLE",
} as const;
export type AuthErrorCode = (typeof AuthErrorCode)[keyof typeof AuthErrorCode];

export const AUTH_ERROR_STATUS: Record<AuthErrorCode, number> = {
	INVALID_INPUT: 400,
	INVALID_CREDENTIALS: 401,
	UNAUTHENTICATED: 401,
	EMAIL_TAKEN: 409,
	ORIGIN_DENIED: 403,
	RATE_LIMITED: 429,
	AUTH_UNAVAILABLE: 503,
};

export const PasswordLength = { MIN: 8, MAX: 128 } as const;

export const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 30;

export const EMAIL_MAX_LENGTH = 254;

/** How a route treats the `Origin` header. */
export const OriginRule = {
	/** Browser credential route: a trusted origin is required. */
	TRUSTED: "trusted",
	/** Native credential route: no `Origin` header is allowed. */
	ABSENT: "absent",
	/** Sign-out: a trusted origin is required with a session cookie or an `Origin` header. */
	COOKIE_OR_ORIGIN: "cookie-or-origin",
} as const;
export type OriginRule = (typeof OriginRule)[keyof typeof OriginRule];

/** URL paths that hold auth and identity responses. */
export const NO_STORE_PATHS = ["/api/auth", "/api/me"];

/** Credential routes: 10 requests for each tracker in each 60 seconds. */
export const RATE_LIMIT = { LIMIT: 10, WINDOW_MS: 60_000 } as const;
