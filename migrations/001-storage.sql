-- Mod Studio persistent workspace. This project has no credentials in migration files.
CREATE TABLE IF NOT EXISTS modstudio_items (
  id uuid PRIMARY KEY,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS modstudio_assets (
  id uuid PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('pending', 'ready')),
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS modstudio_asset_refs (
  item_id uuid NOT NULL REFERENCES modstudio_items(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES modstudio_assets(id) ON DELETE RESTRICT,
  is_public boolean NOT NULL DEFAULT false,
  PRIMARY KEY (item_id, asset_id)
);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS modstudio_asset_refs_visibility ON modstudio_asset_refs(asset_id, is_public);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS modstudio_asset_grants (
  grant_id text NOT NULL,
  asset_id uuid NOT NULL REFERENCES modstudio_assets(id) ON DELETE RESTRICT,
  expires_at timestamptz,
  message_id text,
  PRIMARY KEY (grant_id, asset_id)
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS modstudio_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS modstudio_audit (
  id bigserial PRIMARY KEY,
  action text NOT NULL,
  detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
