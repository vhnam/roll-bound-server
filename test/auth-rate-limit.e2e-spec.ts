import { randomBytes } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { Client, type Pool } from "pg";
import request from "supertest";
import { migrate } from "../migrations/migrate.js";
import { appOptions, configureApp } from "../src/core/config/configure-app.js";
import type { Env } from "../src/core/config/env.js";
import { PG_POOL } from "../src/core/database/database.module.js";

const schema = `auth_rate_${randomBytes(8).toString("hex")}`;
const webOrigin = "http://localhost:3000";
const routes = [
	"/api/auth/web/sign-up",
	"/api/auth/web/sign-in",
	"/api/auth/mobile/sign-up",
	"/api/auth/mobile/sign-in",
];
const apps: NestExpressApplication[] = [];
let schemaOwner: Client;
let schemaCreated = false;
let pool: Pool;
let first: ReturnType<typeof request>;
let second: ReturnType<typeof request>;
let trusted: ReturnType<typeof request>;

async function createApp(trustLoopback = false) {
	const { AppModule } = await import("../src/app.module.js");
	const module = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();
	const app = module.createNestApplication<NestExpressApplication>(appOptions);
	apps.push(app);
	if (trustLoopback) {
		app
			.get<ConfigService<Env, true>>(ConfigService)
			.set("TRUSTED_PROXIES", ["::1"]);
	}
	configureApp(app);
	await app.listen(0, "::1");
	return app;
}

beforeAll(async () => {
	// The HTTP auth suite clears public.rate_limit in parallel. Use a separate schema.
	const url = new URL(process.env.DATABASE_URL ?? "");
	const databaseName = url.pathname.slice(1);
	if (!/^rb_test_[a-f0-9]{16}$/.test(databaseName)) {
		throw new Error("Rate-limit tests require the disposable e2e database.");
	}
	schemaOwner = new Client({ connectionString: url.toString() });
	await schemaOwner.connect();
	const { rows } = await schemaOwner.query<{ name: string }>(
		"select current_database() as name",
	);
	if (rows[0]?.name !== databaseName) {
		throw new Error(
			"The connection did not reach the disposable e2e database.",
		);
	}
	await schemaOwner.query(`create schema "${schema}"`);
	schemaCreated = true;
	url.searchParams.set("options", `-csearch_path=${schema}`);
	await migrate(url.toString());
	vi.stubEnv("DATABASE_URL", url.toString());
	vi.stubEnv("TRUSTED_PROXIES", "");

	const appOne = await createApp();
	const appTwo = await createApp();
	const trustedApp = await createApp(true);
	pool = appOne.get<Pool>(PG_POOL);
	const { rows: schemas } = await pool.query<{ name: string }>(
		"select current_schema() as name",
	);
	if (schemas[0]?.name !== schema) {
		throw new Error(
			"The rate-limit app did not reach its isolated test schema.",
		);
	}

	first = request(await appOne.getUrl());
	second = request(await appTwo.getUrl());
	trusted = request(await trustedApp.getUrl());
});

beforeEach(async () => {
	await pool.query("delete from rate_limit");
});

afterAll(async () => {
	try {
		await Promise.all(apps.map((app) => app.close()));
	} finally {
		try {
			if (schemaOwner) {
				try {
					if (schemaCreated) {
						await schemaOwner.query(`drop schema "${schema}" cascade`);
					}
				} finally {
					await schemaOwner.end();
				}
			}
		} finally {
			vi.unstubAllEnvs();
		}
	}
});

function credentialRequest(
	app: ReturnType<typeof request>,
	path = "/api/auth/mobile/sign-in",
	forwardedFor?: string,
) {
	const call = app.post(path);
	if (path.includes("/web/")) call.set("Origin", webOrigin);
	if (forwardedFor !== undefined) call.set("X-Forwarded-For", forwardedFor);
	// An empty JSON object reaches the limiter without creating accounts.
	return call.send({});
}

function expectLimited(
	response: Awaited<ReturnType<typeof credentialRequest>>,
) {
	expect(response.status).toBe(429);
	expect(response.body).toEqual({ code: "RATE_LIMITED" });
	expect(response.headers["cache-control"]).toBe("no-store");
	expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
	expect(Number(response.headers["retry-after"])).toBeLessThanOrEqual(60);
}

