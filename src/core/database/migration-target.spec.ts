import { Client } from "pg";
import { migrate } from "../../../migrations/migrate.js";
import setup from "../../../test/global-setup.js";

vi.mock("pg", () => ({ Client: vi.fn() }));

afterEach(() => {
	vi.unstubAllEnvs();
	vi.clearAllMocks();
});

describe("database target validation", () => {
	it("rejects a bare PostgreSQL URL before opening a migration connection", async () => {
		await expect(migrate("postgres:")).rejects.toThrow(
			"the database URL does not name a database",
		);
		expect(Client).not.toHaveBeenCalled();
	});

	it.each(["postgres:", "postgres:xexisting?host=localhost"])(
		"rejects TEST_DATABASE_URL=%s before opening a connection",
		async (url) => {
			vi.stubEnv("TEST_DATABASE_URL", url);
			await expect(setup()).rejects.toThrow(/TEST_DATABASE_URL/);
			expect(Client).not.toHaveBeenCalled();
		},
	);
});
