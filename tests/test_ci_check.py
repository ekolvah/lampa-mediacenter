"""Тесты сканера секретов проекта из scripts/ci_check.py.

Значения собираются конкатенацией, чтобы строки этого файла не ловились тем же
сканером и detect-secrets: живой секрет появляется только во временном файле.
"""

import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import ci_check  # noqa: E402
from ci_check import scan_device_secrets  # noqa: E402

_VALUE = "Zq9" + "probeValue77"


@pytest.mark.parametrize(
    ("line", "label"),
    [
        ("http://host/?" + "token=" + _VALUE, "токен в URL"),
        ("http://host/?" + "account_email=" + _VALUE + "%40mail.example", "почта аккаунта в URL"),
        ("http://host/?" + "uid=" + _VALUE, "uid аккаунта в URL"),
        ("pass" + "word: " + _VALUE, "пароль в открытом виде"),
    ],
)
def test_finding_locates_secret_without_printing_it(tmp_path: Path, line: str, label: str) -> None:
    # Находка уходит в публичный лог CI и в контекст агента (claude_hook): путь, строка
    # и тип секрета — да, само значение — нет.
    target = tmp_path / "leak.md"
    target.write_text(f"заголовок\n{line}\n", encoding="utf-8")
    assert scan_device_secrets([str(target)]) == [f"{target}:2: {label}"]


def test_api_key_in_url_is_a_finding(tmp_path: Path) -> None:
    # Ключ TMDB сервиса новинок: detect-secrets его в URL не видит (torrent-news-row, решение 2).
    key = "0123456789" + "abcdef0123456789abcdef"
    target = tmp_path / "leak.md"
    target.write_text(
        "GET https://api.themoviedb.org/3/search/movie?" + "api_key=" + key + "&query=x failed\n",
        encoding="utf-8",
    )
    findings = scan_device_secrets([str(target)])
    assert findings == [f"{target}:1: ключ API в URL"]
    assert key not in findings[0]


def test_placeholder_is_not_a_finding(tmp_path: Path) -> None:
    target = tmp_path / "doc.md"
    target.write_text("http://host/?" + "token=<токен>\n", encoding="utf-8")
    assert scan_device_secrets([str(target)]) == []


@pytest.mark.parametrize("failed", [None, 0, 1])
def test_detect_secrets_scans_every_file_in_short_commands(
    monkeypatch: pytest.MonkeyPatch, failed: int | None
) -> None:
    # Одна команда на все пути падала на Windows с WinError 206: предел — 32 767 символов.
    targets = [f"{n:03}".ljust(250, "x") for n in range(150)]
    commands: list[list[str]] = []

    def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
        commands.append(cmd)
        return subprocess.CompletedProcess(cmd, int(len(commands) - 1 == failed))

    monkeypatch.setattr(ci_check, "_scannable_files", lambda: targets)
    monkeypatch.setattr(ci_check, "scan_device_secrets", lambda _: [])
    monkeypatch.setattr(subprocess, "run", run)
    if failed is None:
        ci_check.check_secrets()
    else:
        with pytest.raises(SystemExit) as exited:
            ci_check.check_secrets()
        assert exited.value.code == 1
    # Находка в одной порции не отменяет скан остальных.
    assert [arg for cmd in commands for arg in cmd if arg in targets] == targets
    assert max(len(subprocess.list2cmdline(cmd)) for cmd in commands) < 32_767
