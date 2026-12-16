import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {DEFAULT_SOUNDS,validateSounds,soundAllowed} from "../../desk/renderer/ui/earcons.mjs";
import {otaEligible, verifyPatch, applyDelta} from "../../desk/main/ota.mjs";
import { attestationText } from "../../desk/renderer/ui/device-attestation.mjs";
/** Stateful v2 protocol endpoint, with real cryptography and disk-backed kill state. */
import { PadSimulator } from "./index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import {
  keypair,
  rawPublic,
  transcript,
  sessionKeys,
  SecureSession,
  wire,
  checkCRC,
  signHandshake,
  fingerprint,
  verifyManifest,
  sha,
  challenge,
} from "../../desk/main/pad-v2.mjs";
import { Lines } from "../../desk/main/padlink.mjs";
export const AGENT_KEYS = ["momentum","grid","dca","risk","yield","rebalance"];
/** firmware/xorrpad/logic/keys.h keyClass -> keyChime / keyAnimFor, for the simulator's record. */
export function keyFx(action) {
  if (AGENT_KEYS.includes(action)) return {earcon:"select",anim:"select"};
  const table={buy:["buy","buy"],long:["buy","buy"],sell:["sell","sell"],short:["sell","sell"],yes:["accept","confirm"],no:["refuse","refuse"],
    kill:["kill_hold","kill_hold"],base:["scan","scan"],scan:["scan","scan"],portfolio:["ledger","portfolio"],fund:["ledger","portfolio"],mic:["mic_open","mic_open"]};
  const [earcon,anim]=table[action] || ["select","select"];
  return {earcon,anim};
}
export class PadSimulatorV2 extends PadSimulator {
  constructor({
    serial = false,
    code = "123456",
    stateFile,
    identity = keypair("ed25519"),
    exchange = keypair(),
    certificate,
    ...options
  } = {}) {
    super(options);
    Object.assign(this, { serial, code, stateFile, identity, exchange, certificate });
    this.sounds={...DEFAULT_SOUNDS};this.earcons=[];this.anims=[];
    this.killed = false;
    this.threshold = 100;
    this.holding = null;
    this.ota = null;
    this.otaChannel = "stable";
    try {
      const saved=JSON.parse(readFileSync(stateFile, "utf8"));
      this.killed = saved.killed === true;
      if(saved.sounds)this.sounds=validateSounds(saved.sounds);
      this.otaChannel = saved.otaChannel === 'beta' ? 'beta' : 'stable';
    } catch (e) {
      if (stateFile && e.code !== "ENOENT") throw e;
    }
  }
  get qr() {
    return `xorrpad://pair?id=${this.device}&pk=${rawPublic(this.identity.publicKey)}${rawPublic(this.exchange.publicKey)}&v=2`;
  }
  get pairing() {
    return {
      device: this.device,
      pk: rawPublic(this.identity.publicKey),
      xpk: rawPublic(this.exchange.publicKey),
      code: this.code,
    };
  }
  attach(stream) {
    this.stream = stream;
    this.session = null;
    this.nonce = challenge();
    this.verified = false;
    this.out = [];
    const lines = new Lines((frame) => {
      try {
        this.receive(frame);
      } catch (e) {
        this.emit("protocol_error", e);
      }
    });
    stream.on("data", (b) => {
      try {
        lines.feed(b);
      } catch (e) {
        this.emit("protocol_error", e);
      }
    });
    stream.on("error", (e) => this.emit("protocol_error", e));
    this.retryTimer = setInterval(() => {
      if (this.session)
        try {
          for (const l of this.session.retry()) this.write(l);
        } catch (e) {
          this.emit("protocol_error", e);
        }
    }, 100);
    this.retryTimer.unref();
    this.heartbeatTimer = setInterval(() => {
      if (this.verified) this.send({ type: "ping" });
      else {
        if (this.session && Date.now() - this.offerAt >= 10000) {
          this.session = null;
          this.nonce = challenge();
          this.out = [];
        }
        if (!this.session) this.hello();
      }
    }, 5000);
    this.heartbeatTimer.unref();
    stream.once("close", () => {
      clearInterval(this.retryTimer);
      clearInterval(this.heartbeatTimer);
      this.session = null;
      this.verified = false;
      this.out = [];
    });
    this.hello();
    return this;
  }
  write(line) {
    const bytes = Buffer.from(line);
    for (let i = 0; i < bytes.length; i += this.fragmentBytes)
      this.stream.write(bytes.subarray(i, i + this.fragmentBytes));
  }
  hello() {
    this.write(
      wire(
        {
          v: 2,
          type: "hello",
          device: this.device,
          fw: this.firmware || "2.0.0",
          pk: rawPublic(this.identity.publicKey),
          xpk: rawPublic(this.exchange.publicKey),
          nonce: this.nonce,
        },
        this.serial,
      ),
    );
  }
  send(message) {
    if (!this.session) throw Error("offline: nothing will execute");
    if (message.type === "ack" || message.type === "ping") {
      this.write(this.session.seal(message, { reliable: false }));
      return;
    }
    if (!this.verified && message.type !== "ready") throw Error("encrypted ready required");
    if (this.out.length >= 32) throw Error("pad input backlog");
    this.out.push(message);
    this.flush();
  }
  flush() {
    if (this.session && !this.session.pending.size && this.out.length)
      this.write(this.session.seal(this.out.shift()));
  }
  receive(input) {
    if (input.v === 1 && input.type === "ping") {
      if (!this.session) this.hello();
      return;
    }
    if (input.v !== 2) throw Error("v2 required");
    if (input.type === "pair") {
      if (this.session || input.nonce !== this.nonce) throw Error("stale pairing offer");
      const m = this.serial ? checkCRC(input) : input,
        text = transcript(
          this.device,
          rawPublic(this.exchange.publicKey),
          m.deskpk,
          m.challenge,
          m.nonce,
        );
      const keys = sessionKeys(
        this.exchange.privateKey,
        m.deskpk,
        this.code,
        text,
      );
      this.session = new SecureSession(keys.pad, keys.desk, {
        serial: this.serial,
      });
      this.offerAt = Date.now();
      this.write(
        wire(
          {
            v: 2,
            type: "pair_proof",
            signature: signHandshake(text, this.identity.privateKey),
            ...(this.certificate ? {
              certificate: this.certificate,
              attestationSignature: signHandshake(attestationText(this.certificate, text), this.identity.privateKey),
            } : {}),
          },
          this.serial,
        ),
      );
      return;
    }
    if (!this.session) throw Error("pairing required");
    let m;
    try {
      m = this.session.open(input);
    } catch (e) {
      if (e.message === "replayed frame") {
        this.send({ type: "ack" });
        this.emit("replay_rejected");
        return;
      }
      throw e;
    }
    if (m.type !== "ack") this.send({ type: "ack" });
    this.flush();
    if (m.type === "ack") return;
    this.history.push(m);
    if(m.type==='fund')this.fund=m;
    if(m.type==='portfolio')this.portfolio=m;
    if(['config','ready'].includes(m.type) && m.sounds){this.sounds=validateSounds(m.sounds);this.persist();}
    if(m.type==='receipt')this.chime('fill');
    if(m.type==='error')this.chime('alert');
    if(m.type==='kill_sync' && !this.killed)this.chime('kill');
    if(m.type==='hardware' && m.page==='alert' && m.id && m.id!==this.lastDeskAlert){
      this.lastDeskAlert=m.id;this.chime('alert');
    }
    if(m.type==='liq_guard' && m.active && (!this.liqGuard?.active || this.liqGuard?.proposal?.positionId!==m.proposal?.positionId))this.chime('liq_alarm');
    this.emit("message", m);
    if (m.type === "ready") {
      this.verified = true;
      this.threshold = m.holdThreshold;
      this.send({ type: "ready", killed: this.killed });
    }
    if (m.type === "config") this.threshold = m.holdThreshold;
    if (m.type === "signal") {
      if (this.killed) return;
      if (fingerprint(m.trusted) !== m.fingerprint)
        throw Error("fingerprint mismatch");
      this.signal = { ...m, expiresAt: Date.now() + m.remainingMs };
      this.holding = null;
    }
    if (m.type === "signal_state" && m.signalId === this.signal?.signalId)
      this.signal = { ...this.signal, state: m.state };
    if (m.type === "keymap") {
      this.keymap = m;
      this.send({ type: "keymap_state", revision: m.revision, ok: true });
    }
    if (m.type === "rearm_request") {
      this.rearmRequested = Date.now() + 15000;
      this.holding = null;
    }
    if (m.type === "rearm_complete") {
      if (this.rearmRequested) {
        this.killed = false;
        this.rearmRequested = false;
        this.persist();
      }
    }
    if (m.type === "kill_sync") {
      this.killed = true;
      this.signal = null;
      this.persist();
    }
    if (m.type.startsWith("ota_")) this.update(m);
  }
  chime(kind,minute){
    this.earcons.push({kind,audible:soundAllowed(kind,this.sounds,minute)});
    if(this.verified)this.send({type:'earcon',id:this.device+':earcon:'+ ++this.seq,kind,audible:soundAllowed(kind,this.sounds,minute),volume:this.sounds.volume});
  }
  key(
    action,
    {
      signalId = this.signal?.signalId,
      id = this.device + ":" + ++this.seq,
      heldMs = 0,
    } = {},
  ) {
    if (this.killed || !this.session || !this.verified)
      throw Error("offline or killed: nothing will execute");
    if (["yes", "no"].includes(action)) {
      if (
        !this.signal ||
        this.signal.state !== "awaiting" ||
        Date.now() >= this.signal.expiresAt
      )
        throw Error("signal expired");
      if (
        action === "yes" &&
        Number(this.signal.trusted.size) > this.threshold &&
        heldMs < 800
      )
        throw Error("hold-to-confirm requires 800ms");
    }
    // The same earcon and animation the firmware starts for this key (logic/keys.h).
    const fx=keyFx(action);this.anims.push({key:action,anim:fx.anim,at:Date.now()});this.chime(fx.earcon);
    this.send({
      type: "key",
      id,
      action,
      edge: "down",
      ...(["yes", "no"].includes(action)
        ? { signalId, fingerprint: this.signal.fingerprint, heldMs }
        : {}),
    });
    return id;
  }
  /** Hold an agent key past 700 ms: the firmware sends `<id>:hold` (start/stop that bot). */
  hold(agent,{id=this.device+":"+ ++this.seq}={}) {
    if (!AGENT_KEYS.includes(agent)) throw Error("only agent keys have a hold");
    if (this.killed || !this.session || !this.verified) throw Error("offline or killed: nothing will execute");
    this.anims.push({key:agent+":hold",anim:"bot_toggle",at:Date.now()});this.chime("select");
    this.send({type:"key",id,action:agent+":hold",edge:"down"});
    return id;
  }
  /** One knob detent. Market mode scrolls the market in hand; size/leverage/slippage set a value. */
  knob(mode,{delta=1,value,sizeUsd=100,id=this.device+":"+ ++this.seq}={}) {
    if (this.killed || !this.session || !this.verified) throw Error("offline or killed: nothing will execute");
    this.anims.push({key:"knob:"+mode,anim:"knob",at:Date.now()});this.chime("tick");
    this.send({type:"knob",id,mode,sizeUsd,...(mode==="market"?{delta}:{value})});
    return id;
  }
  /** Hold MIC: open and close earcons around a real PCM voice stream, paced to the link's acks. */
  async talk(pcm,{stream=randomUUID()}={}) {
    if (this.killed || !this.session || !this.verified) throw Error("offline or killed: nothing will execute");
    this.anims.push({key:"mic",anim:"mic_open",at:Date.now()});this.chime("mic_open");
    let seq=0,id;
    for(let i=0;i<pcm.length;i+=512){
      while(this.out.length>=24)await new Promise(r=>setTimeout(r,5));
      id=this.device+":"+ ++this.seq;
      this.send({type:"voice",id,stream,seq:seq++,end:i+512>=pcm.length,sampleRate:16000,pcm:pcm.subarray(i,i+512).toString("base64")});
    }
    while(this.out.length>=24)await new Promise(r=>setTimeout(r,5));
    this.anims.push({key:"mic",anim:"mic_close",at:Date.now()});this.chime("mic_close");
    return id;
  }
  /** ✓ or ✗ pressed with nothing on the pad's decision screen: the record carries no signalId (the firmware's
   * sendLinkedKey path once it forwards such a press; see docs/hardware-dec16/PADFLOWS.md). The desk answers a held
   * voice trade or says nothing is pending. */
  bareKey(action, { id = this.device + ":" + ++this.seq } = {}) {
    if (!["yes", "no"].includes(action)) throw Error("only YES and NO have a bare press");
    if (this.killed || !this.session || !this.verified) throw Error("offline or killed: nothing will execute");
    const fx = keyFx(action); this.anims.push({ key: action, anim: fx.anim, at: Date.now() }); this.chime(fx.earcon);
    this.send({ type: "key", id, action, edge: "down" });
    return id;
  }
  /** Hold MIC the way the firmware streams it on an encrypted link (link.h voice()): 20 ms Opus packets of 320
   * samples, then an empty `end` frame, each record its own event id, paced to the link's acks. */
  async talkOpus(pcm, { stream = randomUUID() } = {}) {
    if (this.killed || !this.session || !this.verified) throw Error("offline or killed: nothing will execute");
    const OpusScript = createRequire(new URL("../../desk/package.json", import.meta.url))("opusscript");
    const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
    this.anims.push({ key: "mic", anim: "mic_open", at: Date.now() }); this.chime("mic_open");
    let seq = 0, id, packets = 0;
    const frame = async (data, end) => {
      while (this.out.length >= 24) await new Promise((r) => setTimeout(r, 5));
      id = this.device + ":" + ++this.seq;
      this.send({ type: "voice", id, stream, seq: seq++, end, sampleRate: 16000, codec: "opus", data });
    };
    try {
      for (let i = 0; i + 640 <= pcm.length; i += 640) {
        await frame(Buffer.from(encoder.encode(pcm.subarray(i, i + 640), 320)).toString("base64"), false);
        packets++;
      }
      await frame("", true);
    } finally { encoder.delete(); }
    while (this.out.length) await new Promise((r) => setTimeout(r, 5));
    this.anims.push({ key: "mic", anim: "mic_close", at: Date.now() }); this.chime("mic_close");
    return { id, packets, pcmBytes: packets * 640 };
  }
  /** The pad reboots (or its link resets): the session keys are gone, the identity stays, and it announces itself at
   * once with a fresh nonce, as firmware/xorrpad/link.h tick() does for a transport with no established session. */
  reboot() {
    this.session = null;
    this.verified = false;
    this.out = [];
    this.signal = null;
    this.holding = null;
    this.nonce = challenge();
    this.hello();
  }
  pressConfirm() {
    this.holding = Date.now();
  }
  releaseConfirm() {
    this.holding = null;
  }
  confirm() {
    if (this.holding === null) throw Error("press YES first");
    const heldMs = Date.now() - this.holding;
    if (this.rearmRequested) {
      if (Date.now() >= this.rearmRequested) throw Error("rearm request expired");
      if (heldMs < 800) throw Error("hold-to-confirm requires 800ms");
      this.send({ type: "rearm_confirm", heldMs });
      return;
    }
    return this.key("yes", { heldMs });
  }
  kill(heldMs) {
    if (heldMs < 2000) throw Error("hold KILL for 2s");
    this.anims.push({key:"kill",anim:"kill_hold",at:Date.now()});this.chime("kill_hold");
    this.anims.push({key:"kill",anim:"kill_done",at:Date.now()});
    this.killed = true;
    this.signal = null;
    this.persist();
    this.chime("kill");
    this.send({ type: "kill", id: this.device + ":" + ++this.seq });
  }
  persist() {
    if (this.stateFile)
      writeFileSync(this.stateFile, JSON.stringify({ killed: this.killed, otaChannel:this.otaChannel, sounds:this.sounds }), {
        mode: 0o600,
      });
  }
  update(m) {
    try {
      if (m.type === 'ota_status' || m.type === 'ota_channel') {
        if(this.ota) throw Error('OTA busy');
        if(m.type === 'ota_channel') {
          if(!['stable','beta'].includes(m.channel)) throw Error('OTA channel');
          this.otaChannel=m.channel; this.persist();
        }
        this.send({type:'ota_result',id:m.id,ok:true,channel:this.otaChannel}); return;
      }
      if (m.type === "ota_begin") {
        if(this.ota) throw Error('OTA busy');
        // OTA public key is provisioned as part of the simulated board, never accepted from the sender.
        if (!this.otaPublicKey) throw Error("OTA public key missing");
        const { verifyManifestSignature } = this.crypto;
        verifyManifestSignature(m.manifest, this.otaPublicKey);
        if(!otaEligible(m.manifest,this.device,this.otaChannel)) throw Error('OTA channel or rollout');
        if(m.delta && (!m.manifest.delta || !this.installedImage || this.firmware!==m.manifest.delta.fromVersion ||
          this.installedImage.length!==m.manifest.delta.baseSize || sha(this.installedImage).toString('hex')!==m.manifest.delta.baseSha256)) throw Error('OTA base mismatch');
        this.ota = { manifest: m.manifest, delta:!!m.delta, chunks: [], offset: 0 };
      } else if (m.type === "ota_chunk") {
        if (!this.ota || m.offset !== this.ota.offset) throw Error("OTA order");
        const b = Buffer.from(m.data, "base64");
        if (
          !b.length ||
          b.length > 512 ||
          this.ota.offset + b.length > (this.ota.delta ? this.ota.manifest.delta.size : this.ota.manifest.size)
        )
          throw Error("OTA size");
        this.ota.chunks.push(b);
        this.ota.offset += b.length;
      } else if (m.type === "ota_end") {
        if (!this.ota) throw Error("OTA state");
        const payload = Buffer.concat(this.ota.chunks);
        if(this.ota.delta) verifyPatch(this.ota.manifest,payload,this.otaPublicKey);
        const image = this.ota.delta ? applyDelta(this.installedImage,payload,this.ota.manifest.size) : payload;
        verifyManifest(this.ota.manifest, image, this.otaPublicKey);
        this.installedHash = sha(image).toString("hex");
        this.installedImage=image; this.firmware=this.ota.manifest.version;
        this.ota = null;
      }
      this.send({ type: "ota_result", id: m.id, ok: true });
    } catch (e) {
      this.ota = null;
      this.send({ type: "ota_result", id: m.id, ok: false, error: e.message });
    }
  }
  async close() {
    clearInterval(this.retryTimer);
    clearInterval(this.heartbeatTimer);
    return super.close();
  }
}
import { verifyManifestSignature } from "../../desk/main/pad-v2.mjs";
PadSimulatorV2.prototype.crypto = { verifyManifestSignature };
