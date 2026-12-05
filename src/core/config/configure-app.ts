import {
	type NestApplicationOptions,
	UnsupportedMediaTypeException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import { NO_STORE_PATHS } from "../../modules/auth/auth.constants.js";
import type { Env } from "./env.js";

// Nest adds JSON and urlencoded parsers by default. Only JSON is wanted.
export const appOptions: NestApplicationOptions = { bodyParser: false };

export function configureApp(app: NestExpressApplication) {
	// An empty list trusts no proxy, so `req.ip` is the socket address.
	app.set(
		"trust proxy",
		app.get<ConfigService<Env, true>>(ConfigService).get("TRUSTED_PROXIES", {
			infer: true,
		}),
	);
	// Before the body parser, so that its errors also carry the header.
	app.use(
		NO_STORE_PATHS,
		(_req: Request, res: Response, next: NextFunction) => {
			res.setHeader("Cache-Control", "no-store");
			next();
		},
	);
	app.useBodyParser("json");
	// The JSON parser skips other content types, and headers cannot show if a
	// chunked body is empty. So read the rest raw and reject any non-empty one.
	app.useBodyParser("raw", { type: () => true });
	app.use((req: Request, _res: Response, next: NextFunction) => {
		next(
			Buffer.isBuffer(req.body) && req.body.length > 0
				? new UnsupportedMediaTypeException()
				: undefined,
		);
	});
	app.enableShutdownHooks();
}
