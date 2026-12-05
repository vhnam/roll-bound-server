import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { envSchema } from "./config/env.js";
import { DatabaseModule } from "./database/database.module.js";

@Module({
	imports: [
		ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
		DatabaseModule,
	],
})
export class CoreModule {}
