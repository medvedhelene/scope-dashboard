#!/usr/bin/env python3
"""Хелпер для Metabase Terminal (terminal-metabase.scope360.io), БД 2 = Terminal Postgres.

  ./mb_terminal.py sql "SELECT * FROM analytics.terminal_retention"
"""
import json
import sys
import urllib.request
from pathlib import Path

ENV = dict(
    line.split("=", 1)
    for line in (Path(__file__).parent / ".env").read_text().splitlines()
    if "=" in line
)
DATABASE_ID = 2


def configured():
    return bool(ENV.get("METABASE_TERMINAL_URL") and ENV.get("METABASE_TERMINAL_API_KEY"))


def query(sql):
    body = {"database": DATABASE_ID, "type": "native", "native": {"query": sql}}
    req = urllib.request.Request(
        ENV["METABASE_TERMINAL_URL"] + "/api/dataset",
        method="POST",
        data=json.dumps(body).encode(),
        headers={
            "x-api-key": ENV["METABASE_TERMINAL_API_KEY"],
            "Content-Type": "application/json",
            "User-Agent": "curl/8.4.0",
        },
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        d = json.load(resp)
    if d.get("error") or d.get("status") == "failed":
        raise RuntimeError(d.get("error") or d)
    cols = [c["name"] for c in d["data"]["cols"]]
    return [dict(zip(cols, r)) for r in d["data"]["rows"]]


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "sql":
        for r in query(sys.argv[2]):
            print(r)
