/** Safe to run on every start. The lock stops two instances from creating tables at the same time. */
export const SCHEMA = `
BEGIN;
SELECT pg_advisory_xact_lock(727274);

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id         text PRIMARY KEY,
  home       text NOT NULL,
  away       text NOT NULL,
  overs      int  NOT NULL,
  loop       boolean NOT NULL DEFAULT false,
  running    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  match_id          text NOT NULL REFERENCES matches(id),
  seq               int  NOT NULL,
  round             int  NOT NULL,
  innings           int  NOT NULL,
  over_no           int  NOT NULL,
  over_end          boolean NOT NULL,
  data              jsonb NOT NULL,
  commentary        text,
  commentary_source text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_over ON balls (match_id, round, innings, over_no);

CREATE TABLE IF NOT EXISTS predictions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches(id),
  round      int  NOT NULL,
  innings    int  NOT NULL,
  over_no    int  NOT NULL,
  user_id    uuid NOT NULL REFERENCES users(id),
  bucket     text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scored', 'void')),
  runs       int,
  points     int,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, round, innings, over_no, user_id)
);
CREATE INDEX IF NOT EXISTS predictions_open ON predictions (match_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS chat_messages (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, id DESC);

CREATE TABLE IF NOT EXISTS summaries (
  match_id text NOT NULL REFERENCES matches(id),
  round    int  NOT NULL,
  innings  int  NOT NULL,
  data     jsonb NOT NULL,
  PRIMARY KEY (match_id, round, innings)
);

CREATE TABLE IF NOT EXISTS results (
  match_id text NOT NULL REFERENCES matches(id),
  round    int  NOT NULL,
  result   text NOT NULL,
  PRIMARY KEY (match_id, round)
);

CREATE TABLE IF NOT EXISTS commentary_bank (
  key  text NOT NULL,
  line text NOT NULL,
  PRIMARY KEY (key, line)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   text PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches(id),
  data       jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS leases (
  name       text PRIMARY KEY,
  holder     text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

COMMIT;
`;
