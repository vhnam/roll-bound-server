import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { appOptions, configureApp } from "./core/config/configure-app.js";

async function bootstrap() {
	const app = await NestFactory.create<NestExpressApplication>(
		AppModule,
		appOptions,
	);
	configureApp(app);
	await app.listen(process.env.PORT ?? 4000);
}
await bootstrap();
