import { Controller, Get } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import type { Pool } from "pg";
import request, { type Response } from "supertest";
import { appOptions, configureApp } from "../src/core/config/configure-app.js";
import { PG_POOL } from "../src/core/database/database.module.js";

const webOrigin = "https://web.roll-bound.test";
const untrustedOrigin = "https://untrusted.example.test";
const lookalikeOrigin = "https://web.roll-bound.test.evil.test";
const password = " auth-password-with-spaces ";
const browserSignUp = "/api/auth/web/sign-up";
const browserSignIn = "/api/auth/web/sign-in";
const nativeSignUp = "/api/auth/mobile/sign-up";
const nativeSignIn = "/api/auth/mobile/sign-in";
const signOut = "/api/auth/sign-out";
const sessionPath = "/api/auth/session";
const me = "/api/me";

@Controller("auth-review-private")
class PrivateProbeController {
	@Get()
	read() {
		return { reached: true };
	}
}

let app: NestExpressApplication;
let http: ReturnType<typeof request>;

beforeAll(async () => {
	// Global setup derives this database from TEST_DATABASE_URL.
	const databaseName = new URL(process.env.DATABASE_URL ?? "").pathname.slice(
		1,
	);
	if (!/^rb_test_[a-f0-9]{16}$/.test(databaseName)) {
		throw new Error("Auth HTTP tests require the disposable e2e database.");
	}

	vi.stubEnv("BETTER_AUTH_URL", webOrigin);
	vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", webOrigin);
	const { AppModule } = await import("../src/app.module.js");
	const module = await Test.createTestingModule({
		imports: [AppModule],
		controllers: [PrivateProbeController],
	}).compile();
	app = module.createNestApplication<NestExpressApplication>(appOptions);
	configureApp(app);
	await app.init();
	const pool = app.get<Pool>(PG_POOL);
	const { rows } = await pool.query<{ name: string }>(
		"select current_database() as name",
	);
	if (rows[0]?.name !== databaseName) {
		throw new Error(
			"The connection did not reach the disposable e2e database.",
		);
	}
	http = request(app.getHttpServer());
});

beforeEach(async () => {
	await app.get<Pool>(PG_POOL).query("delete from rate_limit");
});

afterAll(async () => {
	try {
		await app?.close();
	} finally {
		vi.unstubAllEnvs();
	}
});

function authHeaders(response: Response, status: number) {
	expect(response.status).toBe(status);
	expect(response.headers["cache-control"]).toBe("no-store");
	expect(response.headers["set-auth-token"]).toBeUndefined();
	expect(response.headers["access-control-allow-origin"]).toBeUndefined();
}

function authError(response: Response, status: number, code: string) {
	authHeaders(response, status);
	expect(response.headers["set-cookie"]).toBeUndefined();
	expect(response.headers["content-type"]).toMatch(/^application\/json\b/);
	expect(response.body).toEqual({ code });
}

function sessionCookie(response: Response): string {
	const cookies: unknown = response.headers["set-cookie"];
	if (!Array.isArray(cookies)) throw new Error("No Set-Cookie headers.");
	const cookie = cookies.find(
		(value): value is string =>
			typeof value === "string" &&
			value.startsWith("__Secure-better-auth.session_token="),
	);
	if (!cookie) throw new Error("No secure session cookie.");
	return cookie;
}

function expectSession(body: unknown, email: string, name: string) {
	expect(body).toEqual({
		user: { id: expect.any(String), email, name },
		expiresAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
	});
}

function nativeToken(response: Response, email: string, name: string): string {
	expect(response.headers["set-cookie"]).toBeUndefined();
	expect(response.body).toEqual({
		session: expect.any(Object),
		sessionToken: expect.any(String),
	});
	expectSession(response.body.session, email, name);
	const token: unknown = response.body.sessionToken;
	if (typeof token !== "string") throw new Error("No native credential.");
	expect(decodeURIComponent(token)).toMatch(/^[^.]+\.[^.]+$/);
	return token;
}

function expectNullSession(response: Response) {
	authHeaders(response, 200);
	expect(response.headers["content-type"]).toMatch(/^application\/json\b/);
	expect(response.text).toBe("null");
	expect(response.body).toBeNull();
}

