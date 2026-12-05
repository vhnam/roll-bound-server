import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { Client } from "pg";
import { migrate } from "../migrations/migrate.js";
import { databaseUrl as databaseUrlSchema } from "../src/core/config/env.js";

function readTestDatabaseUrl() {
	const fromFile = existsSync(".env")
		? parseEnv(readFileSync(".env", "utf8")).TEST_DATABASE_URL
		: undefined;
	const url = process.env.TEST_DATABASE_URL ?? fromFile;
	if (!url) {
		throw new Error(
			"TEST_DATABASE_URL is not set. Set it in the environment or in .env. It names a server where the tests may create and drop a database.",
		);
	}
	if (!databaseUrlSchema.safeParse(url).success) {
		throw new Error(
			"TEST_DATABASE_URL must be a postgres:// URL with a host and a database name.",
		);
	}
	return url;
}

export default async function setup() {
	const adminUrl = readTestDatabaseUrl();
	const databaseName = `rb_test_${randomBytes(8).toString("hex")}`;
	const testUrl = new URL(adminUrl);
	testUrl.pathname = `/${databaseName}`;
	if (testUrl.pathname !== `/${databaseName}`) {
		throw new Error(
			"TEST_DATABASE_URL could not be pointed at a new database.",
		);
	}

	const admin = new Client({ connectionString: adminUrl });
	await admin.connect();
	try {
		await admin.query(`create database "${databaseName}"`);
	} finally {
		await admin.end();
	}

	try {
		await migrate(testUrl.toString());
	} catch (error) {
		await dropDatabase(adminUrl, databaseName);
		throw error;
	}

	// Set here, so workers inherit them. process.env wins over .env in ConfigModule.
	process.env.DATABASE_URL = testUrl.toString();
	process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64");
	process.env.BETTER_AUTH_URL = "http://localhost:3000";
	process.env.BETTER_AUTH_TRUSTED_ORIGINS = "http://localhost:3000";

	return () => dropDatabase(adminUrl, databaseName);
}

async function dropDatabase(adminUrl: string, databaseName: string) {
	const admin = new Client({ connectionString: adminUrl });
	await admin.connect();
	try {
		await admin.query(`drop database if exists "${databaseName}" with (force)`);
	} finally {
		await admin.end();
	}
}
