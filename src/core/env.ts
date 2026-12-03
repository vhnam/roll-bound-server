import { z } from "zod";

const origin = z.string().refine(
	(value) => {
		try {
			const url = new URL(value);
			return (
				!/[*?]/.test(value) &&
				["http:", "https:"].includes(url.protocol) &&
				url.origin === value
			);
		} catch {
			return false;
		}
	},
	{
		message:
			"must be an exact http or https origin: scheme, host and optional port, no wildcard",
	},
);

export const databaseUrl = z.string().refine(
	(value) => {
		try {
			// Without "//" the URL is opaque and the driver reads it differently.
			if (!/^postgres(ql)?:\/\//.test(value)) return false;
			const url = new URL(value);
			const hosts = url.searchParams.getAll("host");
			// The driver keeps the last duplicate; refuse the ambiguity.
			if (hosts.length > 1) return false;
			// The host may sit in the authority or in ?host= (a Unix socket form).
			const hasHost = url.hostname !== "" || !!hosts[0];
			return hasHost && decodeURIComponent(url.pathname.slice(1)) !== "";
		} catch {
			return false;
		}
	},
	{
		message:
			"must be a postgres:// or postgresql:// URL with a host and a database name",
	},
);

export const envSchema = z
	.object({
		NODE_ENV: z.string().optional(),
		DATABASE_URL: databaseUrl,
		BETTER_AUTH_SECRET: z.string().min(32),
		BETTER_AUTH_URL: origin,
		BETTER_AUTH_TRUSTED_ORIGINS: z
			.string()
			.transform((value) => value.split(",").map((item) => item.trim()))
			.pipe(z.array(origin).min(1)),
	})
	.superRefine((env, context) => {
		if (env.NODE_ENV !== "production") return;
		const insecure: Array<[string, string]> = [
			["BETTER_AUTH_URL", env.BETTER_AUTH_URL],
			...env.BETTER_AUTH_TRUSTED_ORIGINS.map((value): [string, string] => [
				"BETTER_AUTH_TRUSTED_ORIGINS",
				value,
			]),
		];
		for (const [name, value] of insecure) {
			if (!value.startsWith("https://")) {
				context.addIssue({
					code: "custom",
					path: [name],
					message: "must use https when NODE_ENV is production",
				});
			}
		}
	});

export type Env = z.infer<typeof envSchema>;