describe("authentication HTTP contract", () => {
	it("serves the browser flow with a host-only secure cookie and no token field or header", async () => {
		const email = "slice3-browser@example.test";
		const registration = await http
			.post(browserSignUp)
			.set("Origin", webOrigin)
			.send({
				name: "  Browser User  ",
				email: `  ${email.toUpperCase()}  `,
				password,
			});
		authHeaders(registration, 201);
		expectSession(registration.body, email, "Browser User");

		const secureCookie = sessionCookie(registration);
		expect(secureCookie).toMatch(/;\s*Secure(?:;|$)/i);
		expect(secureCookie).toMatch(/;\s*HttpOnly(?:;|$)/i);
		expect(secureCookie).toMatch(/;\s*SameSite=Lax(?:;|$)/i);
		expect(secureCookie).not.toMatch(/;\s*Domain=/i);
		const cookie = secureCookie.split(";", 1)[0];

		const session = await http.get(sessionPath).set("Cookie", cookie);
		authHeaders(session, 200);
		expect(session.body).toEqual(registration.body);
		const identity = await http.get(me).set("Cookie", cookie);
		authHeaders(identity, 200);
		expect(identity.body).toEqual(registration.body.user);

		const loggedOut = await http
			.post(signOut)
			.set("Origin", webOrigin)
			.set("Cookie", cookie);
		authHeaders(loggedOut, 204);
		expect(loggedOut.text).toBe("");
		const deletion = sessionCookie(loggedOut);
		expect(deletion.split(";", 1)[0]).toBe(`${cookie.split("=", 1)[0]}=`);
		expect(deletion).toMatch(/;\s*Max-Age=0(?:;|$)/i);
		expectNullSession(await http.get(sessionPath).set("Cookie", cookie));
		authError(await http.get(me).set("Cookie", cookie), 401, "UNAUTHENTICATED");

		authError(
			await http
				.post(browserSignIn)
				.set("Origin", webOrigin)
				.send({ email, password: password.trim() }),
			401,
			"INVALID_CREDENTIALS",
		);
		const loggedIn = await http
			.post(browserSignIn)
			.set("Origin", webOrigin)
			.send({ email: email.toUpperCase(), password });
		authHeaders(loggedIn, 200);
		expect(loggedIn.body.user).toEqual(registration.body.user);
		expectSession(loggedIn.body, email, "Browser User");
		expect(sessionCookie(loggedIn)).not.toBe(secureCookie);
	});

	it("serves the native flow with signed bearer tokens and no Set-Cookie", async () => {
		const email = "slice3-native@example.test";
		const name = "Native User";
		const registration = await http
			.post(nativeSignUp)
			.send({ name, email, password });
		authHeaders(registration, 201);
		const registrationToken = nativeToken(registration, email, name);

		const login = await http.post(nativeSignIn).send({ email, password });
		authHeaders(login, 200);
		const loginToken = nativeToken(login, email, name);
		expect(login.body.session.user).toEqual(registration.body.session.user);
		expect(loginToken).not.toBe(registrationToken);

		const authorization = `Bearer ${loginToken}`;
		const session = await http
			.get(sessionPath)
			.set("Authorization", authorization);
		authHeaders(session, 200);
		expect(session.body).toEqual(login.body.session);
		expect(session.headers["set-cookie"]).toBeUndefined();
		const identity = await http.get(me).set("Authorization", authorization);
		authHeaders(identity, 200);
		expect(identity.body).toEqual(login.body.session.user);
		expect(identity.headers["set-cookie"]).toBeUndefined();

		const loggedOut = await http
			.post(signOut)
			.set("Authorization", authorization)
			.set("Cookie", "theme=dark");
		authHeaders(loggedOut, 204);
		expect(loggedOut.text).toBe("");
		expect(loggedOut.headers["set-cookie"]).toBeUndefined();
		const revoked = await http
			.get(sessionPath)
			.set("Authorization", authorization);
		expectNullSession(revoked);
		expect(revoked.headers["set-cookie"]).toBeUndefined();
	});

	it("keeps an independent native session after web sign-out", async () => {
		const email = "slice3-independent@example.test";
		const registration = await http
			.post(browserSignUp)
			.set("Origin", webOrigin)
			.send({ name: "Two Sessions", email, password });
		authHeaders(registration, 201);
		const cookie = sessionCookie(registration).split(";", 1)[0];
		const nativeLogin = await http.post(nativeSignIn).send({ email, password });
		authHeaders(nativeLogin, 200);
		const token = nativeToken(nativeLogin, email, "Two Sessions");

		authHeaders(
			await http.post(signOut).set("Origin", webOrigin).set("Cookie", cookie),
			204,
		);
		expectNullSession(await http.get(sessionPath).set("Cookie", cookie));
		const nativeSession = await http
			.get(sessionPath)
			.set("Authorization", `Bearer ${token}`);
		authHeaders(nativeSession, 200);
		expect(nativeSession.body).toEqual(nativeLogin.body.session);
	});

	it("returns literal JSON null for an anonymous session and an empty 204 for anonymous sign-out", async () => {
		const session = await http.get(sessionPath);
		expectNullSession(session);
		expect(session.headers["set-cookie"]).toBeUndefined();
		const loggedOut = await http.post(signOut);
		authHeaders(loggedOut, 204);
		expect(loggedOut.text).toBe("");
		expect(loggedOut.headers["set-cookie"]).toBeUndefined();
	});

	it("returns 204 and revokes the native session for an empty chunked sign-out", async () => {
		const email = "slice3-empty-chunked@example.test";
		const name = "Chunked Sign-out";
		const registration = await http
			.post(nativeSignUp)
			.send({ name, email, password });
		authHeaders(registration, 201);
		const token = nativeToken(registration, email, name);
		const authorization = `Bearer ${token}`;

		const response = await http
			.post(signOut)
			.set("Authorization", authorization)
			.set("Transfer-Encoding", "chunked")
			.set("Content-Type", "text/plain");
		authHeaders(response, 204);
		expect(response.text).toBe("");
		expect(response.headers["set-cookie"]).toBeUndefined();
		expectNullSession(
			await http.get(sessionPath).set("Authorization", authorization),
		);
	});

	it("denies anonymous access by default and leaves the sample route public", async () => {
		authError(await http.get(me), 401, "UNAUTHENTICATED");
		await http
			.get("/auth-review-private")
			.expect(401, { code: "UNAUTHENTICATED" });
		await http.get("/").expect(200);
	});

	it("returns 400 for mixed credentials on session, me, and sign-out", async () => {
		const email = "slice3-mixed@example.test";
		const registration = await http
			.post(browserSignUp)
			.set("Origin", webOrigin)
			.send({ name: "Mixed Credentials", email, password });
		authHeaders(registration, 201);
		const cookie = sessionCookie(registration).split(";", 1)[0];
		const nativeLogin = await http.post(nativeSignIn).send({ email, password });
		authHeaders(nativeLogin, 200);
		const token = nativeToken(nativeLogin, email, "Mixed Credentials");
		for (const call of [
			http.get(sessionPath),
			http.get(me),
			http.post(signOut),
		]) {
			authError(
				await call
					.set("Origin", webOrigin)
					.set("Cookie", cookie)
					.set("Authorization", `Bearer ${token}`),
				400,
				"INVALID_INPUT",
			);
		}
	});
});

