#!/usr/bin/env python3
"""Split the attached Markdown bundle into files by slicing the original text.

Usage: extract.py <original.md> <output_dir>
Only import headers, payload loader lines and the launcher are authored here.
"""
import ast
import sys
from pathlib import Path

md_path, out = Path(sys.argv[1]), Path(sys.argv[2])
md = md_path.read_bytes().decode("utf-8").splitlines(keepends=True)

fences = [i for i, line in enumerate(md) if line.startswith("```")]
assert len(fences) == 4, fences
bash_open, bash_close, rec_open, rec_close = fences
bash = md[bash_open + 1:bash_close]
heredoc = [i for i, l in enumerate(bash) if l.startswith("cat << 'PYEOF'")]
terminator = [i for i, l in enumerate(bash) if l == "PYEOF\n"]
assert len(heredoc) == 1 and len(terminator) == 1
h, e = heredoc[0], terminator[0]
py = bash[h + 1:e]
tree = ast.parse("".join(py))

MODULES = {
    "constants": ["TXN_DIR_NAME", "WAL_FILENAME", "LOCK_FILENAME", "BACKUP_DIR_NAME",
                  "TEMP_PREFIX", "IGNORE_SCAN_DIRS", "STAGING_SKIP_SRC_DIRS",
                  "ATOMICITY_DISCLOSURE"],
    "errors": ["TxnError", "PreconditionError", "PatchAnchorError", "DriftDetectedError",
               "VerificationError", "TransactionInterruptedError", "RecoveryError"],
    "payloads": ["CONCURRENCY_REL", "CONCURRENCY_TS", "FILE_SCANNER_REL",
                 "FILE_SCANNER_NEW_TS", "WEBVIEW_REL", "WEBVIEW_NEW_TS",
                 "WHOLE_FILE_UPGRADES", "NODE_TEST_SCRIPT"],
    "patches": ["Replacement", "PATCHES"],
    "fsutil": ["utc_now", "sha256_bytes", "sha256_file", "fsync_dir", "atomic_write_bytes",
               "detect_eol", "norm_lf", "nearest_existing_dir", "assert_safe_target",
               "safe_rmtree"],
    "lock": ["SafeFileLock"],
    "wal": ["wal_checksum", "write_wal", "read_wal", "capture_manifest", "diff_manifest",
            "remove_txn_dir"],
    # _in_recovery is rebound with `global`, so it stays with its reader and writer.
    "recovery": ["_in_recovery", "_sig_handler", "rollback_wal", "recover_if_needed"],
    "transaction": ["TxManager"],
    "staging": ["check_state", "apply_to_staging"],
    "verification": ["verify_target", "verify_vsix"],
    # _active_tx is rebound with `global` in execute_tx and read by _atexit_guard.
    "engine": ["_active_tx", "_atexit_guard", "atexit.register", "execute_tx",
               "print_summary"],
    "selftest": ["run_self_test"],
    "__main__": ["__main__"],
}
OWNER = {name: mod for mod, names in MODULES.items() for name in names}

# Payload constants move to real files; the Python module loads them back.
PAYLOAD_FILES = {
    "CONCURRENCY_TS": ("payload/src/core/concurrency.ts", '"payload/" + CONCURRENCY_REL'),
    "FILE_SCANNER_NEW_TS": ("payload/src/services/FileScanner.ts", '"payload/" + FILE_SCANNER_REL'),
    "WEBVIEW_NEW_TS": ("payload/src/webviewContent.ts", '"payload/" + WEBVIEW_REL'),
    "NODE_TEST_SCRIPT": ("harness/verify.js", '"harness/verify.js"'),
}


def node_name(node):
    if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
        return node.name
    if isinstance(node, ast.Assign):
        return ast.unparse(node.targets[0])
    if isinstance(node, ast.AnnAssign):
        return ast.unparse(node.target)
    if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
        return ast.unparse(node.value.func)
    if isinstance(node, ast.If) and "__name__" in ast.unparse(node.test):
        return "__main__"
    return None


def write(rel, text):
    path = out / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode("utf-8"))


