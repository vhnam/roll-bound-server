import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

// Constant key for pg_advisory_lock: one migration run at a time.
const LOCK_KEY = 7_461_029;
const migrationsDir = import.meta.dirname;

class MigrationTargetError extends Error {}

// The URL must name its database: with a bare "postgres:" the driver falls back to PGDATABASE.
function databaseNameOf(databaseUrl: string) {
	try {
		// Without "//" the URL is opaque and the driver reads it differently.
		if (/^postgres(ql)?:\/\//.test(databaseUrl)) {
			const name = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
			if (name) return name;
		}
	} catch {}
	throw new MigrationTargetError("the database URL does not name a database");
}

export async function migrate(
	databaseUrl: string,
	directory: string = migrationsDir,
) {
	const files = (await readdir(directory))
		.filter((name) => /^\d+_.*\.sql$/.test(name))
		.sort();
	const expectedName = databaseNameOf(databaseUrl);
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query("select current_database() as name");
		if (rows[0].name !== expectedName) {
			throw new MigrationTargetError(
				"the connection reached a different database than the URL names",
			);
		}
		await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
		try {
			await client.query(
				`create table if not exists schema_migrations (
					name text primary key,
					applied_at timestamptz not null default now()
				)`,
			);
			for (const name of files) {
				const applied = await client.query(
					"select 1 from schema_migrations where name = $1",
					[name],
				);
				if (applied.rowCount) continue;
				const sql = await readFile(`${directory}/${name}`, "utf8");
				await client.query("begin");
				try {
					await client.query(sql);
					await client.query(
						"insert into schema_migrations (name) values ($1)",
						[name],
					);
					await client.query("commit");
				} catch (error) {
					await client.query("rollback").catch(() => {});
					throw error;
				}
				console.log(`applied ${name}`);
			}
		} finally {
			// A dead connection drops the lock anyway; keep the original error.
			await client
				.query("select pg_advisory_unlock($1)", [LOCK_KEY])
				.catch(() => {});
		}
	} finally {
		await client.end();
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) {
		console.error("DATABASE_URL is not set");
		process.exit(1);
	}
	try {
		await migrate(databaseUrl);
	} catch (error) {
		// A server error has a SQL state and a safe message. Other errors may hold the connection string.
		const { code, message } = error as { code?: string; message: string };
		console.error(
			error instanceof MigrationTargetError
				? `Migration failed: ${message}`
				: code
					? `Migration failed: ${code} ${message}`
					: `Migration failed: ${(error as Error).constructor.name}`,
		);
		process.exit(1);
	}
}