async function counters() {
	const { rows } = await pool.query<{ hits: number; expires_at: Date }>(
		"select hits, expires_at from rate_limit",
	);
	return rows;
}

describe("authentication rate limit", () => {
	it("shares one limit across two app instances and all four credential routes", async () => {
		const responses = await Promise.all(
			Array.from({ length: 24 }, (_, index) =>
				credentialRequest(
					Math.floor(index / routes.length) % 2 === 0 ? first : second,
					routes[index % routes.length],
				),
			),
		);
		const admitted = responses.filter((response) => response.status === 400);
		const blocked = responses.filter((response) => response.status === 429);
		expect(admitted).toHaveLength(10);
		expect(blocked).toHaveLength(14);
		for (const response of admitted) {
			expect(response.body).toEqual({ code: "INVALID_INPUT" });
		}
		for (const response of blocked) expectLimited(response);
		expect(await counters()).toEqual([
			{ hits: 11, expires_at: expect.any(Date) },
		]);
	});

	it("keeps a blocked window fixed and starts a new one after database-clock expiry", async () => {
		for (let attempt = 0; attempt < 10; attempt++) {
			await credentialRequest(first).expect(400);
		}
		const [active] = await counters();
		expectLimited(await credentialRequest(second));
		expect((await counters())[0].expires_at).toEqual(active.expires_at);

		await pool.query(
			"update rate_limit set expires_at = now() - interval '1 second'",
		);
		await credentialRequest(second).expect(400, { code: "INVALID_INPUT" });
		const [renewed] = await counters();
		expect(renewed.hits).toBe(1);
		const { rows } = await pool.query<{ active: boolean }>(
			"select expires_at > now() as active from rate_limit",
		);
		expect(rows).toEqual([{ active: true }]);
	});

	it("ignores a forged X-Forwarded-For from an untrusted IPv6 socket", async () => {
		for (let index = 1; index <= 10; index++) {
			await credentialRequest(
				first,
				undefined,
				`2001:db8:${index.toString(16)}::1`,
			).expect(400);
		}
		expectLimited(await credentialRequest(first, undefined, "2001:db8:ff::1"));
		expect(await counters()).toHaveLength(1);
	});

	it("uses the first untrusted IPv6 hop and treats equivalent spellings as one address", async () => {
		for (let attempt = 0; attempt < 10; attempt++) {
			await credentialRequest(trusted, undefined, "2001:db8:1:2::abcd").expect(
				400,
			);
		}
		expectLimited(
			await credentialRequest(
				trusted,
				undefined,
				"2001:db8:ffff::1, 2001:0DB8:0001:0002:0000:0000:0000:ABCD",
			),
		);
		await credentialRequest(trusted, undefined, "2001:db8:1:3::abcd").expect(
			400,
		);
		expect(await counters()).toHaveLength(2);
	});

	it("shares the limit within an IPv6 /64 and keeps different /64 networks separate", async () => {
		for (let attempt = 0; attempt < 10; attempt++) {
			await credentialRequest(trusted, undefined, "2001:db8:1:2::1").expect(
				400,
			);
		}
		expectLimited(
			await credentialRequest(trusted, undefined, "2001:db8:1:2::2"),
		);
		await credentialRequest(trusted, undefined, "2001:db8:1:3::1").expect(400, {
			code: "INVALID_INPUT",
		});
		const hits = (await counters()).map((counter) => counter.hits);
		expect(hits.sort((left, right) => left - right)).toEqual([1, 11]);
	});

	it("fails closed with 503 when the counter write fails", async () => {
		const email = "slice4-storage-error@example.test";
		await pool.query("alter table rate_limit rename to rate_limit_unavailable");
		try {
			const response = await first.post("/api/auth/mobile/sign-up").send({
				name: "Rate Limit Test",
				email,
				password: "rate-limit-test-passphrase",
			});
			expect(response.status).toBe(503);
			expect(response.body).toEqual({ code: "AUTH_UNAVAILABLE" });
			expect(response.headers["cache-control"]).toBe("no-store");
			expect(response.headers["set-cookie"]).toBeUndefined();
			const { rows } = await pool.query(
				'select id from "user" where email = $1',
				[email],
			);
			expect(rows).toEqual([]);
		} finally {
			await pool.query(
				"alter table rate_limit_unavailable rename to rate_limit",
			);
		}
	});
});
