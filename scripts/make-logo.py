"""Synchronize brand assets from the canonical public/hearth-logo.png."""
from pathlib import Path
import subprocess

subprocess.run(["node", str(Path(__file__).resolve().with_name("sync-brand.mjs"))], check=True)
