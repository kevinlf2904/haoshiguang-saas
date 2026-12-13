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
-- The private schema is not in PostgREST's exposed schemas, so the functions
-- are no longer reachable over the REST API.
--
-- Rollback: ALTER FUNCTION private.<name>(...) SET SCHEMA public; for each one.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

alter function public.is_tenant_member(uuid) set schema private;
alter function public.has_tenant_role(uuid, public.member_role[]) set schema private;
alter function public.is_modifier_group_publicly_assigned(uuid, uuid) set schema private;

revoke all on function private.is_tenant_member(uuid) from public;
revoke all on function private.has_tenant_role(uuid, public.member_role[]) from public;
revoke all on function private.is_modifier_group_publicly_assigned(uuid, uuid) from public;

grant execute on function private.is_tenant_member(uuid) to anon, authenticated, service_role;
grant execute on function private.has_tenant_role(uuid, public.member_role[]) to anon, authenticated, service_role;
grant execute on function private.is_modifier_group_publicly_assigned(uuid, uuid) to anon, authenticated, service_role;
