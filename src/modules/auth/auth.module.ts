import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import type { Pool } from "pg";
import type { Env } from "../../core/config/env.js";
import { PG_POOL } from "../../core/database/database.module.js";
import { MalformedInputFilter } from "../../core/filters/malformed-input.filter.js";
import { SessionGuard } from "../../core/guards/session.guard.js";
import { AUTH, createAuth } from "./auth.config.js";
import { RATE_LIMIT } from "./auth.constants.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { OriginGuard } from "./guards/origin.guard.js";
import { RateLimitGuard } from "./guards/rate-limit.guard.js";
import { PgRateLimitStorage } from "./storage/rate-limit.storage.js";

@Module({
	imports: [
		ThrottlerModule.forRootAsync({
			inject: [PG_POOL],
			useFactory: (pool: Pool) => ({
				throttlers: [{ limit: RATE_LIMIT.LIMIT, ttl: RATE_LIMIT.WINDOW_MS }],
				storage: new PgRateLimitStorage(pool),
			}),
		}),
	],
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
		RateLimitGuard,
		{ provide: APP_GUARD, useClass: SessionGuard },
		{ provide: APP_FILTER, useClass: MalformedInputFilter },
	],
	exports: [AuthService],
})
export class AuthModule {}
