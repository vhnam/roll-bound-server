import {
	type CanActivate,
	type ExecutionContext,
	Injectable,
	SetMetadata,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import type { Env } from "../../../core/config/env.js";
import { AuthErrorCode, OriginRule } from "../auth.constants.js";
import { AuthError } from "../auth.error.js";
import { AuthService } from "../auth.service.js";

const ORIGIN_RULE = "originRule";

export const RequireOrigin = (rule: OriginRule) =>
	SetMetadata(ORIGIN_RULE, rule);

@Injectable()
export class OriginGuard implements CanActivate {
	private readonly trusted: readonly string[];

	constructor(
		private readonly reflector: Reflector,
		private readonly auth: AuthService,
		config: ConfigService<Env, true>,
	) {
		this.trusted = config.get("BETTER_AUTH_TRUSTED_ORIGINS", { infer: true });
	}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const rule = this.reflector.get<OriginRule | undefined>(
			ORIGIN_RULE,
			context.getHandler(),
		);
		if (!rule) return true;
		const { headers } = context.switchToHttp().getRequest<Request>();
		const origin = headers.origin;
		let allowed: boolean;
		if (rule === OriginRule.ABSENT) {
			allowed = origin === undefined;
		} else if (
			rule === OriginRule.COOKIE_OR_ORIGIN &&
			origin === undefined &&
			!(await this.auth.hasSessionCookie(headers.cookie))
		) {
			allowed = true;
		} else {
			allowed = origin !== undefined && this.trusted.includes(origin);
		}
		if (!allowed) throw new AuthError(AuthErrorCode.ORIGIN_DENIED);
		return true;
	}
}
