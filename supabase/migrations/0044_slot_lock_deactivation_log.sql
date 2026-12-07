-- Nhật ký gỡ khoá: ai gỡ, lúc nào, vì sao.
--
-- Trước đây gỡ khoá chỉ đặt active=false hoặc effective_to, không để lại dấu
-- vết nào ngoài created_by của người tạo. Ba cột nullable, không chuyển dữ
-- liệu: khoá cũ (và khoá chưa gỡ) để null. RLS không đổi: slot_locks_admin_write
-- vẫn là cửa duy nhất để ghi, nên chỉ admin ghi được các cột này.
alter table slot_locks
  add column if not exists deactivated_by uuid references auth.users(id) on delete set null,
  add column if not exists deactivated_at timestamptz,
  add column if not exists deactivate_reason text;

alter table slot_locks
  add constraint slot_locks_deactivate_reason_len
    check (deactivate_reason is null or char_length(btrim(deactivate_reason)) between 1 and 300);
