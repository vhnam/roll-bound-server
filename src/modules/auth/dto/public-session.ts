export type PublicUser = { id: string; name: string; email: string };

export type PublicSession = { user: PublicUser; expiresAt: string };

export function toPublicSession(
	user: PublicUser,
	expiresAt: Date | string,
): PublicSession {
	return {
		user: { id: user.id, name: user.name, email: user.email },
		expiresAt: new Date(expiresAt).toISOString(),
	};
}
