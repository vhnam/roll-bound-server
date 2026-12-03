import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

export type Principal = { id: string; name: string; email: string };

export type PrincipalRequest = Request & { user?: Principal };

export const CurrentUser = createParamDecorator(
	(_data: unknown, context: ExecutionContext) =>
		context.switchToHttp().getRequest<PrincipalRequest>().user,
);
