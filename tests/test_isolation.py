"""The suite's isolation (``conftest.py``): what is the editor's stays out of the machine's folders, and what is the
machine's stays where it is."""

from pathlib import Path

import pytest


def test_matplotlib_keeps_the_machines_cache(tmp_path_factory: pytest.TempPathFactory) -> None:
    """Each test's ``~`` is a folder of its own (``conftest.home``), and matplotlib finds its cache through ``~``: a
    cache found there is empty, and matplotlib builds its font list anew in every process (on a Mac by
    ``system_profiler``, for many seconds)."""
    matplotlib = pytest.importorskip("matplotlib")
    cache = Path(matplotlib.get_cachedir()).resolve()
    assert not cache.is_relative_to(tmp_path_factory.getbasetemp().resolve()), cache
