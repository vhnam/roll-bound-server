import {
	type CanActivate,
	type ExecutionContext,
	Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthErrorCode } from "../../modules/auth/auth.constants.js";
import { AuthError } from "../../modules/auth/auth.error.js";
import { AuthService } from "../../modules/auth/auth.service.js";
import type { AuthenticatedRequest } from "../../shared/decorators/current-user.decorator.js";
import { IS_PUBLIC } from "../../shared/decorators/public.decorator.js";

@Injectable()
export class SessionGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly auth: AuthService,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
			IS_PUBLIC,
			[context.getHandler(), context.getClass()],
		);
		if (isPublic) return true;
		const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
		const { session } = await this.auth.getSession({
			cookie: request.headers.cookie,
			authorization: request.headers.authorization,
		});
		if (!session) throw new AuthError(AuthErrorCode.UNAUTHENTICATED);
		request.user = session.user;
		return true;
	}
}