segments = {mod: [] for mod in MODULES}
docstring = None
used = [0] * len(py)
previous_end = 0
for index, node in enumerate(tree.body):
    end = node.end_lineno
    start = previous_end
    while start < end and not py[start].strip():
        used[start] += 1
        start += 1
    node_start = min([node.lineno] + [d.lineno for d in getattr(node, "decorator_list", [])]) - 1
    assert node_start >= previous_end, "two statements share a line"
    for i in range(start, end):
        used[i] += 1
    previous_end = end

    is_import = isinstance(node, (ast.Import, ast.ImportFrom)) or (
        isinstance(node, ast.If) and "os.name" in ast.unparse(node.test))
    if index == 0:
        assert isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
        docstring = "".join(py[node_start:end])
        continue
    if is_import:
        continue

    name = node_name(node)
    assert name in OWNER, f"unassigned statement at line {node.lineno}: {name}"
    lead = "".join(py[start:node_start])
    body = "".join(py[node_start:end])
    if name in PAYLOAD_FILES:
        rel, expr = PAYLOAD_FILES[name]
        write(rel, ast.literal_eval(node.value))
        body = f"{name} = _load_payload({expr})\n"
    segments[OWNER[name]].append((name, lead + body))

for i in range(previous_end, len(py)):
    assert not py[i].strip()
    used[i] += 1
assert all(count == 1 for count in used), "script lines not partitioned exactly once"
found = [name for segs in segments.values() for name, _ in segs]
assert sorted(found) == sorted(OWNER), set(OWNER) ^ set(found)

FUTURE = "from __future__ import annotations\n\n"
LOCK_IMPORT = 'if os.name == "posix":\n    import fcntl\nelse:\n    import msvcrt\n'
assert LOCK_IMPORT in "".join(py)

HEADERS = {
    "constants": "",
    "errors": "",
    "payloads": (
        "from pathlib import Path\n\n"
        "_ROOT = Path(__file__).resolve().parent.parent\n\n\n"
        "def _load_payload(rel: str) -> str:\n"
        "    # Read bytes so newlines are never translated.\n"
        '    return (_ROOT / rel).read_bytes().decode("utf-8")\n'
    ),
    "patches": "import dataclasses\nfrom typing import Dict, List\n",
    "fsutil": (
        "import hashlib\nimport os\nimport shutil\nimport time\nimport uuid\n"
        "from pathlib import Path\nfrom typing import List, Optional\n\n"
        "from .constants import TEMP_PREFIX\nfrom .errors import PreconditionError\n"
    ),
    "lock": (
        "import os\nfrom pathlib import Path\nfrom typing import Optional\n\n"
        "from .constants import LOCK_FILENAME\nfrom .errors import PreconditionError\n\n"
        + LOCK_IMPORT
    ),
    "wal": (
        "import json\nimport os\nimport shutil\nfrom pathlib import Path\n"
        "from typing import Any, Dict, List, Optional\n\n"
        "from .constants import BACKUP_DIR_NAME, IGNORE_SCAN_DIRS, TEMP_PREFIX, WAL_FILENAME\n"
        "from .errors import RecoveryError\n"
        "from .fsutil import atomic_write_bytes, fsync_dir, sha256_bytes, sha256_file, utc_now\n"
        "from .lock import SafeFileLock\n"
    ),
    "recovery": (
        "import os\nfrom pathlib import Path\nfrom typing import Any, Dict\n\n"
        "from .constants import BACKUP_DIR_NAME, TEMP_PREFIX, TXN_DIR_NAME, WAL_FILENAME\n"
        "from .errors import RecoveryError, TransactionInterruptedError\n"
        "from .fsutil import assert_safe_target, atomic_write_bytes, fsync_dir, sha256_file\n"
        "from .lock import SafeFileLock\n"
        "from .wal import read_wal, remove_txn_dir, write_wal\n"
    ),
    "transaction": (
        "import os\nimport shutil\nfrom pathlib import Path\n"
        "from typing import Any, Dict, List, Optional, Tuple\n\n"
        "from .constants import BACKUP_DIR_NAME, TXN_DIR_NAME, WAL_FILENAME\n"
        "from .errors import DriftDetectedError, PreconditionError, TxnError, VerificationError\n"
        "from .fsutil import (\n    assert_safe_target,\n    atomic_write_bytes,\n"
        "    fsync_dir,\n    nearest_existing_dir,\n    sha256_bytes,\n    sha256_file,\n)\n"
        "from .lock import SafeFileLock\n"
        "from .recovery import rollback_wal\n"
        "from .wal import remove_txn_dir, write_wal\n"
    ),
    "staging": (
        "from pathlib import Path\nfrom typing import Dict, List, Tuple\n\n"
        "from .errors import PatchAnchorError\n"
        "from .fsutil import detect_eol, norm_lf\n"
        "from .patches import PATCHES\n"
        "from .payloads import CONCURRENCY_REL, CONCURRENCY_TS, WHOLE_FILE_UPGRADES\n"
    ),
    "verification": (
        "import json\nimport subprocess\nimport tempfile\nimport zipfile\n"
        "from pathlib import Path\nfrom typing import Any, Dict, List\n\n"
        "from .fsutil import safe_rmtree\n"
        "from .payloads import NODE_TEST_SCRIPT\n"
    ),
    "engine": (
        "import atexit\nimport json\nimport os\nimport shutil\nimport signal\n"
        "import subprocess\nimport sys\nimport tempfile\nimport time\nimport uuid\n"
        "from pathlib import Path\n"
        "from typing import Any, Callable, Dict, List, Optional, Tuple\n\n"
        "from .constants import ATOMICITY_DISCLOSURE, STAGING_SKIP_SRC_DIRS\n"
        "from .errors import PreconditionError, VerificationError\n"
        "from .fsutil import safe_rmtree, sha256_bytes, sha256_file, utc_now\n"
        "from .recovery import _sig_handler, recover_if_needed\n"
        "from .staging import apply_to_staging, check_state\n"
        "from .transaction import TxManager\n"
        "from .verification import verify_target\n"
        "from .wal import capture_manifest, diff_manifest\n"
    ),
    "selftest": (
        "import os\nimport shutil\nimport tempfile\n"
        "from pathlib import Path\nfrom typing import List, Tuple\n\n"
        "from .constants import IGNORE_SCAN_DIRS, TEMP_PREFIX, TXN_DIR_NAME\n"
        "from .engine import execute_tx\n"
        "from .errors import VerificationError\n"
        "from .fsutil import safe_rmtree\n"
        "from .payloads import CONCURRENCY_REL\n"
        "from .recovery import recover_if_needed\n"
        "from .transaction import TxManager\n"
        "from .wal import capture_manifest, diff_manifest\n"
    ),
    "__main__": (
        "import json\nimport sys\nfrom pathlib import Path\n\n"
        "from .engine import execute_tx, print_summary\n"
        "from .recovery import recover_if_needed\n"
        "from .selftest import run_self_test\n"
        "from .verification import verify_vsix\n"
    ),
}

