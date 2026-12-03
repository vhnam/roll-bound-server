import { z } from "zod";
import { EMAIL_MAX_LENGTH, PasswordLength } from "../auth.constants.js";

export const emailSchema = z
	.string()
	.trim()
	.toLowerCase()
	.max(EMAIL_MAX_LENGTH)
	.pipe(z.email());

export const signInSchema = z.object({
	email: emailSchema,
	password: z.string().min(1).max(PasswordLength.MAX),
});
export type SignIn = z.infer<typeof signInSchema>;
