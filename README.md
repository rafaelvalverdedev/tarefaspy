# Tarefas do dia (PWA)

Tarefas que se repetem por dia da semana, lembretes por notificação e anotações do dia.
Python (FastAPI) + Supabase + Vercel. Funciona no Android e no iPhone como app instalado.

Como o "reset diário" funciona: a tabela `completions` guarda uma linha por tarefa e por data.
Quando o dia vira, não existe linha para a nova data, então tudo volta a aparecer como pendente.
Nenhum job precisa zerar nada.

## 1. Supabase (banco)
1. Crie um projeto em https://supabase.com.
2. SQL Editor > New query > cole o conteúdo de `supabase/schema.sql` > Run.
3. Project Settings > API: copie a **Project URL** e a chave **service_role** (ou "secret").

https://rqgksudujgtydcyempcb.supabase.co
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJxZ2tzdWR1amd0eWRjeWVtcGNiIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5NjgxNzQ1MSwiZXhwIjoyMTEyMzkzNDUxfQ.WofT14fDtCOhOoU9an5NHJowP9WgaGNk06gj73f8YZ4

## 2. Chaves dos lembretes (VAPID)
```bash
pip install cryptography
python scripts/gen_vapid.py
```
Guarde as duas linhas que aparecerem (`VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`).

VAPID_PUBLIC_KEY=BHk7jN_bpAV0RDRzoq-B7NWUV263dNFfjBSvZywsv7zPJFxggoaLbrPcvnaTvDySz-BQjmxYfJDCPzCAWrBw6CI
VAPID_PRIVATE_KEY=90NPGQMlm-gpkcDhdZO8ih_tc-B4bmWtP5pVm1KbDZk


## 3. GitHub
```bash
cd tarefas
git init
git add .
git commit -m "Primeira versão"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/tarefas.git
git push -u origin main
```
(Crie antes um repositório vazio e **privado** no GitHub.)

## 4. Vercel
1. https://vercel.com > Add New > Project > importe o repositório.
2. Framework Preset: **Other**. Não precisa mudar build nem output.
3. Em Environment Variables, cadastre:

| Nome | Valor |
|---|---|
| `SUPABASE_URL` | Project URL do Supabase |
| `SUPABASE_SERVICE_KEY` | chave service_role |
| `APP_TOKEN` | a senha que você vai digitar no app |
| `CRON_TOKEN` | outra senha, usada só pelo agendador |
| `VAPID_PUBLIC_KEY` | gerada no passo 2 |
| `VAPID_PRIVATE_KEY` | gerada no passo 2 |
| `VAPID_SUBJECT` | `mailto:seu-email@exemplo.com` |
| `APP_TZ` | `America/Bahia` |

4. Deploy. Anote o endereço (ex.: `https://tarefas-xxxx.vercel.app`).

https://tarefaspy.vercel.app

## 5. Agendador (para os lembretes tocarem no horário)
O cron gratuito da Vercel roda só 1 vez por dia, então use o cron-job.org (grátis):
1. Crie conta em https://cron-job.org > Create cronjob.
2. URL: `https://SEU-APP.vercel.app/api/cron/send`
3. Schedule: every 1 minute.
4. Em Advanced > Headers, adicione: `Authorization` = `Bearer SEU_CRON_TOKEN`
5. Salve. A resposta deve ser `{"sent":0,"tasks":0}` quando não houver lembrete na hora.

## 6. Instalar no celular
**Android (Chrome):** abra o endereço > menu ⋮ > Instalar app. Depois, aba Tarefas > Ativar lembretes.

**iPhone (Safari, iOS 16.4 ou mais novo):** abra o endereço > Compartilhar > Adicionar à Tela de Início.
Abra o app **pelo ícone novo** > aba Tarefas > Ativar lembretes. No navegador normal o iPhone não permite lembretes.

Use "Enviar teste" para confirmar que a notificação chega.

## Testar no computador (opcional)
```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env     # preencha e depois: export $(grep -v '^#' .env | xargs)
LOCAL_DEV=1 uvicorn api.index:app --reload
```
Abra http://localhost:8000. Lembretes push só funcionam no endereço https do Vercel.

## Regras dos lembretes
- Cada tarefa avisa no máximo uma vez por dia, no horário que você definiu.
- Se você já marcou a tarefa como feita antes do horário, o aviso não é enviado.
- No dia seguinte tudo recomeça, independente do que foi feito antes.
- Se o agendador atrasar, o aviso ainda sai até 90 minutos depois do horário.