for mod, segs in segments.items():
    header = FUTURE + HEADERS[mod]
    text = header.rstrip("\n") + "\n"
    previous = None
    for name, chunk in segs:
        # Keep adjacent one-line assignments together, as in the source.
        one_line = chunk.count("\n") == 1
        gap = "\n" if (one_line and previous) else "\n\n"
        text += gap + chunk
        previous = one_line
    write(f"upgrader/{mod}.py", text)

write("upgrader/__init__.py", docstring)

assert py[0].startswith("#!")
write("upgrade.py", py[0] +
      '"""Launcher with the same command line as the original single-file script."""\n'
      "import runpy\n\n"
      'runpy.run_module("upgrader", run_name="__main__", alter_sys=True)\n')

# Shell driver: the original command minus the heredoc.
old_script = 'SCRIPT="/tmp/upgrade_smart_exporter_123.py"\n'
new_script = 'SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/upgrade.py"\n'
cleanup = 'rm -f "$SCRIPT" && \\\n'
driver = bash[:h] + bash[e + 1:]
assert driver.count(old_script) == 1 and driver.count(cleanup) == 1
driver = [new_script if l == old_script else l for l in driver if l != cleanup]
write("apply_upgrade.sh", "#!/usr/bin/env bash\n" + "".join(driver))

# README: original prose; the two command blocks point at the split files.
old_recover = "/tmp/upgrade_smart_exporter_123.py"
recover = md[rec_open:rec_close + 1]
assert sum(old_recover in l for l in recover) == 1
readme = (md[:bash_open]
          + ["Run `bash apply_upgrade.sh` from this folder.\n"]
          + md[bash_close + 1:rec_open]
          + [l.replace(old_recover, "upgrade.py") for l in recover]
          + md[rec_close + 1:])
write("README.md", "".join(readme))

(out / "upgrade.py").chmod(0o755)
(out / "apply_upgrade.sh").chmod(0o755)
print(f"partitioned {len(py)} script lines; {len(OWNER)} statements in {len(MODULES)} modules")
