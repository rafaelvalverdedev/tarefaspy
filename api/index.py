"""Backend do app de tarefas diárias (FastAPI + Supabase + Web Push)."""
import hmac
import json
import os
from datetime import datetime
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, field_validator

TZ = ZoneInfo(os.environ.get("APP_TZ", "America/Bahia"))
REMINDER_WINDOW_MIN = 90  # se o agendador falhar, ainda avisa até 90 min depois do horário

app = FastAPI(title="Tarefas do dia")

_sb = None


def db():
    """Cliente do Supabase criado só na primeira vez que for usado."""
    global _sb
    if _sb is None:
        from supabase import create_client

        _sb = create_client(
            os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"]
        )
    return _sb


# ----------------------------------------------------------------- utilidades
def now_local() -> datetime:
    return datetime.now(TZ)


def dow_of(d) -> int:
    """Dia da semana no nosso formato: 0=domingo ... 6=sábado."""
    return (d.weekday() + 1) % 7


def _check_token(header: Optional[str], expected: Optional[str]):
    if not expected:
        raise HTTPException(500, "Senha não configurada no servidor")
    token = (header or "").removeprefix("Bearer ").strip()
    if not hmac.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Não autorizado")


def require_user(authorization: Optional[str] = Header(None)):
    _check_token(authorization, os.environ.get("APP_TOKEN"))


def require_cron(authorization: Optional[str] = Header(None)):
    _check_token(authorization, os.environ.get("CRON_TOKEN"))


