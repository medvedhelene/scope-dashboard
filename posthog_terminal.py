#!/usr/bin/env python3
"""PostHog проекта Scope360 Terminal (отдельный проект, не тот, что у Journal).

Ключи — POSTHOG_TERMINAL_* в .env. Все события терминала приходят с
properties.env = 'prod' (боевой терминал) или другим значением (dev/stage).
"""
from pathlib import Path

import requests

HERE = Path(__file__).parent
ENV = dict(
    line.split("=", 1)
    for line in (HERE / ".env").read_text().splitlines()
    if "=" in line and not line.startswith("#")
)
HOST = ENV.get("POSTHOG_TERMINAL_HOST", "https://eu.posthog.com")
PROJECT_ID = ENV.get("POSTHOG_TERMINAL_PROJECT_ID", "")
API_KEY = ENV.get("POSTHOG_TERMINAL_API_KEY", "")


def configured():
    return bool(PROJECT_ID and API_KEY)


def hogql(sql, timeout=90):
    resp = requests.post(
        f"{HOST}/api/projects/{PROJECT_ID}/query/",
        headers={"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"},
        json={"query": {"kind": "HogQLQuery", "query": sql}},
        timeout=timeout,
    )
    resp.raise_for_status()
    return resp.json().get("results", [])
