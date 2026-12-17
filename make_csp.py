"""Compatibility entry point for the release policy generator."""
import pathlib
import subprocess

if __name__ == "__main__":
    subprocess.run(["node", "tools/release.mjs"], cwd=pathlib.Path(__file__).resolve().parent, check=True)
