CREATE TABLE IF NOT EXISTS public.ct_colleges(
 id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, email text UNIQUE,
 phone text, address text, website text, representative text, designation text, estimate int, logo text,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','enabled','cancelled','suspended','archived')),
 legacy boolean NOT NULL DEFAULT false, verified boolean DEFAULT false,
 plan text NOT NULL, subscription_id uuid UNIQUE DEFAULT gen_random_uuid(), start_at timestamptz,
 expires_at timestamptz, renewed_at timestamptz, cancel_request text, version int DEFAULT 1,
 created_at timestamptz DEFAULT now(), last_seen timestamptz, logins int DEFAULT 0,
 CHECK(legacy=false OR id=1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ct_college_names ON public.ct_colleges(lower(name));
INSERT INTO public.ct_colleges(code,name,legacy,verified,state,plan)
 SELECT 'C0001','Original college',true,true,'enabled','Legacy' WHERE NOT EXISTS(SELECT 1 FROM public.ct_colleges);
CREATE TABLE IF NOT EXISTS public.ct_creators(
 slot int PRIMARY KEY CHECK(slot BETWEEN 1 AND 3), email text UNIQUE NOT NULL, name text NOT NULL,
 password_hash text, setup_hash text, until_at timestamptz, version int DEFAULT 1
);
CREATE TABLE IF NOT EXISTS public.ct_orders(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), college_id int NOT NULL REFERENCES public.ct_colleges,
 plan text NOT NULL, amount int NOT NULL CHECK(amount>0), days int NOT NULL CHECK(days>0),
 status text DEFAULT 'pending' CHECK(status IN ('pending','paid','failed','void')),
 link_id text UNIQUE,url text, payment_id text UNIQUE, confirmed_at timestamptz, ends_at timestamptz,
 created_at timestamptz DEFAULT now(), mode text NOT NULL DEFAULT 'test'
);
CREATE UNIQUE INDEX IF NOT EXISTS ct_open ON public.ct_orders(college_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS public.ct_events(
 id bigserial PRIMARY KEY, college_id int REFERENCES public.ct_colleges, actor text NOT NULL,
 action text NOT NULL, reason text, created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.ct_mail(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),college_id int NOT NULL REFERENCES public.ct_colleges,
 recipient text NOT NULL, subject text NOT NULL, body text NOT NULL, purpose text,
 dedup text UNIQUE NOT NULL, created_at timestamptz DEFAULT now(), used_at timestamptz, sent_at timestamptz,
 next_at timestamptz DEFAULT now(), attempts int DEFAULT 0
);