# --------------------------------------------------------------------- modelos
class TaskIn(BaseModel):
    title: str
    days_of_week: list[int] = [0, 1, 2, 3, 4, 5, 6]
    remind_time: Optional[str] = None  # "10:00"
    active: bool = True

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Informe o nome da tarefa")
        return v[:200]

    @field_validator("days_of_week")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        days = sorted(set(v))
        if not days or any(d < 0 or d > 6 for d in days):
            raise ValueError("Escolha pelo menos um dia da semana")
        return days

    @field_validator("remind_time")
    @classmethod
    def _time(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not v.strip():
            return None
        try:
            datetime.strptime(v.strip()[:5], "%H:%M")
        except ValueError:
            raise ValueError("Horário inválido (use HH:MM)")
        return v.strip()[:5]


class NoteIn(BaseModel):
    content: str


class SubscriptionIn(BaseModel):
    subscription: dict


class EndpointIn(BaseModel):
    endpoint: str


# ---------------------------------------------------------------------- config
@app.get("/api/config")
def config():
    return {"vapid_public_key": os.environ.get("VAPID_PUBLIC_KEY", "")}


# ------------------------------------------------------------------------ CRUD
@app.get("/api/tasks", dependencies=[Depends(require_user)])
def list_tasks():
    rows = db().table("tasks").select("*").execute().data
    rows.sort(key=lambda t: (t["remind_time"] is None, t["remind_time"] or "", t["title"]))
    return rows


@app.post("/api/tasks", dependencies=[Depends(require_user)])
def create_task(t: TaskIn):
    return db().table("tasks").insert(t.model_dump()).execute().data[0]


@app.put("/api/tasks/{task_id}", dependencies=[Depends(require_user)])
def update_task(task_id: str, t: TaskIn):
    data = db().table("tasks").update(t.model_dump()).eq("id", task_id).execute().data
    if not data:
        raise HTTPException(404, "Tarefa não encontrada")
    return data[0]


@app.delete("/api/tasks/{task_id}", dependencies=[Depends(require_user)])
def delete_task(task_id: str):
    db().table("tasks").delete().eq("id", task_id).execute()
    return {"ok": True}


# ------------------------------------------------------------------- tela Hoje
@app.get("/api/today", dependencies=[Depends(require_user)])
def today_view():
    d = now_local().date()
    tasks = (
        db()
        .table("tasks")
        .select("*")
        .eq("active", True)
        .contains("days_of_week", [dow_of(d)])
        .execute()
        .data
    )
    tasks.sort(key=lambda t: (t["remind_time"] is None, t["remind_time"] or "", t["title"]))
    done = {
        c["task_id"]
        for c in db().table("completions").select("task_id").eq("day", str(d)).execute().data
    }
    note = db().table("day_notes").select("content").eq("day", str(d)).execute().data
    for t in tasks:
        t["done"] = t["id"] in done
    return {"day": str(d), "tasks": tasks, "note": note[0]["content"] if note else ""}


@app.post("/api/tasks/{task_id}/toggle", dependencies=[Depends(require_user)])
def toggle(task_id: str):
    day = str(now_local().date())
    exists = (
        db()
        .table("completions")
        .select("task_id")
        .eq("task_id", task_id)
        .eq("day", day)
        .execute()
        .data
    )
    if exists:
        db().table("completions").delete().eq("task_id", task_id).eq("day", day).execute()
        return {"done": False}
    db().table("completions").upsert({"task_id": task_id, "day": day}).execute()
    return {"done": True}


@app.put("/api/today/note", dependencies=[Depends(require_user)])
def save_note(n: NoteIn):
    day = str(now_local().date())
    db().table("day_notes").upsert({"day": day, "content": n.content[:20000]}).execute()
    return {"ok": True}


@app.get("/api/notes", dependencies=[Depends(require_user)])
def list_notes():
    return (
        db()
        .table("day_notes")
        .select("*")
        .neq("content", "")
        .order("day", desc=True)
        .limit(60)
        .execute()
        .data
    )


# ------------------------------------------------------------------ Web Push
def _send_push(subscriptions: list[dict], payload: dict) -> int:
    from pywebpush import WebPushException, webpush

    sent = 0
    for s in subscriptions:
        try:
            webpush(
                subscription_info=s["subscription"],
                data=json.dumps(payload),
                vapid_private_key=os.environ["VAPID_PRIVATE_KEY"],
                vapid_claims={"sub": os.environ.get("VAPID_SUBJECT", "mailto:admin@example.com")},
            )
            sent += 1
        except WebPushException as e:
            status = getattr(getattr(e, "response", None), "status_code", None)
            if status in (404, 410):  # aparelho não existe mais
                db().table("push_subscriptions").delete().eq("endpoint", s["endpoint"]).execute()
        except Exception:
            pass
    return sent


@app.post("/api/push/subscribe", dependencies=[Depends(require_user)])
def push_subscribe(body: SubscriptionIn):
    endpoint = body.subscription.get("endpoint")
    if not endpoint:
        raise HTTPException(400, "Inscrição inválida")
    db().table("push_subscriptions").upsert(
        {"endpoint": endpoint, "subscription": body.subscription}
    ).execute()
    return {"ok": True}


@app.post("/api/push/unsubscribe", dependencies=[Depends(require_user)])
def push_unsubscribe(body: EndpointIn):
    db().table("push_subscriptions").delete().eq("endpoint", body.endpoint).execute()
    return {"ok": True}


@app.post("/api/push/test", dependencies=[Depends(require_user)])
def push_test():
    subs = db().table("push_subscriptions").select("*").execute().data
    if not subs:
        raise HTTPException(400, "Nenhum aparelho com lembretes ativados")
    sent = _send_push(
        subs, {"title": "Teste de lembrete", "body": "Está funcionando.", "tag": "teste", "url": "/"}
    )
    return {"sent": sent}


@app.get("/api/cron/send", dependencies=[Depends(require_cron)])
def cron_send():
    """Chamado a cada minuto por um agendador externo."""
    now = now_local()
    day = str(now.date())
    now_min = now.hour * 60 + now.minute

    tasks = (
        db()
        .table("tasks")
        .select("*")
        .eq("active", True)
        .contains("days_of_week", [dow_of(now.date())])
        .not_.is_("remind_time", "null")
        .execute()
        .data
    )

    def minutes(t: str) -> int:
        return int(t[:2]) * 60 + int(t[3:5])

    due = [t for t in tasks if 0 <= now_min - minutes(t["remind_time"]) <= REMINDER_WINDOW_MIN]
    if not due:
        return {"sent": 0, "tasks": 0}

    done = {
        c["task_id"]
        for c in db().table("completions").select("task_id").eq("day", day).execute().data
    }
    logged = {
        r["task_id"]
        for r in db().table("reminder_log").select("task_id").eq("day", day).execute().data
    }
    subs = db().table("push_subscriptions").select("*").execute().data

    total = 0
    count = 0
    for t in due:
        if t["id"] in done or t["id"] in logged:
            continue
        try:  # a chave primária impede enviar duas vezes no mesmo dia
            db().table("reminder_log").insert({"task_id": t["id"], "day": day}).execute()
        except Exception:
            continue
        count += 1
        total += _send_push(
            subs,
            {
                "title": t["title"],
                "body": f"Lembrete das {t['remind_time'][:5]}",
                "tag": t["id"],
                "url": "/",
            },
        )
    return {"sent": total, "tasks": count}


# ----------------------------------------------- só para testar no seu computador
if os.environ.get("LOCAL_DEV"):
    from fastapi.staticfiles import StaticFiles

    app.mount(
        "/",
        StaticFiles(directory=os.path.join(os.path.dirname(__file__), "..", "public"), html=True),
        name="static",
    )
