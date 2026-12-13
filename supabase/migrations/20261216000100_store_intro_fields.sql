-- Per-store storefront introduction copy.
-- Replaces the hard-coded "LOCAL FAVORITE · SINYI DISTRICT" eyebrow and tagline
-- on /store/[slug] with values each store maintains from the merchant profile page.
-- Both columns are optional; the storefront falls back to neutral generic copy.

alter table public.tenants
  add column if not exists area_label text,
  add column if not exists tagline text;

alter table public.tenants
  drop constraint if exists tenants_area_label_length,
  add constraint tenants_area_label_length
    check (area_label is null or char_length(area_label) between 1 and 30);

alter table public.tenants
  drop constraint if exists tenants_tagline_length,
  add constraint tenants_tagline_length
    check (tagline is null or char_length(tagline) between 1 and 120);

-- Explicit column grants keep these public storefront fields readable even when
-- table-wide SELECT on tenants is replaced with column-level grants elsewhere.
-- Row visibility is still decided by the existing tenants RLS policies.
grant select (area_label, tagline) on public.tenants to anon, authenticated;

-- Owners/managers may edit them through the existing tenants_manager_update_profile
-- RLS policy, alongside name/phone/address. Slug, status and ownership stay immutable.
grant update (area_label, tagline) on public.tenants to authenticated;
