import { Test, type TestingModule } from "@nestjs/testing";
import type { Pool } from "pg";
import { PG_POOL } from "../src/core/database/database.module.js";
import { AuthErrorCode } from "../src/modules/auth/auth.constants.js";
import { AuthError } from "../src/modules/auth/auth.error.js";
import {
	AuthService,
	type Credentials,
	type IssuedSession,
} from "../src/modules/auth/auth.service.js";

const password = "auth-e2e-passphrase-2026";
let app: TestingModule;
let pool: Pool;
let auth: AuthService;

beforeAll(async () => {
	// Global setup derives this database from TEST_DATABASE_URL.
	const databaseName = new URL(process.env.DATABASE_URL ?? "").pathname.slice(
		1,
	);
	if (!/^rb_test_[a-f0-9]{16}$/.test(databaseName)) {
		throw new Error("Auth tests require the disposable e2e database.");
	}

	const { AppModule } = await import("../src/app.module.js");
	app = await Test.createTestingModule({ imports: [AppModule] }).compile();
	pool = app.get<Pool>(PG_POOL);
	const { rows } = await pool.query<{ name: string }>(
		"select current_database() as name",
	);
	if (rows[0]?.name !== databaseName) {
		throw new Error(
			"The connection did not reach the disposable e2e database.",
		);
	}
	auth = app.get(AuthService);
});

afterAll(async () => {
	await app?.close();
});

function register(email: string) {
	return auth.signUp({ name: "Auth Test", email, password });
}

function sessionCookie(issued: IssuedSession) {
	const cookie = issued.setCookies
		.find((value) => /^(?:__Secure-)?better-auth\.session_token=/.test(value))
		?.split(";", 1)[0];
	if (!cookie) throw new Error("Sign-up returned no session cookie.");
	return cookie;
}

function bothTransports(issued: IssuedSession): [Credentials, Credentials] {
	return [
		{ cookie: sessionCookie(issued) },
		{ authorization: `Bearer ${issued.sessionToken}` },
	];
}

async function expectAuthError(
	action: Promise<unknown>,
	status: number,
	code: AuthErrorCode,
) {
	const error: unknown = await action.then(
		() => {
			throw new Error(`Expected AuthError ${code}.`);
		},
		(reason: unknown) => reason,
	);
	if (!(error instanceof AuthError)) throw error;
	expect(error.getStatus()).toBe(status);
	expect(error.getResponse()).toEqual({ code });
	return error;
}

async function readStoredSession(userId: string) {
	const { rows } = await pool.query<{
		token: string;
		expiresAt: Date;
		createdAt: Date;
	}>(
		'select token, "expiresAt", "createdAt" from "session" where "userId" = $1',
		[userId],
	);
	expect(rows).toHaveLength(1);
	return rows[0];
}

async function rejectWrite(
	table: "user" | "account" | "session",
	operation: "insert" | "delete",
	run: () => Promise<void>,
) {
	const record = operation === "delete" ? "old" : "new";
	const lookup =
		table === "user"
			? "new.email"
			: `(select email from "user" where id = ${record}."userId")`;
	await pool.query(`
		create function auth_e2e_reject_write() returns trigger language plpgsql as $$
		begin
			if ${lookup} like 'slice2-blocked-%@example.test' then
				raise exception 'forced auth write failure' using errcode = '23514';
			end if;
			return ${record};
		end;
		$$;
		create trigger auth_e2e_reject_write before ${operation} on "${table}"
		for each row execute function auth_e2e_reject_write();
	`);
	try {
		await run();
	} finally {
		await pool.query(`
			drop trigger auth_e2e_reject_write on "${table}";
			drop function auth_e2e_reject_write();
		`);
	}
}

