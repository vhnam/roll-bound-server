import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Pool } from "pg";
import type { Env } from "../../core/config/env.js";
import { PG_POOL } from "../../core/database/database.module.js";
import { AUTH, createAuth } from "./auth.config.js";
import { AuthService } from "./auth.service.js";

@Module({
	providers: [
		{
			provide: AUTH,
			inject: [PG_POOL, ConfigService],
			useFactory: (pool: Pool, config: ConfigService<Env, true>) =>
				createAuth(pool, config),
		},
		AuthService,
	],
	exports: [AuthService],
})
export class AuthModule {}
