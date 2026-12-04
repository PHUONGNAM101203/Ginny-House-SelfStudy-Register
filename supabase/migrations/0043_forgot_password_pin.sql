-- Quên mật khẩu bằng mã PIN 6 số (item 205).
--
-- Mọi thứ ở đây CHỈ server (service_role) chạm được. Không có chính sách RLS
-- nào, không có quyền cho anon/authenticated: trình duyệt không bao giờ đọc
-- hay ghi được các bảng này, kể cả mã băm PIN. Luồng quên mật khẩu đi qua
-- server action dùng service role, nên không cần mở hàm nào cho anon.
--
-- Chạy lại được (IF NOT EXISTS / CREATE OR REPLACE), không sửa migration cũ.

-- 1. Mã PIN đã băm (scrypt, băm ở server). Không bao giờ lưu PIN thô.
create table if not exists pin_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Mỗi lần thử PIN/mật khẩu hiện tại, dùng để giới hạn 5 lần sai / 15 phút
--    theo email + IP. Chỉ lưu email đã chuẩn hoá và IP, không lưu PIN.
create table if not exists pin_attempts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ip text not null,
  succeeded boolean not null default false,
  -- 'verify' = thử PIN/mật khẩu (bước 2, đổi PIN); 'start' = mỗi lần nhập email ở bước 1.
  kind text not null default 'verify',
  created_at timestamptz not null default now()
);
alter table pin_attempts add column if not exists kind text not null default 'verify';
create index if not exists pin_attempts_ip_created_idx on pin_attempts (ip, created_at desc);
create index if not exists pin_attempts_email_ip_created_idx
  on pin_attempts (email, ip, created_at desc);
create index if not exists pin_attempts_email_created_idx
  on pin_attempts (email, created_at desc);

-- 3. Nhật ký sự kiện bảo mật. Không có cột nào chứa PIN.
create table if not exists auth_security_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in (
    'pin_set', 'pin_changed', 'pin_reset_by_admin',
    'password_reset', 'password_reset_by_admin', 'locked_out'
  )),
  user_id uuid references auth.users(id) on delete set null,
  email text,
  actor_id uuid references auth.users(id) on delete set null,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists auth_security_events_created_idx
  on auth_security_events (created_at desc);

alter table pin_credentials enable row level security;
alter table pin_attempts enable row level security;
alter table auth_security_events enable row level security;

-- Supabase tự cấp quyền mặc định cho anon/authenticated trên bảng mới: gỡ hết.
revoke all on pin_credentials, pin_attempts, auth_security_events from public, anon, authenticated;
grant select, insert, update, delete on pin_credentials to service_role;
grant select, insert, update, delete on pin_attempts to service_role;
grant select, insert, update, delete on auth_security_events to service_role;

-- 4. Tra user theo email. auth.users không nằm trong schema public nên
--    PostgREST không với tới; hàm này là đường duy nhất, và chỉ service_role
--    được gọi (hàm mới mặc định cho PUBLIC execute, phải thu lại tường minh).
create or replace function find_auth_user_id_by_email(p_email text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(btrim(p_email)) limit 1;
$$;

revoke execute on function find_auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function find_auth_user_id_by_email(text) to service_role;
