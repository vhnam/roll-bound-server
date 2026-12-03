import { Inject, Injectable, Logger } from "@nestjs/common";
import { isAPIError } from "better-auth/api";
import { AUTH, type Auth } from "./auth.config.js";
import { AuthErrorCode } from "./auth.constants.js";
import { AuthError, describeError } from "./auth.error.js";
import { type PublicSession, toPublicSession } from "./dto/public-session.js";

export type Credentials = {
	/** Raw `Cookie` header value. */
	cookie?: string;
	/** Raw `Authorization` header value. */
	authorization?: string;
};

export type IssuedSession = {
	session: PublicSession;
	setCookies: string[];
	/** Signed credential for native clients. */
	sessionToken: string;
};

export type SessionRead = {
	session: PublicSession | null;
	setCookies: string[];
};

const INPUT_CODES: ReadonlySet<string> = new Set([
	"INVALID_EMAIL",
	"INVALID_PASSWORD",
	"PASSWORD_TOO_SHORT",
	"PASSWORD_TOO_LONG",
	"VALIDATION_ERROR",
]);

@Injectable()
export class AuthService {
	private readonly logger = new Logger(AuthService.name);

	constructor(@Inject(AUTH) private readonly auth: Auth) {}

	async signUp(input: {
		name: string;
		email: string;
		password: string;
	}): Promise<IssuedSession> {
		try {
			const { headers } = await this.auth.api.signUpEmail({
				body: input,
				returnHeaders: true,
			});
			return await this.issued(headers);
		} catch (error) {
			throw await this.toAuthError(error, input.email);
		}
	}

	async signIn(input: {
		email: string;
		password: string;
	}): Promise<IssuedSession> {
		try {
			const { headers } = await this.auth.api.signInEmail({
				body: input,
				returnHeaders: true,
			});
			return await this.issued(headers);
		} catch (error) {
			throw await this.toAuthError(error);
		}
	}

	async getSession(credentials: Credentials): Promise<SessionRead> {
		const headers = await this.credentialHeaders(credentials);
		if (!headers) return { session: null, setCookies: [] };
		return this.read(headers);
	}

	async signOut(credentials: Credentials): Promise<{ setCookies: string[] }> {
		const headers = await this.credentialHeaders(credentials);
		if (!headers) return { setCookies: [] };
		try {
			const { headers: result } = await this.auth.api.signOut({
				headers,
				returnHeaders: true,
			});
			// Better Auth reports success when the session delete fails.
			const { session } = await this.read(headers);
			if (session) throw new AuthError(AuthErrorCode.AUTH_UNAVAILABLE);
			return { setCookies: result.getSetCookie() };
		} catch (error) {
			throw await this.toAuthError(error);
		}
	}

	private async issued(headers: Headers): Promise<IssuedSession> {
		const sessionToken = headers.get("set-auth-token");
		if (!sessionToken) throw new Error("Sign-in returned no credential");
		// The stored expiry, not the local clock.
		const { session } = await this.read(
			new Headers({ authorization: `Bearer ${sessionToken}` }),
		);
		if (!session) throw new Error("New session not readable");
		return { session, setCookies: headers.getSetCookie(), sessionToken };
	}

	private async read(headers: Headers): Promise<SessionRead> {
		try {
			const { headers: result, response } = await this.auth.api.getSession({
				headers,
				returnHeaders: true,
			});
			return {
				session: response
					? toPublicSession(response.user, response.session.expiresAt)
					: null,
				setCookies: result.getSetCookie(),
			};
		} catch (error) {
			throw await this.toAuthError(error);
		}
	}

	async hasSessionCookie(cookie?: string): Promise<boolean> {
		return (await this.findSessionCookie(cookie)) !== undefined;
	}

	private async findSessionCookie(cookie?: string) {
		const { authCookies } = await this.auth.$context;
		const name = authCookies.sessionToken.name;
		return cookie
			?.split(";")
			.map((part) => part.trim())
			.find((part) => part.startsWith(`${name}=`));
	}

	/** Headers that hold only the selected credential, or null if there is none. */
	private async credentialHeaders({
		cookie,
		authorization,
	}: Credentials): Promise<Headers | null> {
		const sessionCookie = await this.findSessionCookie(cookie);
		const selectedAuthorization = authorization?.trim() ? authorization : null;
		if (sessionCookie && selectedAuthorization) {
			throw new AuthError(AuthErrorCode.INVALID_INPUT);
		}
		if (sessionCookie) return new Headers({ cookie: sessionCookie });
		if (selectedAuthorization) {
			return new Headers({ authorization: selectedAuthorization });
		}
		return null;
	}

	private async toAuthError(
		error: unknown,
		email?: string,
	): Promise<AuthError> {
		if (error instanceof AuthError) return error;
		const code = isAPIError(error) ? error.body?.code : undefined;
		if (code === "INVALID_EMAIL_OR_PASSWORD") {
			return new AuthError(AuthErrorCode.INVALID_CREDENTIALS);
		}
		if (code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
			return new AuthError(AuthErrorCode.EMAIL_TAKEN);
		}
		if (code && INPUT_CODES.has(code)) {
			return new AuthError(AuthErrorCode.INVALID_INPUT);
		}
		if (code === "FAILED_TO_CREATE_USER" && email) {
			// The same code covers a lost race on the email and a storage failure.
			try {
				const { internalAdapter } = await this.auth.$context;
				if (await internalAdapter.findUserByEmail(email.toLowerCase())) {
					return new AuthError(AuthErrorCode.EMAIL_TAKEN);
				}
			} catch (lookupError) {
				error = lookupError;
			}
		}
		this.logger.error(
			`Auth failed: ${code ?? ""} ${describeError(error)}`.trim(),
		);
		return new AuthError(AuthErrorCode.AUTH_UNAVAILABLE);
	}
}
