create table "rate_limit" ("key" text primary key, "hits" integer not null, "expires_at" timestamptz not null);

create index "rate_limit_expires_at_idx" on "rate_limit" ("expires_at");
