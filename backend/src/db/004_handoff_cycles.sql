BEGIN;

CREATE TABLE IF NOT EXISTS handoff_cycles (
  tunnel_id UUID NOT NULL REFERENCES tunnels(id),
  cycle_code TEXT NOT NULL,
  chainage_m INTEGER NOT NULL CHECK (chainage_m >= 0),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('demo', 'field')),
  source_label TEXT NOT NULL,
  events JSONB NOT NULL CHECK (jsonb_typeof(events) = 'array'),
  PRIMARY KEY (tunnel_id, source_kind, cycle_code)
);
CREATE INDEX IF NOT EXISTS idx_handoff_cycles_station ON handoff_cycles(tunnel_id, source_kind, chainage_m);

INSERT INTO handoff_cycles (tunnel_id, cycle_code, chainage_m, source_kind, source_label, events)
SELECT t.id, 'DEMO-YK4000-01', 4000, 'demo', '平台构造的同循环演练记录',
  '[
    {"kind":"blast","minute":0,"station":4000,"referenceId":"DEMO-SECTION-01"},
    {"kind":"fan-start","minute":3,"station":3988,"referenceId":"DEMO-FAN-01"},
    {"kind":"sampling","minute":18,"station":3995,"referenceId":"DEMO-POINT-01"},
    {"kind":"handoff","minute":25,"station":4000,"referenceId":"DEMO-HANDOFF-01"}
  ]'::jsonb
FROM tunnels t JOIN projects p ON p.id = t.project_id
WHERE p.code = 'Layue' AND t.code = 'main_tunnel'
ON CONFLICT (tunnel_id, source_kind, cycle_code) DO NOTHING;

COMMIT;