describe("mutation origins", () => {
	const invalidOrigins = [untrustedOrigin, "null", lookalikeOrigin, ""];
	const body = {
		name: "Origin Test",
		email: "slice3-origin@example.test",
		password,
	};

	it.each([browserSignUp, browserSignIn])(
		"requires the exact trusted origin on %s",
		async (path) => {
			authError(await http.post(path).send(body), 403, "ORIGIN_DENIED");
			for (const origin of invalidOrigins) {
				authError(
					await http.post(path).set("Origin", origin).send(body),
					403,
					"ORIGIN_DENIED",
				);
			}
		},
	);

	it.each([nativeSignUp, nativeSignIn])(
		"rejects every present Origin on %s",
		async (path) => {
			for (const origin of [webOrigin, ...invalidOrigins]) {
				authError(
					await http.post(path).set("Origin", origin).send(body),
					403,
					"ORIGIN_DENIED",
				);
			}
		},
	);

	it("requires a trusted origin for cookie sign-out and for a present Origin on other sign-outs", async () => {
		const registration = await http
			.post(browserSignUp)
			.set("Origin", webOrigin)
			.send(body);
		authHeaders(registration, 201);
		const cookie = sessionCookie(registration).split(";", 1)[0];
		authError(
			await http.post(signOut).set("Cookie", cookie),
			403,
			"ORIGIN_DENIED",
		);
		for (const origin of invalidOrigins) {
			for (const headers of [
				{ Cookie: cookie },
				{ Authorization: "Bearer unused" },
				{},
			]) {
				authError(
					await http.post(signOut).set(headers).set("Origin", origin),
					403,
					"ORIGIN_DENIED",
				);
			}
		}
		const stillValid = await http.get(sessionPath).set("Cookie", cookie);
		authHeaders(stillValid, 200);
		expect(stillValid.body).toEqual(registration.body);
	});
});

