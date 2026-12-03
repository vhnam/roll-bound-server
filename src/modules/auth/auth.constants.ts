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

export const PasswordLength = { MIN: 12, MAX: 128 } as const;

export const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 30;
