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

-- 5. Lấy "một lượt thử" NGUYÊN TỬ. Đếm và ghi nằm trong cùng một giao dịch, giữ
--    khoá advisory theo email rồi theo IP (luôn đúng thứ tự này nên không kẹt
--    khoá chéo). Gọi TRƯỚC khi so PIN: 50 request song song chỉ có đúng số lượt
--    được phép lọt qua, phần còn lại bị chặn mà không được so PIN.
--    p_kind 'start' = bước 1 (nhập email): mọi lần gọi đều tính, 5/email, 5/IP.
--    p_kind 'verify' = thử PIN / mật khẩu hiện tại: chỉ tính lượt chưa thành
--    công (server đánh dấu succeeded sau khi đúng), 5/email+IP, 15/email, 10/IP.
--    Cửa sổ 15 phút; bị chặn thì không ghi thêm nên không kéo dài khoá.
--    Hằng số phải khớp lib/pin/rate-limit.ts (LIMITS).
create or replace function pin_take_attempt(p_kind text, p_email text, p_ip text)
returns table (allowed boolean, retry_after_ms bigint, attempt_id uuid, hit_limit boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  c_window constant interval := interval '15 minutes';
  c_inf constant int := 2147483647;
  v_now timestamptz := clock_timestamp();
  v_max_email_ip int; v_max_email int; v_max_ip int;
  v_n_email_ip int; v_n_email int; v_n_ip int;
  v_last_email_ip timestamptz; v_last_email timestamptz; v_last_ip timestamptz;
  v_retry bigint := 0;
  v_id uuid;
begin
  if p_kind = 'start' then
    v_max_email_ip := c_inf; v_max_email := 5; v_max_ip := 5;
  elsif p_kind = 'verify' then
    v_max_email_ip := 5; v_max_email := 15; v_max_ip := 10;
  else
    raise exception 'pin_take_attempt: kind không hợp lệ';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pin:email:' || p_email, 0));
  perform pg_advisory_xact_lock(hashtextextended('pin:ip:' || p_ip, 0));

  delete from public.pin_attempts where created_at < v_now - interval '1 day';

  select count(*), max(created_at) into v_n_email_ip, v_last_email_ip
    from public.pin_attempts
   where kind = p_kind and not succeeded and email = p_email and ip = p_ip and created_at > v_now - c_window;
  select count(*), max(created_at) into v_n_email, v_last_email
    from public.pin_attempts
   where kind = p_kind and not succeeded and email = p_email and created_at > v_now - c_window;
  select count(*), max(created_at) into v_n_ip, v_last_ip
    from public.pin_attempts
   where kind = p_kind and not succeeded and ip = p_ip and created_at > v_now - c_window;

  if v_n_email_ip >= v_max_email_ip then
    v_retry := greatest(v_retry, (extract(epoch from (v_last_email_ip + c_window - v_now)) * 1000)::bigint);
  end if;
  if v_n_email >= v_max_email then
    v_retry := greatest(v_retry, (extract(epoch from (v_last_email + c_window - v_now)) * 1000)::bigint);
  end if;
  if v_n_ip >= v_max_ip then
    v_retry := greatest(v_retry, (extract(epoch from (v_last_ip + c_window - v_now)) * 1000)::bigint);
  end if;
  if v_retry > 0 then
    return query select false, v_retry, null::uuid, false;
    return;
  end if;

  insert into public.pin_attempts (email, ip, succeeded, kind, created_at)
  values (p_email, p_ip, false, p_kind, clock_timestamp())
  returning id into v_id;

  return query select true, 0::bigint, v_id,
    (v_n_email_ip + 1 = v_max_email_ip or v_n_email + 1 = v_max_email or v_n_ip + 1 = v_max_ip);
end;
$$;

revoke execute on function pin_take_attempt(text, text, text) from public, anon, authenticated;
grant execute on function pin_take_attempt(text, text, text) to service_role;

-- 6. Thu hồi mọi phiên đăng nhập của một user (xoá auth.sessions, refresh token
--    đi theo do ON DELETE CASCADE). Gọi sau khi đặt lại mật khẩu.
create or replace function revoke_user_sessions(p_user_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from auth.sessions where user_id = p_user_id;
$$;

revoke execute on function revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function revoke_user_sessions(uuid) to service_role;