describe("authentication input", () => {
	const body = {
		name: "Input Test",
		email: "slice3-input@example.test",
		password,
	};
	const emailAtLimit = (labelLength: number) =>
		`${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(labelLength)}.test`;

	it.each([browserSignUp, nativeSignUp])(
		"maps malformed, non-JSON, and oversized bodies on %s to INVALID_INPUT",
		async (path) => {
			const post = () =>
				path === browserSignUp
					? http.post(path).set("Origin", webOrigin)
					: http.post(path);
			for (const [type, value] of [
				["application/json", '{"name":'],
				["text/plain", JSON.stringify(body)],
				[
					"application/x-www-form-urlencoded",
					"email=person%40example.test&password=auth-password",
				],
				[
					"application/json",
					JSON.stringify({ ...body, name: "x".repeat(200_000) }),
				],
			]) {
				authError(await post().type(type).send(value), 400, "INVALID_INPUT");
			}
		},
	);

	it.each([
		["NUL in name", { name: "Input\0Test" }],
		["email syntax", { email: "invalid-email" }],
		["email longer than 254", { email: emailAtLimit(57) }],
		["password shorter than 8", { password: "x".repeat(7) }],
		["password longer than 128", { password: "x".repeat(129) }],
	])("rejects sign-up with %s", async (_label, patch) => {
		authError(
			await http.post(nativeSignUp).send({ ...body, ...patch }),
			400,
			"INVALID_INPUT",
		);
	});

	it("accepts 254-character emails and sign-up passwords of 8 and 128 characters", async () => {
		const maximumEmail = emailAtLimit(56);
		expect(maximumEmail).toHaveLength(254);
		for (const input of [
			{ ...body, email: maximumEmail, password: "x".repeat(8) },
			{
				...body,
				email: "slice3-max-password@example.test",
				password: "x".repeat(128),
			},
		]) {
			const response = await http.post(nativeSignUp).send(input);
			authHeaders(response, 201);
			nativeToken(response, input.email, input.name);
		}
	});

	it("rejects an empty or oversized sign-in password and accepts a one-character input for credential checking", async () => {
		for (const invalid of ["", "x".repeat(129)]) {
			authError(
				await http
					.post(nativeSignIn)
					.send({ email: body.email, password: invalid }),
				400,
				"INVALID_INPUT",
			);
		}
		authError(
			await http.post(nativeSignIn).send({ email: body.email, password: "x" }),
			401,
			"INVALID_CREDENTIALS",
		);
	});

	it("rejects a non-JSON sign-out body before changing the native session", async () => {
		const email = "slice3-logout-content-type@example.test";
		const registered = await http.post(nativeSignUp).send({ ...body, email });
		authHeaders(registered, 201);
		const token = nativeToken(registered, email, body.name);
		const authorization = `Bearer ${token}`;
		const response = await http
			.post(signOut)
			.set("Authorization", authorization)
			.type("text/plain")
			.send("unexpected sign-out body");

		expect.soft(response.status).toBe(400);
		expect.soft(response.body).toEqual({ code: "INVALID_INPUT" });
		expect.soft(response.headers["cache-control"]).toBe("no-store");
		const session = await http
			.get(sessionPath)
			.set("Authorization", authorization);
		expect(session.body).toEqual(registered.body.session);
	});
});
