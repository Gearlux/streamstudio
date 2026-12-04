"""Opening a graph's files in VS Code on the editor's machine.

The editor starts VS Code's own command line (``code --goto <file>:<line>:<column>``), so the file opens in the window
VS Code picks — the one that has its folder open, else the last used. Run from a VS Code remote window's terminal, that
command line opens the file in that window.
"""

import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import List, Tuple

#: VS Code's command line, as it is found on ``PATH``.
COMMAND = "code"
#: Where a macOS installation keeps its command line: it is on ``PATH`` only once VS Code was asked to put it there.
APP_COMMAND = "Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
#: How long the command line may take to hand the file over.
LAUNCH_TIMEOUT = 20.0

#: Said when this machine has no VS Code command line.
NOT_FOUND = (
    "VS Code is not found on the editor's machine: no `code` command on PATH — in VS Code run "
    "\"Shell Command: Install 'code' command in PATH\", then restart the editor"
)


def app_commands() -> List[Path]:
    """The command lines of a macOS installation: the machine's, then the user's own."""
    return [Path("/") / APP_COMMAND, Path.home() / APP_COMMAND]


def find_command() -> str:
    """VS Code's command line: ``code`` on ``PATH``, else a macOS installation's — a ``ValueError`` saying how to
    get one when there is neither."""
    found = shutil.which(COMMAND)
    if found is not None:
        return found
    for candidate in app_commands():
        if candidate.is_file():
            return str(candidate)
    raise ValueError(NOT_FOUND)


def split_loc(loc: str) -> Tuple[Path, int, int]:
    """A ``file:line:col`` (a node's ``loc``) as its parts; the path may hold colons and spaces."""
    file, line, column = loc.rsplit(":", 2)
    return Path(file), int(line), int(column)


def open_file(path: Path, line: int = 0, column: int = 0) -> None:
    """Open ``path`` in VS Code, the cursor at ``line``:``column`` (counted from 1; ``0`` = wherever VS Code left it).
    A command line that fails or does not return is a ``ValueError`` with what it said."""
    command = find_command()
    target = f"{path}:{line}:{max(column, 1)}" if line > 0 else str(path)
    # What it says goes into a file, never a pipe: VS Code may keep the pipe open long after the command returned.
    with tempfile.TemporaryFile() as said:
        try:
            done = subprocess.run(
                [command, "--goto", target],
                stdin=subprocess.DEVNULL,
                stdout=said,
                stderr=said,
                timeout=LAUNCH_TIMEOUT,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise ValueError(f"VS Code did not take {path} within {LAUNCH_TIMEOUT:g} s ({command})") from None
        except OSError as exc:
            raise ValueError(f"VS Code cannot be started ({command}): {exc.strerror or exc}") from None
        if done.returncode != 0:
            said.seek(0)
            words = said.read().decode(errors="replace").strip()
            raise ValueError(f"VS Code could not open {path} ({command} exited {done.returncode}): {words}")
