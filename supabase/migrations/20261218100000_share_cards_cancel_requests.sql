-- The pictures behind shared links: one small PNG per person per day, readable by anyone who has the link (that is the point of
-- sharing it). Only the API writes here.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('share-cards', 'share-cards', TRUE, 1048576, ARRAY['image/png'])
ON CONFLICT (id) DO NOTHING;

-- A sender can take a friend request back.
ALTER TABLE public.friend_requests DROP CONSTRAINT IF EXISTS friend_requests_status_check;
ALTER TABLE public.friend_requests ADD CONSTRAINT friend_requests_status_check CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED'));

NOTIFY pgrst, 'reload schema';
