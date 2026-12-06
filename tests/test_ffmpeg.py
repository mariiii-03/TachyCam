"""Hosts without a system ffmpeg (Vercel) fall back to the binary in the imageio-ffmpeg wheel."""
import os
import subprocess

import pytest

import tachycam.video as video
from tachycam.pipeline import analyze_video

pytest.importorskip("imageio_ffmpeg")


@pytest.fixture()
def no_system_ffmpeg(monkeypatch):
    real_which = video.shutil.which
    monkeypatch.setattr(video.shutil, "which", lambda cmd, *a, **k: None if cmd == "ffmpeg" else real_which(cmd, *a, **k))
    video._find_ffmpeg.cache_clear()
    yield
    video._find_ffmpeg.cache_clear()


def runs(exe):
    return subprocess.run([exe, "-version"], capture_output=True, timeout=30).returncode == 0


def test_bundled_ffmpeg_is_used_without_a_system_one(no_system_ffmpeg):
    exe = video.ffmpeg_exe()
    assert exe and "imageio_ffmpeg" in exe and runs(exe)
    assert video.ffmpeg_available()


def test_bundled_ffmpeg_without_executable_bit_is_copied_to_temp(no_system_ffmpeg, monkeypatch, tmp_path):
    real_access = os.access
    monkeypatch.setattr(video.os, "access", lambda p, m: False if "imageio_ffmpeg" in str(p) else real_access(p, m))
    monkeypatch.setattr(video.tempfile, "gettempdir", lambda: str(tmp_path))
    exe = video.ffmpeg_exe()
    assert exe == str(tmp_path / "tachycam-ffmpeg") and real_access(exe, os.X_OK) and runs(exe)


def test_browser_webm_is_read_with_the_bundled_ffmpeg(no_system_ffmpeg, clips, cfg, tmp_path):
    """Variable-frame-rate WebM, like MediaRecorder output, through the bundled binary only."""
    exe = video.ffmpeg_exe()
    webm = tmp_path / "recording.webm"
    subprocess.run([exe, "-v", "error", "-y", "-i", str(clips["bpm40"]), "-vf", "setpts='PTS+0.004*random(0)/TB'",
                    "-fps_mode", "vfr", "-c:v", "libvpx", "-b:v", "600k", str(webm)], check=True, timeout=120)
    result = analyze_video(webm, cfg, 14).to_dict()
    assert result["accepted"] and result["rate_rounded"] == 40
    assert result["triage"]["level"] == "FAST_BREATHING"
