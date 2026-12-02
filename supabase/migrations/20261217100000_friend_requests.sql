-- Friend requests sent from the leaderboard. Accepting one makes an ordinary Friend connection (couples / couple_members), where nothing
-- about anyone's money is shared until they choose to.
CREATE TABLE IF NOT EXISTS public.friend_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_user UUID NOT NULL,
    to_user UUID NOT NULL,
    -- The sender's workspace when they asked: the connection is made with it.
    from_org UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    CHECK (from_user <> to_user),
    UNIQUE (from_user, to_user)
);
CREATE INDEX IF NOT EXISTS friend_requests_to_idx ON public.friend_requests (to_user) WHERE status = 'PENDING';
ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
