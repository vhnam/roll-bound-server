import { z } from "zod";
import { PasswordLength } from "../auth.constants.js";
import { emailSchema } from "./sign-in.js";

export const signUpSchema = z.object({
	// PostgreSQL cannot store a NUL character.
	name: z
		.string()
		.trim()
		.min(1)
		.refine((value) => !value.includes("\0")),
	email: emailSchema,
	password: z.string().min(PasswordLength.MIN).max(PasswordLength.MAX),
});
export type SignUp = z.infer<typeof signUpSchema>;
