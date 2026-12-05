"""
Sincroniza os dados do Garmin Connect para o app Minha Balança.

Baixa os últimos dias (passos, sono, FC de repouso, VFC, estresse, Body Battery,
VO2 máx., prontidão e atividades) e grava um arquivo garmin-sync.json. Depois é
só abrir o app → Saúde → "Escolher arquivo do Garmin" e selecionar esse arquivo.

Usa a biblioteca não oficial python-garminconnect (o Garmin não oferece API
para uso pessoal). Sua senha vai só para o login do próprio Garmin; o script
guarda um token em ~/.garminconnect para não pedir a senha de novo.

Instalação (Python 3.12 ou mais novo):
    pip install --upgrade garminconnect curl_cffi

Uso:
    python tools/garmin_sync.py                 # últimos 30 dias
    python tools/garmin_sync.py --days 365      # último ano
    python tools/garmin_sync.py --out "G:/Meu Drive/garmin-sync.json"

Dica: salvando direto numa pasta do Google Drive/OneDrive, o arquivo aparece no
celular e é só importar.
"""

import argparse
import json
import os
import sys
import time
from datetime import date, datetime, timedelta
from getpass import getpass
from pathlib import Path

try:
    from garminconnect import Garmin
except ImportError:
    sys.exit("Instale a biblioteca antes:  pip install --upgrade garminconnect curl_cffi")

TOKENS = os.path.expanduser(os.getenv("GARMINTOKENS", "~/.garminconnect"))


def login() -> Garmin:
    # 1) Tenta com o token salvo (não pede senha).
    if Path(TOKENS, "garmin_tokens.json").exists():
        try:
            client = Garmin()
            client.login(TOKENS)
            return client
        except Exception as e:  # token vencido ou recusado: faz login de novo
            print(f"Token salvo não funcionou ({e}). Fazendo login de novo.")
    # 2) Login com e-mail e senha (e código MFA, se a conta tiver).
    email = os.getenv("GARMIN_EMAIL") or input("E-mail do Garmin: ").strip()
    password = getpass("Senha do Garmin (não aparece ao digitar): ")
    client = Garmin(email, password, prompt_mfa=lambda: input("Código MFA: ").strip())
    client.login(TOKENS)
    print(f"Login feito. Token guardado em {TOKENS}")
    return client


def call(fn, *args):
    """Chama a API sem derrubar o script se um dado faltar."""
    try:
        return fn(*args)
    except Exception as e:
        print(f"  aviso: {fn.__name__}{args} falhou: {e}")
        return None


def main():
    ap = argparse.ArgumentParser(description="Exporta dados do Garmin Connect para o app Minha Balança.")
    ap.add_argument("--days", type=int, default=30, help="quantos dias para trás (padrão 30)")
    ap.add_argument("--out", default="garmin-sync.json", help="arquivo de saída (padrão garmin-sync.json)")
    args = ap.parse_args()

    client = login()
    end = date.today()
    start = end - timedelta(days=args.days - 1)
    days = []
    for i in range(args.days):
        d = (start + timedelta(days=i)).isoformat()
        print(f"{d}…", end="\r", flush=True)
        days.append({
            "date": d,
            "stats": call(client.get_stats, d),
            "sleep": call(client.get_sleep_data, d),
            "hrv": call(client.get_hrv_data, d),
            "trainingReadiness": call(client.get_training_readiness, d),
            "maxMetrics": call(client.get_max_metrics, d),
        })
        time.sleep(0.25)  # sem pressa, para não ser bloqueado pelo Garmin

    activities = call(client.get_activities_by_date, start.isoformat(), end.isoformat()) or []

    data = {
        "source": "garminconnect",
        "generated": datetime.now().isoformat(timespec="seconds"),
        "days": days,
        "activities": activities,
    }
    Path(args.out).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"\nPronto: {len(days)} dias e {len(activities)} atividades em {os.path.abspath(args.out)}")


if __name__ == "__main__":
    main()
