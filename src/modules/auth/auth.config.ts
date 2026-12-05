import { Logger } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins/bearer";
import type { Pool } from "pg";
import type { Env } from "../../core/config/env.js";
import { PasswordLength, SESSION_LIFETIME_SECONDS } from "./auth.constants.js";
import { describeError } from "./auth.error.js";

export const AUTH = Symbol("AUTH");

export function createAuth(pool: Pool, config: ConfigService<Env, true>) {
	const baseURL = config.get("BETTER_AUTH_URL", { infer: true });
	const logger = new Logger("BetterAuth");
	return betterAuth({
		database: pool,
		secret: config.get("BETTER_AUTH_SECRET", { infer: true }),
		baseURL,
		basePath: "/api/auth",
		trustedOrigins: config.get("BETTER_AUTH_TRUSTED_ORIGINS", { infer: true }),
		emailAndPassword: {
			enabled: true,
			minPasswordLength: PasswordLength.MIN,
			maxPasswordLength: PasswordLength.MAX,
		},
		session: {
			expiresIn: SESSION_LIFETIME_SECONDS,
			disableSessionRefresh: true,
			cookieCache: { enabled: false },
		},
		advanced: {
			useSecureCookies: baseURL.startsWith("https://"),
			ipAddress: { disableIpTracking: true },
		},
		rateLimit: { enabled: false },
		telemetry: { enabled: false },
		plugins: [bearer({ requireSignature: true })],
		logger: {
			level: "error",
			log: (_level, message, ...details) => {
				const causes = details
					.filter((detail) => detail instanceof Error)
					.map(describeError);
				logger.error([message, ...causes].join(" "));
			},
		},
	});
}

export type Auth = ReturnType<typeof createAuth>;
