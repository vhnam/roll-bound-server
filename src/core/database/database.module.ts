import { Global, Logger, Module, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ModuleRef } from "@nestjs/core";
import { Pool } from "pg";
import type { Env } from "../config/env.js";

export const PG_POOL = Symbol("PG_POOL");

@Global()
@Module({
	providers: [
		{
			provide: PG_POOL,
			inject: [ConfigService],
			useFactory: (config: ConfigService<Env, true>) => {
				const pool = new Pool({
					connectionString: config.get("DATABASE_URL", { infer: true }),
					connectionTimeoutMillis: 5_000,
					query_timeout: 10_000,
				});
				// An idle-client error otherwise stops the process. Log class and code only.
				pool.on("error", (error: Error & { code?: string }) => {
					new Logger("Database").error(
						`Idle client error: ${error.constructor.name} ${error.code ?? ""}`.trim(),
					);
				});
				return pool;
			},
		},
	],
	exports: [PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
	constructor(private readonly moduleRef: ModuleRef) {}

	async onApplicationShutdown() {
		await this.moduleRef.get<Pool>(PG_POOL).end();
	}
}
