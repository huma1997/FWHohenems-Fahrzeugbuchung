CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_sign TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  model TEXT NOT NULL,
  license_plate TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  requested_by TEXT NOT NULL CHECK (char_length(requested_by) BETWEEN 1 AND 100),
  purpose TEXT NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 240),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_at > start_at),
  CONSTRAINT no_overlapping_vehicle_bookings
    EXCLUDE USING gist (
      vehicle_id WITH =,
      tstzrange(start_at, end_at, '[)') WITH &&
    ) WHERE (status = 'approved')
);

INSERT INTO vehicles (call_sign, name, category, model, license_plate, sort_order)
VALUES
  ('KDOF', 'Kommandofunkfahrzeug', 'Einsatzleitung', 'Mercedes-Benz Vito', 'DO-101K', 1),
  ('TLF', 'Tanklöschfahrzeug', 'Brandbekämpfung', 'Mercedes-Benz 1529', 'DO-102T', 2),
  ('RLF', 'Rüstlöschfahrzeug', 'Technische Hilfe', 'Mercedes-Benz Atego 1730 AF', 'DO-103R', 3),
  ('RFC', 'Rüstfahrzeug Container', 'Technische Hilfe', 'Mercedes-Benz Atego 1731 AF', 'DO-103R', 4),
  ('DLK', 'Drehleiter mit Korb', 'Brandbekämpfung', 'Mercedes Atego 1631 AF', 'DO-103R', 5),
  ('LF1', 'Löschfahrzeug', 'Brandbekämpfung', 'Mercedes-Benz 1124 AF', 'DO-103R', 7),
  ('LF2', 'Löschfahrzeug', 'Brandbekämpfung', 'Mercedes-Benz 1325', 'DO-103R', 8),
  ('VF1', 'Versorgungsfahrzeug', 'Technische Hilfe', 'Mercedes Sprinter 515', 'DO-103R', 9),
  ('VF2', 'Versorgungsfahrzeug', 'Technische Hilfe', 'Mercedes-Benz Atego', 'DO-103R', 10),
  ('MTF1', 'Mannschaftstransporter', 'Transport', 'Mecedes-Benz Sprinter 316', 'DO-104M', 11),
  ('MTF2', 'Mannschaftstransporter', 'Transport', 'Mercedes-Benz Viano', 'DO-104M', 12)
ON CONFLICT (call_sign) DO NOTHING;