import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import type { Pool } from "pg";
import type { Env } from "../../core/config/env.js";
import { PG_POOL } from "../../core/database/database.module.js";
import { MalformedInputFilter } from "../../core/filters/malformed-input.filter.js";
import { SessionGuard } from "../../core/guards/session.guard.js";
import { AUTH, createAuth } from "./auth.config.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { OriginGuard } from "./origin.guard.js";

@Module({
	controllers: [AuthController],
	providers: [
		{
			provide: AUTH,
			inject: [PG_POOL, ConfigService],
			useFactory: (pool: Pool, config: ConfigService<Env, true>) =>
				createAuth(pool, config),
		},
		AuthService,
		OriginGuard,
		{ provide: APP_GUARD, useClass: SessionGuard },
		{ provide: APP_FILTER, useClass: MalformedInputFilter },
	],
	exports: [AuthService],
})
export class AuthModule {}
