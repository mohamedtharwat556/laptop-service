-- Real hardware readings taken with HWiNFO on the technician's machine.
-- All columns are optional: a request saved without a hardware report keeps NULLs.
ALTER TABLE requests
ADD COLUMN IF NOT EXISTS battery_wear_pct INTEGER,
ADD COLUMN IF NOT EXISTS disk_health VARCHAR(20),
ADD COLUMN IF NOT EXISTS disk_temp_c INTEGER,
ADD COLUMN IF NOT EXISTS cpu_model TEXT,
ADD COLUMN IF NOT EXISTS ram_type VARCHAR(20),
ADD COLUMN IF NOT EXISTS ram_speed_mhz INTEGER,
ADD COLUMN IF NOT EXISTS motherboard_model TEXT,
ADD COLUMN IF NOT EXISTS gpu_model TEXT,
ADD COLUMN IF NOT EXISTS cpu_temp_c INTEGER;

COMMENT ON COLUMN requests.battery_wear_pct IS 'Battery wear percentage from HWiNFO';
COMMENT ON COLUMN requests.disk_health IS 'Disk S.M.A.R.T. verdict: good, warning or bad';
COMMENT ON COLUMN requests.disk_temp_c IS 'Disk temperature in Celsius';
COMMENT ON COLUMN requests.cpu_temp_c IS 'CPU temperature in Celsius';
