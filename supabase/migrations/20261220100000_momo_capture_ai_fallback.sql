-- Marks captures that were read by the AI second look (a message the rules rejected but that still looked like a payment).
ALTER TABLE momo_captures ADD COLUMN IF NOT EXISTS read_by TEXT NOT NULL DEFAULT 'RULES' CHECK (read_by IN ('RULES', 'AI'));
