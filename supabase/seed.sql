-- Local development seed (loaded by `supabase db reset`). Never run against a hosted project.
-- Users (all with local-only password "storybook-local"):
--   staff@storybook.test        staff
--   organiser@storybook.test    organiser of the demo project
--   asha@storybook.test         contributor
--   ravi@storybook.test         contributor
--   staff2@storybook.test       staff (a second one, so parallel e2e tests do not share sign-in codes)

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new
)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
       extensions.crypt('storybook-local', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('display_name', u.name), now(), now(), '', '', '', ''
from (values
  ('00000000-0000-0000-0000-0000000000f0'::uuid, 'staff@storybook.test', 'Studio Staff'),
  ('00000000-0000-0000-0000-0000000000f1'::uuid, 'staff2@storybook.test', 'Studio Staff Two'),
  ('00000000-0000-0000-0000-0000000000a1'::uuid, 'organiser@storybook.test', 'Meera (organiser)'),
  ('00000000-0000-0000-0000-0000000000b1'::uuid, 'asha@storybook.test', 'Asha'),
  ('00000000-0000-0000-0000-0000000000b2'::uuid, 'ravi@storybook.test', 'Ravi')
) as u(id, email, name);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now()
from auth.users u;

-- profiles rows come from the on_auth_user_created trigger
update public.profiles set adult_attested_at = now();
update public.profiles set is_staff = true where id in ('00000000-0000-0000-0000-0000000000f0', '00000000-0000-0000-0000-0000000000f1');

insert into public.projects (id, owner_id, title, occasion, intended_reader, group_name, period_text, status)
values ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1',
        'Hostel Block C, 2019–2023', 'Graduation', 'All of us, in twenty years',
        'Block C friends', '2019–2023', 'COLLECTING');

insert into public.project_members (project_id, user_id, role) values
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'organiser'),
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'contributor'),
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b2', 'contributor');
