import type { User } from "../../../shared/types/user.js";

export type Session = { user: User; expiresAt: string };

export function toSession(user: User, expiresAt: Date | string): Session {
	return {
		user: { id: user.id, name: user.name, email: user.email },
		expiresAt: new Date(expiresAt).toISOString(),
	};
}
