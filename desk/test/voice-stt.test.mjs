// MIT · Copyright (c) 2026 Nivesh Gajengi
// Keyless speech-to-text: real speech (macOS `say`) through local whisper.cpp, then the intent parser.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stt, localStt, WHISPER_CLI, WHISPER_MODEL, parseIntent } from "../main/voice.mjs";

const ready = process.platform === "darwin" && existsSync(WHISPER_CLI()) && existsSync(WHISPER_MODEL());
test("local whisper.cpp hears a spoken order and the parser routes it", { skip: !ready && "needs macOS say, WHISPER_CLI and WHISPER_MODEL" }, async t => {
  const mode=process.env.XORR_STT;
  process.env.XORR_STT="whisper";
  t.after(()=>{if(mode===undefined) delete process.env.XORR_STT; else process.env.XORR_STT=mode;});
  const dir = mkdtempSync(join(tmpdir(), "stt-test-"));
  try {
    const wav = join(dir, "order.wav");
    execFileSync("say", ["-o", wav, "--data-format=LEI16@16000", "Buy ten dollars of Solana."]);
    const text = await stt(readFileSync(wav));
    assert.match(text.toLowerCase(), /buy/);
    assert.match(text.toLowerCase(), /solana|sol/);
    const intent = parseIntent(text);
    assert.equal(intent.symbol, "SOL");
    assert.equal(intent.side, "BUY");
    assert.equal(intent.sizeUsd, 10);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("a missing model answers Setup required, never an empty transcript", async () => {
  const saved = process.env.WHISPER_MODEL;
  process.env.WHISPER_MODEL = "/nonexistent/ggml.bin";
  try { await assert.rejects(localStt(Buffer.alloc(44)), /Setup required: WHISPER_MODEL/); }
  finally { if (saved === undefined) delete process.env.WHISPER_MODEL; else process.env.WHISPER_MODEL = saved; }
});
