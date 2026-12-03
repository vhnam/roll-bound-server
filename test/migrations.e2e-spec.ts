import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { migrate } from "../migrations/migrate.js";

let client: Client;
let testUrl: URL;

beforeAll(async () => {
	// Global setup derives this disposable database from TEST_DATABASE_URL.
	testUrl = new URL(process.env.DATABASE_URL ?? "");
	const databaseName = testUrl.pathname.slice(1);
	if (!/^rb_test_[a-f0-9]{16}$/.test(databaseName)) {
		throw new Error("Migration tests require the disposable e2e database.");
	}

	client = new Client({
		connectionString: testUrl.toString(),
		connectionTimeoutMillis: 5_000,
	});
	await client.connect();
	const { rows } = await client.query<{ name: string }>(
		"select current_database() as name",
	);
	if (rows[0]?.name !== databaseName) {
		throw new Error(
			"The connection did not reach the disposable e2e database.",
		);
	}
});

afterAll(async () => {
	await client?.end();
});

async function withMigrationFiles(
	run: (url: string, directory: string) => Promise<void>,
) {
	const directory = await mkdtemp(join(tmpdir(), "rb-migration-"));
	const schema = `migration_${randomBytes(8).toString("hex")}`;
	try {
		await client.query(`create schema "${schema}"`);
		const url = new URL(testUrl);
		url.searchParams.set("options", `-csearch_path=${schema}`);
		await run(url.toString(), directory);
	} finally {
		try {
			await client.query(`drop schema if exists "${schema}" cascade`);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}
}

describe("authentication migrations", () => {
	it("keeps the applied migration record and schema on a second run", async () => {
		const { rows: before } = await client.query(
			"select name, applied_at from schema_migrations order by name",
		);
		expect(before).toContainEqual({
			name: "0001_auth.sql",
			applied_at: expect.any(Date),
		});

		await migrate(testUrl.toString());

		const { rows: after } = await client.query(
			"select name, applied_at from schema_migrations order by name",
		);
		expect(after).toEqual(before);
	});

	it("applies a pending file once across concurrent runners", async () => {
		await withMigrationFiles(async (url, directory) => {
			await writeFile(
				join(directory, "0001_once.sql"),
				"select pg_sleep(0.2); create table applied_once (id int); insert into applied_once values (1)",
			);

			const results = await Promise.allSettled([
				migrate(url, directory),
				migrate(url, directory),
			]);
			expect(results.map((result) => result.status)).toEqual([
				"fulfilled",
				"fulfilled",
			]);

			const verifier = new Client({ connectionString: url });
			await verifier.connect();
			try {
				expect(
					(await verifier.query("select id from applied_once")).rows,
				).toEqual([{ id: 1 }]);
				expect(
					(await verifier.query("select name from schema_migrations")).rows,
				).toEqual([{ name: "0001_once.sql" }]);
			} finally {
				await verifier.end();
			}
		});
	});

	it("rolls back a failed file and applies it on retry", async () => {
		await withMigrationFiles(async (url, directory) => {
			const failedFile = join(directory, "0002_retry.sql");
			await writeFile(
				join(directory, "0001_first.sql"),
				"create table retained (id int)",
			);
			await writeFile(
				failedFile,
				"create table retry_target (id int); select 1 / 0",
			);

			await expect(migrate(url, directory)).rejects.toMatchObject({
				code: "22012",
			});

			const verifier = new Client({ connectionString: url });
			await verifier.connect();
			try {
				const applied = async () =>
					(
						await verifier.query(
							"select name from schema_migrations order by name",
						)
					).rows;
				expect(await applied()).toEqual([{ name: "0001_first.sql" }]);
				const { rows } = await verifier.query(
					"select to_regclass('retained') as retained, to_regclass('retry_target') as partial",
				);
				expect(rows).toEqual([{ retained: "retained", partial: null }]);

				await writeFile(failedFile, "create table retry_target (id int)");
				await migrate(url, directory);
				expect(await applied()).toEqual([
					{ name: "0001_first.sql" },
					{ name: "0002_retry.sql" },
				]);
			} finally {
				await verifier.end();
			}
		});
	});

	it("enforces uniqueness on the provider and account pair", async () => {
		await client.query("begin");
		try {
			await client.query(`
				insert into "user" ("id", "name", "email", "emailVerified") values
					('index-user-one', 'One', 'index-one@example.test', false),
					('index-user-two', 'Two', 'index-two@example.test', false);
				insert into "account" ("id", "providerId", "accountId", "userId", "updatedAt") values
					('index-row-one', 'credential', 'external-one', 'index-user-one', now()),
					('index-row-two', 'other', 'external-one', 'index-user-one', now()),
					('index-row-three', 'credential', 'external-two', 'index-user-one', now());
			`);

			await expect(
				client.query(`
					insert into "account" ("id", "providerId", "accountId", "userId", "updatedAt") values
						('index-row-four', 'credential', 'external-one', 'index-user-two', now())
				`),
			).rejects.toMatchObject({
				code: "23505",
				constraint: "account_providerId_accountId_key",
			});
		} finally {
			await client.query("rollback");
		}
	});
});
