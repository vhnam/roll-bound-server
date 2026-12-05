import { HttpException } from "@nestjs/common";
import { AUTH_ERROR_STATUS, type AuthErrorCode } from "./auth.constants.js";

export class AuthError extends HttpException {
	constructor(code: AuthErrorCode) {
		super({ code }, AUTH_ERROR_STATUS[code]);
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
