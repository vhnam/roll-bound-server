import { ConfigModule } from "@nestjs/config";
import { envSchema } from "./env.js";

const validEnv = {
	NODE_ENV: "test",
	DATABASE_URL: "postgresql://user:placeholder@localhost:5432/auth_test",
	BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters",
	BETTER_AUTH_URL: "http://localhost:3000",
	BETTER_AUTH_TRUSTED_ORIGINS:
		"http://localhost:3000, https://web.example.test",
};

afterEach(() => vi.unstubAllEnvs());

describe("environment validation", () => {
	it("accepts exact origins and trims comma-separated entries", () => {
		expect(envSchema.parse(validEnv)).toMatchObject({
			BETTER_AUTH_URL: "http://localhost:3000",
			BETTER_AUTH_TRUSTED_ORIGINS: [
				"http://localhost:3000",
				"https://web.example.test",
			],
		});
	});

	it.each([
		"https://web.example.test/",
		"https://web.example.test/path",
		"https://web.example.test?query=value",
		"https://web.example.test#fragment",
		"https://user@web.example.test",
		"https://*.example.test",
		"https://a?.example.test",
		"*",
		"ftp://web.example.test",
	])("rejects %s in either origin variable", (origin) => {
		expect
			.soft(
				envSchema.safeParse({ ...validEnv, BETTER_AUTH_URL: origin }).success,
			)
			.toBe(false);
		expect(
			envSchema.safeParse({
				...validEnv,
				BETTER_AUTH_TRUSTED_ORIGINS: `https://web.example.test, ${origin}`,
			}).success,
		).toBe(false);
	});

	it("accepts HTTPS for all production origins", () => {
		expect(
			envSchema.safeParse({
				...validEnv,
				NODE_ENV: "production",
				BETTER_AUTH_URL: "https://web.example.test",
				BETTER_AUTH_TRUSTED_ORIGINS:
					"https://web.example.test, https://other.example.test:8443",
			}).success,
		).toBe(true);
	});

	it.each([
		["BETTER_AUTH_URL", "http://web.example.test"],
		[
			"BETTER_AUTH_TRUSTED_ORIGINS",
			"https://web.example.test, http://other.example.test",
		],
	])("requires HTTPS for production %s", (name, value) => {
		const result = envSchema.safeParse({
			...validEnv,
			NODE_ENV: "production",
			BETTER_AUTH_URL: "https://web.example.test",
			BETTER_AUTH_TRUSTED_ORIGINS: "https://web.example.test",
			[name]: value,
		});
		expect(result.error?.issues).toEqual([
			expect.objectContaining({ path: [name] }),
		]);
	});

	it.each(["postgres:", "postgresql:///auth_test?host=/tmp&host="])(
		"rejects DATABASE_URL=%s without an effective connection target",
		(url) => {
			expect(
				envSchema.safeParse({ ...validEnv, DATABASE_URL: url }).success,
			).toBe(false);
		},
	);

	it("names invalid variables without including secret values in the config error", async () => {
		for (const [name, value] of Object.entries(validEnv)) {
			vi.stubEnv(name, value);
		}
		const secret = "short-secret-marker";
		const password = "database-password-marker";
		vi.stubEnv("BETTER_AUTH_URL", undefined);
		vi.stubEnv("BETTER_AUTH_SECRET", secret);
		vi.stubEnv("DATABASE_URL", `mysql://user:${password}@localhost/auth_test`);

		const config = ConfigModule.forRoot({
			ignoreEnvFile: true,
			validationSchema: envSchema,
		});
		await expect(config).rejects.toThrow(/DATABASE_URL/);
		await expect(config).rejects.toThrow(/BETTER_AUTH_SECRET/);
		await expect(config).rejects.toThrow(/BETTER_AUTH_URL/);
		await expect(config).rejects.not.toThrow(secret);
		await expect(config).rejects.not.toThrow(password);
	});
});
