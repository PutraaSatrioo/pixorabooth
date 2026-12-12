-- =============================================================================
-- Pixora Global API Config Table (Supabase SQL Editor -> Run 1x)
-- Menyimpan semua konfigurasi API AI (Qwen Lab, Bonsai 4B, Qwen Colab) & Drive
-- agar perubahan dari Dashboard Admin langsung aktif global untuk semua user.
-- =============================================================================

create table if not exists public.pixora_config (
  id text primary key,
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Trigger otomatis update timestamp setiap kali admin menyimpan konfigurasi
create or replace function public.set_pixora_config_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_pixora_config_updated_at on public.pixora_config;
create trigger trg_pixora_config_updated_at
before update on public.pixora_config
for each row execute function public.set_pixora_config_updated_at();

-- Row Level Security (jika Vercel memakai SUPABASE_ANON_KEY)
alter table public.pixora_config enable row level security;

drop policy if exists "pixora_config_read_write" on public.pixora_config;
create policy "pixora_config_read_write"
  on public.pixora_config
  for all
  using (true)
  with check (true);

-- Seed data awal untuk semua API Pixora (AI + Google Drive + Musik)
insert into public.pixora_config (id, config)
values (
  'colab_api',
  jsonb_build_object(
    'BIFROST_API_URL',        'https://bifrost.hcm-lab.id/v1/chat/completions',
    'IMAGE_API_KEY',          'sk-bf-85f48e2f-b6c4-4bac-9f4d-5fe8feb36ffd',
    'QWEN_BIFROST_MODEL',     'vllm/Qwen/Qwen-Image-2.1',
    'BONSAI_IMAGE_MODEL',     'vllm-omni/prism-ml/bonsai-image-ternary-4B-unpacked',
    'IMAGE_API_URL',          'https://headers-headline-civil-file.trycloudflare.com/v1/chat/completions',
    'IMAGE_HEALTH_URL',       'https://headers-headline-civil-file.trycloudflare.com/health',
    'COLAB_IMAGE_MODEL',      'addlabsviral/Qwen-Image-2.1-Turbo-4bit',
    'GAS_WEBHOOK_URL',        'https://script.google.com/macros/s/AKfycbxZplDLZKWz9I0Feq4STTjzMzKOBGS58v-nIUxrr4FjsFNFgsZHDaiWCGZb5TPaOg_f/exec',
    'MUSIC_GDRIVE_FOLDER_ID', '1pN_-aXD6dcwwu6l4_9nfEEkZ3iaX-ZQC',
    'BONSAI_API_STEPS',       '4',
    'IMAGE_API_MODE',         'grid',
    'IMAGE_API_GRID_WIDTH',   '1152',
    'IMAGE_API_GRID_HEIGHT',  '768'
  )
)
on conflict (id) do update
set config = excluded.config,
    updated_at = now();

-- Cek hasil data yang tersimpan:
select id, config, updated_at from public.pixora_config where id = 'colab_api';
