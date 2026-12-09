-- Cole este arquivo inteiro no SQL Editor do Supabase e clique em Run.

create extension if not exists pgcrypto;

-- Tarefas (o "modelo" que se repete toda semana)
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  days_of_week int[] not null default '{0,1,2,3,4,5,6}', -- 0=dom ... 6=sáb
  remind_time time,                                       -- ex.: 10:00 (opcional)
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Uma linha = "esta tarefa foi feita neste dia".
-- Quando o dia vira, não existe linha nova, então a tarefa volta a ficar pendente.
create table if not exists completions (
  task_id uuid not null references tasks(id) on delete cascade,
  day date not null,
  primary key (task_id, day)
);

-- Anotação do dia (uma por data)
create table if not exists day_notes (
  day date primary key,
  content text not null default ''
);

-- Aparelhos que aceitaram receber lembretes
create table if not exists push_subscriptions (
  endpoint text primary key,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

-- Registro de lembretes já enviados (evita duplicar no mesmo dia)
create table if not exists reminder_log (
  task_id uuid not null references tasks(id) on delete cascade,
  day date not null,
  sent_at timestamptz not null default now(),
  primary key (task_id, day)
);

-- Segurança: ninguém acessa direto pelo navegador; só o backend (service key).
alter table tasks enable row level security;
alter table completions enable row level security;
alter table day_notes enable row level security;
alter table push_subscriptions enable row level security;
alter table reminder_log enable row level security;