describe("AuthService with PostgreSQL", () => {
	it("creates one usable identity for concurrent sign-ups with different email casing", async () => {
		const email = "slice2-mixed-case@example.test";
		const attempts = await Promise.allSettled(
			[email, email.toUpperCase(), "Slice2-Mixed-Case@Example.Test"].map(
				register,
			),
		);
		const successes = attempts.filter(
			(attempt) => attempt.status === "fulfilled",
		);
		const failures = attempts.filter(
			(attempt) => attempt.status === "rejected",
		);
		expect(successes).toHaveLength(1);
		expect(failures).toHaveLength(2);
		for (const failure of failures) {
			await expectAuthError(
				Promise.reject(failure.reason),
				409,
				AuthErrorCode.EMAIL_TAKEN,
			);
		}

		const issued = successes[0].value;
		expect(issued.session.user).toEqual({
			id: expect.any(String),
			name: "Auth Test",
			email,
		});
		const { rows } = await pool.query(
			`select u.id, count(distinct a.id)::int as accounts,
				count(distinct s.id)::int as sessions
			from "user" u
			left join "account" a on a."userId" = u.id
			left join "session" s on s."userId" = u.id
			where lower(u.email) = $1 group by u.id`,
			[email],
		);
		expect(rows).toEqual([
			{ id: issued.session.user.id, accounts: 1, sessions: 1 },
		]);
		const signedIn = await auth.signIn({
			email: email.toUpperCase(),
			password,
		});
		expect(signedIn.session.user).toEqual(issued.session.user);
	});

	it.each(["account", "user", "session"] as const)(
		"returns 503 and leaves no user after a failed %s insert during sign-up",
		async (table) => {
			const email = `slice2-blocked-${table}@example.test`;
			await rejectWrite(table, "insert", async () => {
				await expectAuthError(
					register(email),
					503,
					AuthErrorCode.AUTH_UNAVAILABLE,
				);
				const { rows } = await pool.query(
					'select id from "user" where email = $1',
					[email],
				);
				expect(rows).toEqual([]);
			});
			expect((await register(email)).session.user.email).toBe(email);
		},
	);

	it("returns 503 without cookies on a failed session delete and lets sign-out retry", async () => {
		const issued = await register("slice2-blocked-delete@example.test");
		const [cookie, bearer] = bothTransports(issued);
		await rejectWrite("session", "delete", async () => {
			const error = await expectAuthError(
				auth.signOut(cookie),
				503,
				AuthErrorCode.AUTH_UNAVAILABLE,
			);
			expect(error).not.toHaveProperty("setCookies");
			expect((await auth.getSession(cookie)).session).toEqual(issued.session);
			expect((await auth.getSession(bearer)).session).toEqual(issued.session);
		});

		const result = await auth.signOut(cookie);
		expect(
			result.setCookies.some((value) =>
				value.startsWith(sessionCookie(issued).split("=", 1)[0] + "=;"),
			),
		).toBe(true);
		expect((await auth.getSession(cookie)).session).toBeNull();
		expect((await auth.getSession(bearer)).session).toBeNull();
	});

	it.each(["expired", "revoked", "unsigned", "changed"] as const)(
		"returns null for a %s credential for either transport",
		async (state) => {
			const issued = await register(`slice2-${state}@example.test`);
			const [cookie, bearer] = bothTransports(issued);
			expect((await auth.getSession(cookie)).session).toEqual(issued.session);
			expect((await auth.getSession(bearer)).session).toEqual(issued.session);
			const userId = issued.session.user.id;
			let presented = [cookie, bearer];
			if (state === "expired") {
				await pool.query(
					`update "session" set "expiresAt" = now() - interval '1 hour' where "userId" = $1`,
					[userId],
				);
			} else if (state === "revoked") {
				await pool.query('delete from "session" where "userId" = $1', [userId]);
			} else {
				const { token } = await readStoredSession(userId);
				const [payload, signature] = decodeURIComponent(
					issued.sessionToken,
				).split(".");
				expect(payload).toBe(token);
				expect(signature).toBeTruthy();
				const invalid =
					state === "unsigned"
						? token
						: `${payload}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
				const name = sessionCookie(issued).split("=", 1)[0];
				presented = [
					{ cookie: `${name}=${encodeURIComponent(invalid)}` },
					{ authorization: `Bearer ${encodeURIComponent(invalid)}` },
				];
			}
			for (const credentials of presented) {
				expect((await auth.getSession(credentials)).session).toBeNull();
			}
		},
	);

	it("rejects mixed session credentials and accepts bearer with an unrelated cookie", async () => {
		const issued = await register("slice2-mixed-transport@example.test");
		const [cookie, bearer] = bothTransports(issued);
		const mixed = { ...cookie, ...bearer };
		await expectAuthError(
			auth.getSession(mixed),
			400,
			AuthErrorCode.INVALID_INPUT,
		);
		await expectAuthError(
			auth.signOut(mixed),
			400,
			AuthErrorCode.INVALID_INPUT,
		);
		expect(
			(await auth.getSession({ ...bearer, cookie: "theme=dark" })).session,
		).toEqual(issued.session);
	});

	it("does not extend the stored expiry during reads on either transport", async () => {
		const issued = await register("slice2-read-expiry@example.test");
		const userId = issued.session.user.id;
		const stored = await readStoredSession(userId);
		expect(issued.session.expiresAt).toBe(stored.expiresAt.toISOString());
		expect(
			(stored.expiresAt.getTime() - stored.createdAt.getTime()) / 1000,
		).toBeCloseTo(30 * 24 * 60 * 60, 1);

		await pool.query(
			`update "session"
			set "expiresAt" = now() + interval '1 hour', "updatedAt" = now() - interval '2 days'
			where "userId" = $1`,
			[userId],
		);
		const before = await readStoredSession(userId);
		for (const credentials of bothTransports(issued)) {
			const result = await auth.getSession(credentials);
			expect(result.session?.expiresAt).toBe(before.expiresAt.toISOString());
			expect(result.setCookies).toEqual([]);
		}
		expect((await readStoredSession(userId)).expiresAt).toEqual(
			before.expiresAt,
		);
	});

	it("returns the same 401 response for an unknown email and an incorrect password", async () => {
		const email = "slice2-credentials@example.test";
		await register(email);
		await expectAuthError(
			auth.signIn({ email: "slice2-unknown@example.test", password }),
			401,
			AuthErrorCode.INVALID_CREDENTIALS,
		);
		await expectAuthError(
			auth.signIn({ email, password: "different-e2e-passphrase" }),
			401,
			AuthErrorCode.INVALID_CREDENTIALS,
		);
	});
});
