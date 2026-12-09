"""Shared fixtures."""

from collections.abc import Callable
from typing import Any

import pytest


class QueuedJobs:
    """Stands in for the heatmap thread pool: jobs wait until a test runs them."""

    def __init__(self) -> None:
        self.jobs: list[tuple[Callable[..., Any], tuple[Any, ...]]] = []

    def submit(self, fn: Callable[..., Any], *args: Any) -> None:
        self.jobs.append((fn, args))

    def run_all(self) -> None:
        jobs, self.jobs = self.jobs, []
        for fn, args in jobs:
            fn(*args)


@pytest.fixture(autouse=True)
def heatmap_jobs(monkeypatch: pytest.MonkeyPatch) -> QueuedJobs:
    """No test starts a real heatmap thread; tests that need the job call run_all()."""
    jobs = QueuedJobs()
    monkeypatch.setattr("api.heatmap.EXECUTOR", jobs)
    return jobs


@pytest.fixture(autouse=True)
def backoff_waits(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Retries do not really wait in tests; each wait is recorded instead."""
    waits: list[float] = []
    monkeypatch.setattr("providers.http.sleep", waits.append)
    return waits
