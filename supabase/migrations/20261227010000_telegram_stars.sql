-- Telegram Stars: libro auditable e idempotente. No aplicar sin revisión.
create table if not exists public.telegram_star_payments (
  telegram_payment_charge_id text primary key,
  provider_payment_charge_id text,
  telegram_user_id bigint not null,
  offer_id text not null check (offer_id in ('credits','premium')),
  total_xtr integer not null check (total_xtr > 0),
  credits_granted integer not null default 0 check (credits_granted >= 0),
  premium_days_granted integer not null default 0 check (premium_days_granted >= 0),
  status text not null default 'paid' check (status in ('paid','refunded')),
  created_at timestamptz not null default now(),
  refunded_at timestamptz
);
create table if not exists public.telegram_credit_balances (
  telegram_user_id bigint primary key,
  credits bigint not null default 0 check (credits >= 0),
  premium_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.telegram_star_payments enable row level security;
alter table public.telegram_credit_balances enable row level security;
revoke all on public.telegram_star_payments, public.telegram_credit_balances from anon, authenticated;
grant all on public.telegram_star_payments, public.telegram_credit_balances to service_role;
create or replace function public.grant_telegram_star_payment(
  p_charge_id text, p_provider_charge_id text, p_telegram_user_id bigint,
  p_offer_id text, p_total_xtr integer, p_credits integer, p_premium_days integer
) returns boolean language plpgsql security definer set search_path = public as $$
declare inserted boolean;
begin
  insert into public.telegram_star_payments(telegram_payment_charge_id,provider_payment_charge_id,telegram_user_id,offer_id,total_xtr,credits_granted,premium_days_granted)
  values(p_charge_id,p_provider_charge_id,p_telegram_user_id,p_offer_id,p_total_xtr,p_credits,p_premium_days)
  on conflict (telegram_payment_charge_id) do nothing;
  inserted := found;
  if inserted then
    insert into public.telegram_credit_balances(telegram_user_id,credits,premium_until)
    values(p_telegram_user_id,p_credits,case when p_premium_days>0 then now()+make_interval(days=>p_premium_days) end)
    on conflict (telegram_user_id) do update set
      credits=public.telegram_credit_balances.credits+excluded.credits,
      premium_until=case when p_premium_days>0 then greatest(coalesce(public.telegram_credit_balances.premium_until,now()),now())+make_interval(days=>p_premium_days) else public.telegram_credit_balances.premium_until end,
      updated_at=now();
  end if;
  return inserted;
end $$;
revoke all on function public.grant_telegram_star_payment(text,text,bigint,text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.grant_telegram_star_payment(text,text,bigint,text,integer,integer,integer) to service_role;
