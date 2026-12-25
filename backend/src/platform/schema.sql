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

-- A login event ID is a correlation reference only. No bearer token is persisted.
ALTER TABLE public.ct_events ADD COLUMN IF NOT EXISTS login_id bigint REFERENCES public.ct_events(id),
 ADD COLUMN IF NOT EXISTS actor_name text, ADD COLUMN IF NOT EXISTS actor_role text,
 ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'event', ADD COLUMN IF NOT EXISTS target text,
 ADD COLUMN IF NOT EXISTS changes jsonb;
UPDATE public.ct_events SET kind='login', actor_role='SUPER_ADMIN' WHERE action='Creator login' AND kind='event';
CREATE INDEX IF NOT EXISTS ct_by_login ON public.ct_events(login_id,id);
CREATE INDEX IF NOT EXISTS ct_by_time ON public.ct_events(created_at DESC);
CREATE INDEX IF NOT EXISTS ct_by_institution ON public.ct_events(college_id,id DESC);

CREATE OR REPLACE FUNCTION public.ct_record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  context_data jsonb := NULLIF(current_setting('codetrack.audit',true),'')::jsonb;
  prior jsonb := coalesce(to_jsonb(OLD),'{}'::jsonb);
  after_row jsonb := coalesce(to_jsonb(NEW),'{}'::jsonb);
  item jsonb := prior || after_row;
  delta jsonb := '{}';
  field text;
  campus int;
BEGIN
  IF context_data IS NULL THEN RETURN NULL; END IF;
  campus := CASE WHEN TG_TABLE_SCHEMA='public' THEN 1 ELSE split_part(TG_TABLE_SCHEMA,'_',2)::int END;
  FOREACH field IN ARRAY ARRAY['name','code','role','department_id','year_of_study','section',
    'roll_number','placement_status','leetcode_username','proctor_id','active','is_active',
    'full_name','designation','contest_type','contest_number','input_title','difficulty','resolved_slug'] LOOP
    IF prior->field IS DISTINCT FROM after_row->field THEN
      delta:=delta||jsonb_build_object(field,jsonb_build_array(prior->field,after_row->field));
    END IF;
  END LOOP;
  IF TG_OP='UPDATE' AND prior->'password_hash' IS DISTINCT FROM after_row->'password_hash' THEN
    delta:=delta||'{"password":["Hidden","Updated"]}'::jsonb;
  END IF;
  IF prior->'email' IS DISTINCT FROM after_row->'email' THEN
    delta:=delta||'{"email":["Hidden","Changed"]}'::jsonb;
  END IF;
  IF TG_OP='UPDATE' AND delta='{}'::jsonb THEN RETURN NULL; END IF;
  INSERT INTO public.ct_events(college_id,actor,actor_role,actor_name,login_id,action,target,changes,kind)
  VALUES(campus,context_data->>'actor',context_data->>'role',context_data->>'name',(context_data->>'login')::bigint,
    TG_ARGV[0]||CASE TG_OP WHEN 'UPDATE' THEN ' updated' WHEN 'DELETE' THEN ' removed' ELSE ' created' END,
    concat_ws(' · ',coalesce(item->>'name',item->>'full_name',item->>'input_title'),'#'||(item->>'id')),delta,'change');
  RETURN NULL;
END $$;
