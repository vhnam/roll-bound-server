import { isIP } from "node:net";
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

// Returns why an entry is not a safe proxy address or subnet, or undefined.
function trustedProxyProblem(entry: string): string | undefined {
	const [address, prefix, ...rest] = entry.split("/");
	const version = address && !address.includes("%") ? isIP(address) : 0;
	if (version === 0 || rest.length > 0) {
		return `"${entry}" is not an IP address or CIDR subnet`;
	}
	if (prefix === undefined) return undefined;
	const max = version === 4 ? 32 : 128;
	if (!/^(0|[1-9]\d{0,2})$/.test(prefix) || Number(prefix) > max) {
		return `"${entry}" has a malformed prefix`;
	}
	// A full-length prefix holds one address, the same as an entry with no prefix.
	if (Number(prefix) === max) return undefined;
	// Express compares IPv4 clients with IPv4-mapped IPv6 subnets, so a
	// subnet that starts at ::/16 can trust every IPv4 address.
	if (version === 4 && Number(prefix) < 8) {
		return `"${entry}" trusts too many addresses`;
	}
	const firstGroup = address.split(":")[0];
	if (
		version === 6 &&
		(Number(prefix) < 16 ||
			!firstGroup ||
			Number.parseInt(firstGroup, 16) === 0)
	) {
		return `"${entry}" trusts too many addresses`;
	}
	return undefined;
}

const trustedProxies = z
	.string()
	.optional()
	.transform((value, context) => {
		if (!value?.trim()) return [];
		const entries = value.split(",").map((item) => item.trim());
		for (const entry of entries) {
			const problem = trustedProxyProblem(entry);
			if (problem) context.addIssue({ code: "custom", message: problem });
		}
		return entries;
	});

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
		TRUSTED_PROXIES: trustedProxies,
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
