-- Sources other than uploaded PDFs, and folders.
--
-- Every document is still stored and read as a PDF. A document made from a Word file, a web page,
-- pasted text or a video transcript is laid out as a PDF by the API, so extraction, citations,
-- highlights and deletion work the same way for every source. `source_kind` says where the PDF
-- came from; `source_url` keeps the address of a web page or video (public addresses only).
--
-- Folders group a user's documents. Like every other table, a signed-in client can only select
-- its own rows; the API writes through the secret-key client with an owner filter.

alter table public.documents
  add column source_kind text not null default 'pdf'
    constraint documents_source_kind_chk check (
      source_kind in ('pdf', 'docx', 'pptx', 'text', 'markdown', 'html', 'csv', 'web', 'youtube')),
  add column source_url text
    constraint documents_source_url_chk check (
      source_url is null or (char_length(source_url) <= 2048 and source_url ~ '^https?://')),
  add column folder_id uuid;

create table public.folders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null constraint folders_name_chk check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create unique index folders_owner_name_key on public.folders (owner_id, lower(btrim(name)));

-- A document can only be filed in a folder of the same owner. Deleting a folder leaves its
-- documents unfiled (only folder_id is cleared; owner_id is not nullable).
alter table public.documents
  add constraint documents_folder_fk foreign key (folder_id, owner_id)
    references public.folders (id, owner_id) on delete set null (folder_id);
create index documents_folder_idx on public.documents (folder_id) where folder_id is not null;

alter table public.folders enable row level security;
create policy folders_owner_select on public.folders
  for select to authenticated using (owner_id = (select auth.uid()));

revoke all on public.folders from anon, authenticated;
grant select on public.folders to authenticated;
grant all on public.folders to service_role;
