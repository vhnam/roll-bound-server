import { HttpException } from "@nestjs/common";
import { AuthErrorCode } from "./auth.constants.js";

const STATUS: Record<AuthErrorCode, number> = {
	INVALID_INPUT: 400,
	INVALID_CREDENTIALS: 401,
	UNAUTHENTICATED: 401,
	EMAIL_TAKEN: 409,
	ORIGIN_DENIED: 403,
	RATE_LIMITED: 429,
	AUTH_UNAVAILABLE: 503,
};

export class AuthError extends HttpException {
	constructor(code: AuthErrorCode) {
		super({ code }, STATUS[code]);
	}
}

// Class name and SQL state only: a driver error detail can hold an email.
export function describeError(error: unknown): string {
	const parts: string[] = [];
	let current: unknown = error;
	for (let depth = 0; depth < 3 && current instanceof Error; depth++) {
		const { code } = current as { code?: unknown };
		parts.push(
			typeof code === "string"
				? `${current.constructor.name} ${code}`
				: current.constructor.name,
		);
		current = current.cause;
	}
	return parts.join(" <- ");
}
