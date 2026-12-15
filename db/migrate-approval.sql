BEGIN;

ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_license_plate_key;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS no_overlapping_vehicle_bookings;
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
UPDATE bookings SET status = 'approved' WHERE status = 'confirmed';
ALTER TABLE bookings ALTER COLUMN status SET DEFAULT 'requested';
ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled'));
ALTER TABLE bookings
  ADD CONSTRAINT no_overlapping_vehicle_bookings
  EXCLUDE USING gist (
    vehicle_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (status = 'approved');

COMMIT;