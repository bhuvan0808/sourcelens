-- Real deletion (CLAUDE.md invariant 14; IMPLEMENTATION.md 9.2, 9.3; never-cut list).
-- A signed upload URL stays valid for two hours and cannot be revoked. Without this guard, a link
-- issued before a deletion (or an upload still in flight) could store a file under the deleted
-- document's or account's folder after the purge had listed and emptied it, and nothing would ever
-- remove that file. Storage writes every upload as a row of storage.objects, so the rule lives
-- there: an object in the private `documents` bucket is accepted only
--   * under samples/ (the shared sample sources, written by the seed script), or
--   * at <owner id>/<document id>/<file>, while that document exists, belongs to that owner and
--     is active, and the path is not that of a version whose file was already replaced or purged.
-- From the moment start_document_deletion or start_account_deletion commits, uploads for those
-- documents are refused; after the purge the rows are gone and they stay refused.
create or replace function public.guard_document_upload()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parts text[];
  uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if new.bucket_id is distinct from 'documents' then
    return new;
  end if;
  parts := string_to_array(new.name, '/');
  if array_length(parts, 1) = 2 and parts[1] = 'samples' then
    return new;
  end if;
  if array_length(parts, 1) = 3
     and parts[1] ~ uuid_re
     and parts[2] ~ uuid_re
     and exists (
       select 1
         from public.documents d
        where d.id = parts[2]::uuid
          and d.owner_id = parts[1]::uuid
          and d.status = 'active'
     )
     and not exists (
       select 1
         from public.document_versions v
        where v.object_path = new.name
          and v.status in ('superseded', 'purged')
     )
  then
    return new;
  end if;
  raise exception 'upload refused: no active document for this path'
    using errcode = '42501';
end;
$$;

revoke all on function public.guard_document_upload() from public, anon, authenticated;

drop trigger if exists guard_document_upload on storage.objects;
create trigger guard_document_upload
  before insert on storage.objects
  for each row execute function public.guard_document_upload();
