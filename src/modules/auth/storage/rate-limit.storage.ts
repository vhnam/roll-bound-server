import { Logger } from "@nestjs/common";
import type { ThrottlerStorage } from "@nestjs/throttler";
import type { Pool } from "pg";
import { AuthErrorCode } from "../auth.constants.js";
import { AuthError, describeError } from "../auth.error.js";

type StorageRecord = Awaited<ReturnType<ThrottlerStorage["increment"]>>;

const CLEANUP_BATCH = 100;

// One statement per request, on the database clock. A row that has expired
// starts a new window. Otherwise it adds a hit and keeps its end time, so a
// blocked request never extends the window. Hits stop at limit + 1.
const UPSERT = `
insert into rate_limit (key, hits, expires_at)
values ($1, 1, now() + $2::double precision * interval '1 millisecond')
on conflict (key) do update set
	hits = case
		when rate_limit.expires_at <= now() then 1
		else least(rate_limit.hits + 1, $3::integer + 1)
	end,
	expires_at = case
		when rate_limit.expires_at <= now() then excluded.expires_at
		else rate_limit.expires_at
	end
returning
	hits,
	greatest(1, ceil(extract(epoch from (expires_at - now()))))::integer as seconds`;

// `any(array(...))` makes PostgreSQL run the limited subquery once.
const CLEANUP = `
delete from rate_limit
where key = any(array(
	select key from rate_limit
	where expires_at <= now()
	order by expires_at
	limit ${CLEANUP_BATCH}
	for update skip locked
))`;

export class PgRateLimitStorage implements ThrottlerStorage {
	private readonly logger = new Logger("RateLimit");

	constructor(private readonly pool: Pool) {}

	async increment(
		key: string,
		ttl: number,
		limit: number,
	): Promise<StorageRecord> {
		let hits: number;
		let seconds: number;
		try {
			const { rows } = await this.pool.query<{
				hits: number;
				seconds: number;
			}>(UPSERT, [key, ttl, limit]);
			[{ hits, seconds }] = rows as [{ hits: number; seconds: number }];
		} catch (error) {
			this.logger.error(`Counter write failed: ${describeError(error)}`);
			throw new AuthError(AuthErrorCode.AUTH_UNAVAILABLE);
		}

		if (hits === 1) await this.deleteExpired();

		const isBlocked = hits > limit;
		return {
			totalHits: hits,
			timeToExpire: seconds,
			isBlocked,
			timeToBlockExpire: isBlocked ? seconds : 0,
		};
	}

	private async deleteExpired() {
		try {
			await this.pool.query(CLEANUP);
		} catch (error) {
			this.logger.error(`Counter cleanup failed: ${describeError(error)}`);
		}
	}
}
