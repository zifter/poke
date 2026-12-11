"""Creates or updates the web app deployment, keeping the permanent URL.

The deployment ID is stored in .deployment-id: the first run creates a deployment,
later runs update it to a new version — the /exec URL does not change.
"""
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
ID_FILE = ROOT / ".deployment-id"
CLASP = ["npx", "-y", "@google/clasp@3.4.1"]


def clasp(*args: str) -> str:
    res = subprocess.run([*CLASP, *args], cwd=ROOT, capture_output=True, text=True)
    print(res.stdout + res.stderr, end="")
    res.check_returncode()
    return res.stdout + res.stderr


def main() -> None:
    msg = subprocess.run(["git", "log", "-1", "--format=%s"], cwd=ROOT,
                         capture_output=True, text=True).stdout.strip() or "update"
    if ID_FILE.exists():
        dep = ID_FILE.read_text().strip()
        clasp("update-deployment", dep, "--description", msg)
    else:
        out = clasp("create-deployment", "--description", msg)
        found = re.findall(r"AKfy[A-Za-z0-9_-]+", out)
        if not found:
            raise SystemExit("Could not find the deployment ID in the clasp output")
        dep = found[0]
        ID_FILE.write_text(dep + "\n")
    print(f"\nWeb app: https://script.google.com/macros/s/{dep}/exec")


if __name__ == "__main__":
    main()
