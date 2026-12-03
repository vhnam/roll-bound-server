import {
	type ArgumentsHost,
	Catch,
	HttpException,
	HttpStatus,
} from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import type { Response } from "express";
import { AuthErrorCode } from "../../modules/auth/auth.constants.js";
import { AuthError } from "../../modules/auth/auth.error.js";

// Pipe and invalid JSON give 400. The body parser gives 413 for a large body and
// 415 for an unsupported charset or content encoding.
const MALFORMED_STATUSES: ReadonlySet<number> = new Set([
	HttpStatus.BAD_REQUEST,
	HttpStatus.PAYLOAD_TOO_LARGE,
	HttpStatus.UNSUPPORTED_MEDIA_TYPE,
]);

@Catch(HttpException)
export class MalformedInputFilter extends BaseExceptionFilter {
	override catch(exception: HttpException, host: ArgumentsHost) {
		if (
			exception instanceof AuthError ||
			!MALFORMED_STATUSES.has(exception.getStatus())
		) {
			return super.catch(exception, host);
		}
		host
			.switchToHttp()
			.getResponse<Response>()
			.status(HttpStatus.BAD_REQUEST)
			.json({ code: AuthErrorCode.INVALID_INPUT });
	}
}
