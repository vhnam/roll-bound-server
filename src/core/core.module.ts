import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DatabaseModule } from "./database/database.module.js";
import { envSchema } from "./env.js";

@Module({
	imports: [
		ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
		DatabaseModule,
	],
})
export class CoreModule {}
