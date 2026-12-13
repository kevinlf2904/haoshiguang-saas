-- Move the RLS helper functions out of the API-exposed public schema.
--
-- is_tenant_member, has_tenant_role and is_modifier_group_publicly_assigned are
-- SECURITY DEFINER helpers that RLS policies call. Living in public, PostgREST
-- also exposed them as /rest/v1/rpc/* endpoints, so anyone holding the anon key
-- could call them directly (Supabase security advisor lint 0028).
--
-- ALTER FUNCTION ... SET SCHEMA keeps each function's OID, so every policy that
-- calls them follows automatically; no policy needs to be recreated. anon and
-- authenticated keep EXECUTE because policies run with the caller's role and
-- the storefront's public policies call these helpers for anonymous visitors.
-- They get no USAGE on the schema: policies reference the functions by OID,
-- which needs EXECUTE only, so API roles cannot resolve private.* by name.
-- The private schema must stay out of PostgREST's exposed schemas.
--
-- Rollback (re-exposes the three RPC endpoints and the advisor warnings):
--   alter function private.is_tenant_member(uuid) set schema public;
--   alter function private.has_tenant_role(uuid, public.member_role[]) set schema public;
--   alter function private.is_modifier_group_publicly_assigned(uuid, uuid) set schema public;
--   drop schema private;  -- only once it is empty

-- Fails if a private schema already exists, so an unknown owner or existing
-- grants cannot slip in unnoticed.
create schema private;
revoke all on schema private from public;

-- Note: per-schema default privileges can only add grants, so new functions
-- here still get PUBLIC EXECUTE by default; revoke it explicitly (see README).
-- API roles have no USAGE on this schema either way.

alter function public.is_tenant_member(uuid) set schema private;
alter function public.has_tenant_role(uuid, public.member_role[]) set schema private;
alter function public.is_modifier_group_publicly_assigned(uuid, uuid) set schema private;

revoke all on function private.is_tenant_member(uuid) from public;
revoke all on function private.has_tenant_role(uuid, public.member_role[]) from public;
revoke all on function private.is_modifier_group_publicly_assigned(uuid, uuid) from public;

grant execute on function private.is_tenant_member(uuid) to anon, authenticated;
grant execute on function private.has_tenant_role(uuid, public.member_role[]) to anon, authenticated;
grant execute on function private.is_modifier_group_publicly_assigned(uuid, uuid) to anon, authenticated;
