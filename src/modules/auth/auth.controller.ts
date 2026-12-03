import {
	Body,
	Controller,
	Get,
	Headers,
	HttpCode,
	Post,
	Res,
	StandardSchemaValidationPipe,
	UseGuards,
	UsePipes,
} from "@nestjs/common";
import type { Response } from "express";
import { CurrentUser } from "../../shared/decorators/current-user.decorator.js";
import { Public } from "../../shared/decorators/public.decorator.js";
import type { User } from "../../shared/types/user.js";
import { OriginRule } from "./auth.constants.js";
import { AuthService } from "./auth.service.js";
import { type SignIn, signInSchema } from "./dto/sign-in.js";
import { type SignUp, signUpSchema } from "./dto/sign-up.js";
import { OriginGuard, RequireOrigin } from "./guards/origin.guard.js";
import { RateLimitGuard } from "./guards/rate-limit.guard.js";

// A bearer request gets no cookie headers.
function appendCookies(
	res: Response,
	setCookies: string[],
	authorization?: string,
) {
	if (authorization?.trim()) return;
	for (const value of setCookies) res.append("Set-Cookie", value);
}

@Controller("api")
@UsePipes(StandardSchemaValidationPipe)
export class AuthController {
	constructor(private readonly auth: AuthService) {}

	@Public()
	@UseGuards(OriginGuard, RateLimitGuard)
	@RequireOrigin(OriginRule.TRUSTED)
	@Post("auth/web/sign-up")
	async webSignUp(
		@Body({ schema: signUpSchema }) body: SignUp,
		@Res({ passthrough: true }) res: Response,
	) {
		const { session, setCookies } = await this.auth.signUp(body);
		appendCookies(res, setCookies);
		return session;
	}

	@Public()
	@UseGuards(OriginGuard, RateLimitGuard)
	@RequireOrigin(OriginRule.TRUSTED)
	@HttpCode(200)
	@Post("auth/web/sign-in")
	async webSignIn(
		@Body({ schema: signInSchema }) body: SignIn,
		@Res({ passthrough: true }) res: Response,
	) {
		const { session, setCookies } = await this.auth.signIn(body);
		appendCookies(res, setCookies);
		return session;
	}

	@Public()
	@UseGuards(OriginGuard, RateLimitGuard)
	@RequireOrigin(OriginRule.ABSENT)
	@Post("auth/mobile/sign-up")
	async nativeSignUp(@Body({ schema: signUpSchema }) body: SignUp) {
		const { session, sessionToken } = await this.auth.signUp(body);
		return { session, sessionToken };
	}

	@Public()
	@UseGuards(OriginGuard, RateLimitGuard)
	@RequireOrigin(OriginRule.ABSENT)
	@HttpCode(200)
	@Post("auth/mobile/sign-in")
	async nativeSignIn(@Body({ schema: signInSchema }) body: SignIn) {
		const { session, sessionToken } = await this.auth.signIn(body);
		return { session, sessionToken };
	}

	@Public()
	@Get("auth/session")
	async session(
		@Headers("cookie") cookie: string | undefined,
		@Headers("authorization") authorization: string | undefined,
		@Res() res: Response,
	) {
		const { session, setCookies } = await this.auth.getSession({
			cookie,
			authorization,
		});
		appendCookies(res, setCookies, authorization);
		// Nest sends an empty body for a returned null.
		res.json(session);
	}

	@Public()
	@UseGuards(OriginGuard)
	@RequireOrigin(OriginRule.COOKIE_OR_ORIGIN)
	@HttpCode(204)
	@Post("auth/sign-out")
	async signOut(
		@Headers("cookie") cookie: string | undefined,
		@Headers("authorization") authorization: string | undefined,
		@Res({ passthrough: true }) res: Response,
	) {
		const { setCookies } = await this.auth.signOut({ cookie, authorization });
		appendCookies(res, setCookies, authorization);
	}

	@Get("me")
	me(@CurrentUser() user: User) {
		return user;
	}
}
