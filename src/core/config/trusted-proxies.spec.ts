import { envSchema } from "./env.js";

const validEnv = {
	DATABASE_URL: "postgres://placeholder@localhost/auth_test",
	BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters",
	BETTER_AUTH_URL: "http://localhost:3000",
	BETTER_AUTH_TRUSTED_ORIGINS: "http://localhost:3000",
};

describe("TRUSTED_PROXIES validation", () => {
	it.each([undefined, "", "   "])("trusts no proxies for %s", (value) => {
		expect(
			envSchema.parse({ ...validEnv, TRUSTED_PROXIES: value }).TRUSTED_PROXIES,
		).toEqual([]);
	});

	it("accepts and trims a list of IPv4 and IPv6 addresses and subnets", () => {
		expect(
			envSchema.parse({
				...validEnv,
				TRUSTED_PROXIES: " 127.0.0.1 , 10.0.0.0/24 , ::1 , 2001:db8:5::/48 ",
			}).TRUSTED_PROXIES,
		).toEqual(["127.0.0.1", "10.0.0.0/24", "::1", "2001:db8:5::/48"]);
	});

	it("accepts the IPv6 loopback host written as a single-address subnet", () => {
		const result = envSchema.safeParse({
			...validEnv,
			TRUSTED_PROXIES: "::1/128",
		});
		expect(result.success).toBe(true);
	});

	it.each([
		"true",
		"*",
		"1",
		"loopback",
		"proxy.example.test",
		"127.0.0.1,",
		"192.0.2.1/33",
		"2001:db8::/129",
		"10.0.0.1/-1",
		"fe80::1%en0",
		"0.0.0.0/0",
		"::/0",
		"::ffff:0.0.0.0/96",
	])("rejects unsafe or invalid entry %s", (value) => {
		const result = envSchema.safeParse({ ...validEnv, TRUSTED_PROXIES: value });
		expect(result.error?.issues).toEqual([
			expect.objectContaining({ path: ["TRUSTED_PROXIES"] }),
		]);
	});
});
