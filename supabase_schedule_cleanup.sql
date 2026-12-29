-- Bật pg_cron trong Supabase Dashboard > Database > Extensions trước.
-- Chỉ xóa phiếu đã xác nhận sau đủ 7 ngày; pending/rejected không bị xóa.
create index if not exists pick_requests_approved_processed_at_idx
 on public.pick_requests(processed_at) where status='approved' and processed_at is not null;

do $$ begin
 if not exists(select 1 from pg_extension where extname='pg_cron') then
   raise exception 'Hãy bật extension pg_cron trong Supabase trước khi chạy file này.';
 end if;
end $$;
select cron.unschedule(jobid) from cron.job where jobname='delete-approved-pick-requests-after-7-days';
select cron.schedule('delete-approved-pick-requests-after-7-days','*/15 * * * *',
 $$delete from public.pick_requests where status='approved' and processed_at is not null and processed_at <= now() - interval '7 days'$$);
