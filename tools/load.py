#!/usr/bin/env python3
"""Copy the XORR app onto a Breakpoint 2026 badge over USB and start it.

    tools/load.py                 # find the badge's serial port, send what changed, run it
    tools/load.py --port /dev/cu.usbserial-110 --no-run
    tools/load.py --shot shots/   # also save a screenshot of the badge's screen (PNG)

It speaks Solana OS's console (docs/LUA_API.md "Console"): `lua sums` to skip files that
are already there, `lua recv` with each file's size and SHA-256 so the badge only keeps a
file that arrived whole, then `lua run`. The app's http and rpc calls need a test run
started once from the badge site (Run on badge) or the published app; see README.
"""
import argparse, base64, glob, hashlib, os, re, struct, sys, time

try:
    import serial
except ImportError:
    sys.exit("Setup required: pip install pyserial (tools/requirements.txt)")

APP_ID = "xorr"
APP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app")
FILES = ["app.json", "main.lua", "lib/api.lua", "art/wordmark.png", "art/mark-64.png", "art/mark-24.png"]
RECV = re.compile(rb"recv: (ready|more|ok|error) ?([^\r\n]*)\r?\n")

ap = argparse.ArgumentParser()
ap.add_argument("--port")
ap.add_argument("--no-run", action="store_true")
ap.add_argument("--shot", metavar="DIR", help="save a screenshot after starting")
ap.add_argument("--watch", type=float, default=8.0, help="seconds of console to show after starting")
a = ap.parse_args()


def find_port():
    ports = sorted(glob.glob("/dev/cu.usbserial-*") + glob.glob("/dev/cu.usbmodem*") + glob.glob("/dev/cu.wchusbserial*"))
    if not ports:
        sys.exit("No badge found: plug it in with a USB-C data cable (cu.usbserial-* / cu.usbmodem*)")
    if len(ports) > 1:
        print("several serial ports, using", ports[0], "(pass --port to choose)")
    return ports[0]


s = serial.Serial()
s.port, s.baudrate, s.timeout = a.port or find_port(), 115200, 0.1
s.dtr = s.rts = False  # don't hold the chip in reset or boot mode
s.open()


def read_until(markers, timeout):
    buf, end = b"", time.time() + timeout
    while time.time() < end:
        buf += s.read(8192)
        for m in markers:
            if m in buf:
                return buf, m
    return buf, None


def cmd(line, wait_for=(b"sol> ",), timeout=5.0):
    s.write(line.encode() + b"\r\n")
    out, hit = read_until([m if isinstance(m, bytes) else m.encode() for m in wait_for], timeout)
    return out.decode("utf-8", "replace"), hit


# Opening the port can reboot the badge on macOS: wait for its console if it did.
head, _ = read_until([b"ESP-ROM"], 1.0)
if b"ESP-ROM" in head or b"rst:" in head:
    print("badge rebooted on connect, waiting for its console...")
    read_until([b"console ready"], 25)
    time.sleep(1.5)

out, _ = cmd("info", timeout=3)
ver = next((l for l in out.splitlines() if "Solana OS" in l or "version" in l.lower()), "").strip()
print("badge:", ver or "(no version line)")
cmd("open home", timeout=3)
time.sleep(0.5)

# What's already on the badge.
out, _ = cmd(f"lua sums {APP_ID}", wait_for=("sums:",), timeout=5)
have = {}
for line in out.splitlines():
    parts = line.strip().split(" ")
    if len(parts) == 3 and len(parts[0]) == 64:
        have[parts[2]] = parts[0]

for f in FILES:
    data = open(os.path.join(APP_DIR, f), "rb").read()
    sha = hashlib.sha256(data).hexdigest()
    if have.get(f) == sha:
        print(f"  {f}: unchanged")
        continue
    b64 = base64.b64encode(data)
    s.write(f"lua recv {APP_ID} {f} {len(data)} {sha}\r\n".encode())
    sent = 0
    while True:
        # The badge asks for the next n characters ("recv: ready <n>", "recv: more <n>"),
        # and ends with "recv: ok <bytes>" or "recv: error <why>".
        buf, end_at = b"", time.time() + 10
        m = None
        while time.time() < end_at and not m:
            buf += s.read(256)
            m = RECV.search(buf)
        if not m:
            sys.exit(f"{f}: no answer from the badge after {sent} of {len(b64)} characters")
        word, arg = m.group(1).decode(), m.group(2).decode()
        if word == "ok":
            break
        if word == "error":
            sys.exit(f"{f}: the badge said: {arg}")
        chunk = b64[sent : sent + int(arg)]
        s.write(chunk)
        sent += len(chunk)
    print(f"  {f}: sent {len(data)} bytes, checked")

if not a.no_run:
    cmd(f"lua run {APP_ID}", timeout=3)
    out, _ = read_until([b"\x00never"], a.watch)
    sys.stdout.write(out.decode("utf-8", "replace"))

if a.shot:
    s.write(b"shot\r\n")
    out, _ = read_until([b"SHOT-END"], 20)
    text = out.decode("utf-8", "replace")
    w = h = None
    rows = {}
    for line in text.splitlines():
        if line.startswith("SHOT-BEGIN"):
            _, w, h = line.split()[:3]
            w, h = int(w), int(h)
        elif line.startswith("SHOT "):
            parts = line.split(" ")
            if len(parts) == 5:
                try:
                    rows[(int(parts[1]), int(parts[2]))] = (int(parts[3]), base64.b64decode(parts[4]))
                except Exception:
                    pass
    if not w:
        sys.exit("no screenshot came back")
    from PIL import Image
    img = Image.new("RGB", (w, h))
    px = img.load()
    for (x0, y), (n, d) in rows.items():
        for i in range(min(n, len(d) // 2)):
            v = struct.unpack_from("<H", d, i * 2)[0]
            r, g, b = (v >> 11) & 0x1F, (v >> 5) & 0x3F, v & 0x1F
            px[x0 + i, y] = (r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2)
    os.makedirs(a.shot, exist_ok=True)
    path = os.path.join(a.shot, f"badge-{int(time.time())}.png")
    img.save(path)
    print("screenshot:", path)
s.close()
