import { createHash } from "node:crypto";
import { type ExecutionContext, Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { AuthErrorCode } from "../auth.constants.js";
import { AuthError } from "../auth.error.js";

@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
	// The default key holds the handler name. Drop it, so that all credential
	// routes share one counter for each tracker.
	protected override generateKey(
		_context: ExecutionContext,
		tracker: string,
		throttlerName: string,
	): string {
		return createHash("sha256")
			.update(`credentials-${throttlerName}-${tracker}`)
			.digest("hex");
	}

	protected override throwThrottlingException(): Promise<void> {
		throw new AuthError(AuthErrorCode.RATE_LIMITED);
	}
}
