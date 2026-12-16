import {scanRecord} from './pad-scan.mjs';
import { declinedHeadline, errorHeadline, hardwareErrorHeadline, replyHeadline, signalSource, signalReason } from "./pad-headline.mjs";
import {journalRecord} from "./pad-journal.mjs";
import {marketHours} from "./xstocks.mjs";
import {DEFAULT_SOUNDS,validateSounds} from "../renderer/ui/earcons.mjs";
import {DEFAULT_TILT,validateTilt,tiltState,tiltReceipt} from "./tilt-guard.mjs";
import {guardRecord,guardKey} from './perps-cockpit.mjs';
import {predictRecord, outcomePositionsRecord, predictProposal} from "./pad-predict.mjs";
import {otaEligible, verifyPatch} from "./ota.mjs";
import {verifyCrewApproval} from "./crew.mjs";
import {validatePriceAlerts} from "./price-alerts.mjs";
/** A spoken question's round trip (/voice: speech-to-text, the brain, then Chatterbox) may take as long as the
 * Chatterbox deadline voice.mjs allows (CHATTERBOX_TIMEOUT_MS, default 120 s) plus a minute for the rest. The flat
 * 65 s the pad link used aborted an answer Chatterbox was still rendering. */
export const voiceDeadlineMs = () => (Number(process.env.CHATTERBOX_TIMEOUT_MS) || 120_000) + 60_000;
import {verifyAbility} from "./wasm-abilities.mjs";
import { verifyDeviceAttestation, FACTORY_ROOTS } from "./attestation.mjs";
import { attestationState } from "../renderer/ui/device-attestation.mjs";
import {assertSigningCluster} from "./session-wallet.mjs";
import {prepareClearSign} from "./clear-sign.mjs";
/** v1/v2 NDJSON bridge. All trade inputs use the authenticated/gated API. */
import OpusScript from "opusscript";
import { EventEmitter } from "node:events";
import { Duplex } from "node:stream";
import { readFileSync, mkdirSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  SecureSession,
  checkCRC,
  wire,
  keypair,
  rawPublic,
  transcript,
  sessionKeys,
  verifyHandshake,
  challenge,
  trustedSignal,
  fingerprint,
  verifyManifest,
  base58,
  ReconnectBackoff,
} from "./pad-v2.mjs";
import { WebSocketServer, WebSocket } from "ws";
import { appDataDir } from "./permissions.mjs";

function publicReview(message) {
  const rows=message.decoded;
  if(!Array.isArray(rows) || rows.length>64 || !rows.every(row=>typeof row==="string") ||
    Buffer.byteLength(JSON.stringify(rows))>1800)return {};
  return {decoded:rows,decodedTruncated:message.decodedTruncated===true};
}

export const UART = "6e400001b5a3f393e0a9e50e24dcca9e";
export const CELLS = [
  [0, 0],
  [0, 1],
  [0, 2],
  [1, 0],
  [1, 1],
  [1, 2],
  [2, 0],
  [2, 1],
  [2, 2],
  [2, 3],
  [3, 0],
  [3, 1],
  [3, 2],
  [3, 3],
];
const ACTIONS = [
  "momentum",
  "grid",
  "dca",
  "risk",
  "yield",
  "rebalance",
  "no",
  "yes",
  "buy",
  "base",
  "kill",
  "mic",
  "sell",
  "portfolio",
];
/** Every earcon the firmware can play: firmware/xorrpad/logic/earcons-table.h (desk/test/pad-keys.test.mjs checks they match). */
export const EARCON_KINDS = Object.freeze(["accept","refuse","fill","alert","kill","liq_alarm","cooldown","tick","select","buy","sell","kill_hold","mic_open","mic_close","scan","ledger"]);
export const DEFAULT_KEYMAP = {
  revision: 0,
  keys: CELLS.map(([row, col], i) => ({
    row,
    col,
    action: ACTIONS[i],
    label: ACTIONS[i] === "base" ? "SCAN" : ACTIONS[i].toUpperCase(),
  })),
};
export function validateKeymap(map) {
  if (
    !map ||
    !Number.isSafeInteger(map.revision) ||
    map.revision < 0 ||
    map.revision > 0xffffffff ||
    !Array.isArray(map.keys) ||
    map.keys.length !== 14
  )
    throw new Error("invalid keymap");
  const cells = new Set();
  for (const k of map.keys) {
    const index = CELLS.findIndex(([r, c]) => r === k.row && c === k.col);
    if (
      index < 0 ||
      cells.has(index) ||
      !/^[a-zA-Z0-9_.:-]{1,96}$/.test(k.action) ||
      !/^[\x20-\x7e]{1,16}$/.test(k.label)
    )
      throw new Error("invalid key binding");
    cells.add(index);
    for (const control of ["mic", "kill", "yes", "no"])
      if ((k.action === control) !== (ACTIONS[index] === control))
        throw new Error(`preserve ${control} control`);
  }
  return structuredClone({
    revision: map.revision,
    keys: map.keys.map(({ row, col, action, label }) => ({
      row,
      col,
      action,
      label,
    })),
  });
}
export class Lines {
  pending = Buffer.alloc(0);
  constructor(onLine) {
    this.onLine = onLine;
  }
  feed(data) {
    this.pending = Buffer.concat([this.pending, Buffer.from(data)]);
    let end;
    while ((end = this.pending.indexOf(10)) >= 0) {
      const line = this.pending.subarray(0, end);
      this.pending = this.pending.subarray(end + 1);
      if (line.length > 4095) throw new Error("pad record too large");
      const text = line.toString("utf8").trim();
      if (!text.startsWith("{")) { if (text) this.onText?.(text); continue; } // boot/telnet diagnostics on CDC
      const message = JSON.parse(text);
      if (![1, 2].includes(message.v) || typeof message.type !== "string")
        throw new Error("unsupported pad record");
      if (
        message.v === 2 &&
        ![
          "hello",
          "pair",
          "pair_proof",
          "encrypted",
          "factory_result",
        ].includes(message.type)
      )
        throw new Error("v2 payload must be encrypted");
      this.onLine(message);
    }
    if (this.pending.length > 4095) throw new Error("pad record too large");
  }
}
const encode = (m) =>
  JSON.stringify({ v: 1, ...m }, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  ) + "\n";

export class PadLink extends EventEmitter {
  peers = new Set();
  journals = new Map();
  tiltStates = new Map();
  seen = new Map();
  stopped = false;
  pairings = new Map();
  pendingPairings = new Map();
  killed = new Set();
  options = {
    legacyV1: false,
    allowBlindSigning: false,
    holdThreshold: 100,
    liqGuardPct: 10,
    tiltGuard: {...DEFAULT_TILT},
    sounds: {...DEFAULT_SOUNDS},
    ambient: true,
    brightness: 220,
    night: false,
    highContrast: false,
    speakAmounts: false,
    leftHanded: false,
    usbDebug: false,
  };
  constructor({
    baseUrl,
    token,
    signals,
    voiceInput,
    acceptOnPad,
    speak,
    status = () => ({}),
    dir = appDataDir(),
    factoryRoots = FACTORY_ROOTS,
  } = {}) {
    super();
    Object.assign(this, { baseUrl, token, signals, status, voiceInput, acceptOnPad, speak });
    this.factoryRoots = Object.freeze([...factoryRoots]);
    this.keymapFile = path.join(dir, "pad-keymap.json");
    this.stateDir = dir;
    this.tiltFile = path.join(dir, "pad-tilt-devices.json");
    // Remember only public device IDs. A desk restart requires a fresh pad report.
    try {
      const devices = JSON.parse(readFileSync(this.tiltFile, "utf8"));
      if (!Array.isArray(devices) || devices.some(id => typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id))) throw Error('invalid remembered tilt devices');
      for (const device of devices) this.tiltStates.set(device, null);
    } catch (e) { if (e.code !== "ENOENT") throw e; }
    this.profiles = [];
    try {
      this.profiles = JSON.parse(
        readFileSync(path.join(dir, "pad-profiles.json"), "utf8"),
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    try {
      this.options = {
        ...this.options,
        ...JSON.parse(readFileSync(path.join(dir, "pad-options.json"), "utf8")),
      };
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    try {
      this.keymap = validateKeymap(
        JSON.parse(readFileSync(this.keymapFile, "utf8")),
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      this.keymap = structuredClone(DEFAULT_KEYMAP);
    }
    this.onEvent = (e) => this.forward(e);
    signals?.on("event", this.onEvent);
    this.heartbeat = setInterval(() => this.maintain(), 5000);
    this.heartbeat.unref();
    this.retryTimer = setInterval(() => {
      for (const p of this.peers)
        if (p.secure) {
          try {
            for (const line of p.secure.retry()) p.write(line);
          } catch {
            this.remove(p);
          }
        }
    }, 100);
    this.retryTimer.unref();
  }
  maintain(now = Date.now()) {
      for (const peer of this.peers) {
        for (const [id, s] of peer.streams)
          if (Date.now() - (s.at || peer.last) > 15000 && !s.answering) {
            s.live?.abort();
            peer.streams.delete(id);
          }
        // A Wi-Fi pad polls over HTTP and backs off after failures, so its gaps run longer than a socket's.
        if (now - peer.last >= (peer.httpDevice ? 60000 : 15000))
          this.remove(peer);
        else if (peer.device) {
          if (peer.secure && peer.verified) this.send(peer, { type: "ping" });
          this.send(peer, this.getStatus(peer));
          if (peer.secure && peer.verified) this.marketPulse(peer);
        }
      }
  }
  preferred(device) {
    const rank = (p) => ({ usb: 3, ble: 2, wifi: 1 }[p.name] || 1);
    return [...this.peers].filter(p => p.device === device &&
      (!p.secure || p.verified) && Date.now() - p.last < 15000)
      .sort((a,b) => rank(b) - rank(a))[0];
  }
  journal(device) {
    const devices=[...this.journals].filter(([id])=>!device || device===id).map(([id,record])=>({device:id,...record,connected:!!this.preferred(id)}));
    return {capacity:32,devices,message:devices.length?'':'Setup required: connect a verified v4 pad and wait for journal sync'};
  }
  tiltStatus(now = Date.now()) {
    let unknown;
    for (const [device, state] of this.tiltStates) {
      const p = this.preferred(device);
      const fresh = state && p?.secure && p.verified && p.tiltGuard === state &&
        now - p.last < 15000 && now - Date.parse(state.observedAt) < 15000;
      if (fresh && !state.blocked && state.healthy && state.clockReady) continue;
      const remainingSeconds = state ? Math.max(0, state.remainingSeconds - Math.floor(Math.max(0, now - Date.parse(state.observedAt)) / 1000)) : 0;
      const result = {device, blocked:true, unknown:!fresh || !state.healthy || !state.clockReady,
        reason:state?.blocked ? state.reason : 'State unknown', remainingSeconds, observedAt:new Date(now).toISOString()};
      const left = `${String(Math.floor(remainingSeconds / 60)).padStart(2,'0')}:${String(remainingSeconds % 60).padStart(2,'0')}`;
      result.message = `Tilt guard: ${result.reason} — ${left} left on the pad${result.unknown ? ' · Reconnect the pad for current state' : ''}`;
      if (fresh && state.blocked) return result;
      unknown ??= result;
    }
    return unknown || null;
  }
  tiltRefusal(signal) { return signal?.reduceOnly === true ? null : this.tiltStatus()?.message; }
  snapshot() {
    return {
      tiltGate: this.tiltStatus(),
      crew: this.crewStatus?.() || [],
      observedAt: new Date().toISOString(),
      options: this.options,
      pairing: [...this.pendingPairings.values()].map(
        ({ device, pk, xpk }) => ({ device, pk, xpk }),
      ),
      devices: [...this.peers]
        .filter((p) => p.device && (!p.secure || p.verified))
        .map((p) => ({
          device: p.device,
          link: p.name,
          firmware: p.firmware,
          devicePublicKey: p.candidate?.pk,
          secure: !!p.secure,
          attestation: p.attestation || attestationState(),
          ota: p.otaStatus,
          telemetry: p.telemetry,
          sessionSigner: p.sessionState,
          profile: p.profileState,
          killed: this.killed.has(p.device),
          flatten:p.flatten,
          ambient:p.ambient,
          scan:p.scan,scanAt:p.scanAt,
          view:p.view,
          screenRecords:p.screenRecords,
          journal:this.journals.get(p.device),
          lastSeen: new Date(p.last).toISOString(),
          status: this.getStatus(p),
          perps:p.perps,
          liqGuard:p.liqGuard,
          tiltGuard:p.tiltGuard,
          predict: p.predict,
          predictSelected: p.predictSelected || 0,
          outcomePositions: p.outcomePositions,
        })),
    };
  }
  getStatus(peer) {
    try {
      const status=this.status();
      return {
        type: "status",
        ...status,
        ...this.options,
        armed:!this.killed.has(peer.device) && status.armed===true,
        autoAccept:!this.killed.has(peer.device) && status.autoAccept===true,
        killed: this.killed.has(peer.device),
        rearmRequested:this.killed.has(peer.device) && Date.now()<(peer.rearmUntil || 0),
        link: peer.name,
      };
    } catch {
      return {
        type: "status",
        armed: false,
        autoAccept: false,
        killed:this.killed.has(peer.device),
        rearmRequested:this.killed.has(peer.device) && Date.now()<(peer.rearmUntil || 0),
        venue: "",
        link: peer.name,
      };
    }
  }
  peer(name, write, close = () => {}) {
    if (this.stopped || this.peers.size >= 16)
      throw new Error("pad link unavailable");
    const p = {
      name,
      write,
      close,
      last: Date.now(),
      tail: Promise.resolve(),
      streams: new Map(),
    };
    p.inflight = new Set();
    p.lines = new Lines((m) => {
      if (p.v2Only && m.v !== 2) throw Error("encrypted v2 transport required");
      if (p.inflight.size >= 64) throw Error("pad input backlog");
      const work = this.ingress(p, m).catch((e) =>
        this.send(p, {
          type: "result",
          id: m.id,
          ok: false,
          error: e.message,
          status: e.message.startsWith("Setup required:")
            ? "Setup required"
            : undefined,
        }),
      );
      p.inflight.add(work);
      work.finally(() => p.inflight.delete(work));
    });
    p.lines.onText = (text) => this.serialText(p, text);
    this.peers.add(p);
    return p;
  }
  remove(p) {
    if (this.peers.delete(p)) {
      p.sessionRequest?.reject(Error("pad disconnected during signing"));
      this.signals?.publish({ type: "pad_link", ...this.snapshot() });
      for (const s of p.streams.values()) s.live?.abort();
      p.streams.clear();
      p.opusEncoder?.delete();
      p.opusDecoder?.delete();
      p.close();
    }
  }
  screenEvent(p) {
    this.signals?.publish({type:'pad_screen',device:p.device,screen:{screenRecords:p.screenRecords,view:p.view,killed:this.killed.has(p.device),tiltGuard:p.tiltGuard,journal:this.journals.get(p.device)}});
  }
  // Only public display records, retained when written to the transport (not queued).
  screenSent(p, m) {
    if (!['status','pulse','signal','signal_state','fund','portfolio','predict','outcome_positions','perps','liq_guard','flatten','ambient','scan','hardware','auto_trade'].includes(m.type)) return;
    p.screenRecords ||= {};
    p.screenRecords[m.type] = {...m, observedAt:new Date().toISOString(),sequence:(p.screenSequence=(p.screenSequence || 0)+1)};
    if(m.type==='signal_state' && m.signalId===p.screenRecords.signal?.signalId && m.state!=='awaiting')delete p.screenRecords.signal;
    if(m.type==='signal')delete p.screenRecords.signal_state;
    if(m.type==='status' && m.killed)delete p.screenRecords.signal;
    this.screenEvent(p);
  }
  pushStatus(device) {
    for(const peer of this.peers)if(peer.device===device)this.send(peer,this.getStatus(peer));
    this.signals?.publish({type:'pad_link',...this.snapshot()});
  }
  send(p, m) {
    if (!this.peers.has(p)) return;
    if (p.secure) {
      if (m.type === "tts") {
        p.audioQueue ||= [];
        if (p.audioQueue.length >= 8192) {
          p.audioQueue = [];
          this.send(p, {
            type: "error",
            code: "AUDIO_BACKLOG",
            fix: "Retry a shorter voice reply",
          });
          return;
        }
        p.audioQueue.push(m);
        this.flush(p);
        return;
      }
      if (m.type === "ack" || m.type === "ping") {
        try { p.write(p.secure.seal(m, { reliable: false })); }
        catch { this.remove(p); }
        return;
      }
      p.sendQueue ||= [];
      if (p.sendQueue.length >= 128) {
        this.remove(p);
        return;
      }
      p.sendQueue.push(m.type === "signal" ?
        { ...m, expiresAt: Date.now() + m.remainingMs } : m);
      this.flush(p);
      return;
    }
    const line = m.v === 2 ? wire(m, p.name === "usb") : encode(m);
    if (Buffer.byteLength(line) > 4096)
      throw new Error("outbound pad record too large");
    try {
      p.write(line);
      this.screenSent(p,m);
    } catch {
      this.remove(p);
    }
  }
  attach(stream, name = "usb") {
    const peer = this.peer(
      name,
      (line) => {
        if (stream.writableLength > 1024 * 1024) throw new Error("pad stalled");
        stream.write(line);
      },
      () => {
        if (
          stream.isOpen &&
          !stream.closing &&
          typeof stream.close === "function"
        )
          stream.close(() => stream.destroy());
        else stream.destroy();
      },
    );
    stream.on("data", (data) => {
      try {
        peer.lines.feed(data);
      } catch {
        this.remove(peer);
      }
    });
    stream.on("error", () => this.remove(peer));
    stream.on("close", () => this.remove(peer));
    this.send(peer, { type: "ping" });
    return peer;
  }
  setKeymap(map) {
    const value = validateKeymap(map);
    if (value.revision <= this.keymap.revision)
      throw new Error("keymap revision must increase");
    mkdirSync(path.dirname(this.keymapFile), { recursive: true });
    writeFileSync(this.keymapFile + ".tmp", JSON.stringify(value) + "\n", {
      mode: 0o600,
    });
    renameSync(this.keymapFile + ".tmp", this.keymapFile);
    this.keymap = value;
    for (const p of this.peers)
      if (p.device) this.send(p, { type: "keymap", ...value });
    return value;
  }
  // Desktop "Show QR on pad": use the existing v1 transport or v2 encryption.
  showFund(record) {
    let sent=0;
    for(const p of this.peers) {
      if(!p.device || (!p.secure && p.firmware!=='1.0.0') || (p.secure && !p.verified) || this.preferred(p.device)!==p || Date.now()-p.last>=15000)continue;
      this.send(p,record);sent++;
    }
    return sent;
  }
  flush(p) {
    if (!p.secure || p.secure.pending.size) return;
    let next = p.sendQueue?.shift() || p.audioQueue?.shift();
    if (next?.type === "signal") {
      const { expiresAt, ...message } = next;
      const remainingMs = expiresAt - Date.now();
      if (remainingMs <= 0) {
        if (p.displayed?.id === next.signalId) p.displayed = null;
        this.flush(p);
        return;
      }
      next = { ...message, remainingMs };
    }
    if (!next) return;
    try {
      p.write(p.secure.seal(next));
      this.screenSent(p,next);
    } catch {
      this.remove(p);
    }
  }
  isPredictor(p) {
    if(this.profiles.length && p.profileState?.ok)return this.profiles[p.profileState.profile]?.name === "Predictor";
    return this.activeProfile === "Predictor";
  }
  async read(route) {
    const r=await fetch(this.baseUrl+route,{headers:{authorization:`Bearer ${this.token}`},signal:AbortSignal.timeout(25000)});
    const body=await r.json();if(!r.ok)throw Error(body.error || "Setup required: prediction feed unavailable");return body;
  }
  async predictPulse(p) {
    if(p.predictBusy)return;
    const enabled=this.isPredictor(p);p.predictBusy=true;
    try {
      if(enabled){p.predictData=await this.read("/pm/markets");p.predictDataAt=Date.now();}
      p.predict=enabled?predictRecord(p.predictData,{selected:p.predictIndex || 0}):{type:"predict",enabled:false,cluster:"devnet",markets:[]};
      p.predictAt=Date.now();
    } catch {
      p.predict={type:"predict",enabled,cluster:"devnet",markets:[],message:"Setup required: pm-AMM devnet feed unavailable"};p.predictAt=Date.now();
    } finally {p.predictBusy=false;}
    if(this.isPredictor(p)!==enabled){this.predictPulse(p);return;}
    p.predict.sizeUsd=this.getStatus(p).sizeUsd || 1;
    p.predictSelected=p.predict.selected || 0;
    this.send(p,p.predict);
    this.signals?.publish({type:"pad_predict",device:p.device,predict:p.predict});
  }
  refreshPredict() {
    for(const p of this.peers)if(p.secure && p.verified) {this.send(p,this.getStatus(p));this.predictPulse(p);}
  }
  async outcomePositions(p) {
    try {p.outcomePositions=outcomePositionsRecord(await this.read("/pm/positions"));}
    catch {p.outcomePositions={type:"outcome_positions",cluster:"devnet",positions:[],message:"Setup required: connect your devnet outcome wallet and RPC"};}
    this.send(p,p.outcomePositions);
  }
  async perpsPulse(p) {
    if(p.perpsBusy)return;p.perpsBusy=true;
    try {
      p.perps=await this.read('/pad/perps');p.perpsAt=Date.now();
      this.send(p,{...p.perps,positions:p.perps.positions.slice(0,6).map(({market,venue,side,entry,mark,leverage,liq,nextFunding,distancePct})=>({market,venue,side,entry,mark,leverage,liq,nextFunding,distancePct})),message:p.perps.message.slice(0,240)});
      const next=guardRecord(p.perps.positions,this.options.liqGuardPct);
      const same=next.active && (p.liqGuard?.active || p.liqGuard?.dismissed) && next.proposal.positionId===p.liqGuard.proposal.positionId;
      next.id=same?p.liqGuard.id:randomUUID();next.observedAt=new Date().toISOString();
      if(!same)p.guardDismissed=false;
      const changed=next.active && !same;
      p.liqGuard={...next,active:next.active && !p.guardDismissed};
      // Keep the episode identity while dismissed until recovery or another position is closest.
      if(p.guardDismissed)p.liqGuard={...next,active:false,dismissed:true};
      this.send(p,p.liqGuard);
      if(changed && !p.guardDismissed)this.signals?.publish({...p.liqGuard,device:p.device});
    } catch {
      p.perps={type:'perps',positions:[],message:'Setup required: live perp position feed unavailable'};
      p.liqGuard={type:'liq_guard',active:false,proposal:null};p.perpsAt=0;
      this.send(p,p.perps);this.send(p,p.liqGuard);
    } finally {p.perpsBusy=false;}
  }
  async marketPulse(p) {
    this.perpsPulse(p);
    if(this.isPredictor(p) || p.predict?.enabled)await this.predictPulse(p);
    if (p.pulseBusy) return;
    p.pulseBusy = true;
    try {
      const read = async (route) => {
        const r = await fetch(this.baseUrl + route, {
          headers: { authorization: `Bearer ${this.token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) throw Error("market feed unavailable");
        return r.json();
      };
      const [pad, chart] = await Promise.all([
        read("/pad"),
        read("/pad/chart"),
      ]);
      if(Number(p.firmware?.split('.')[0])>=4){
        if(!this.ambientAt || Date.now()-this.ambientAt>=60000){
          this.ambientAt=Date.now();this.ambientChart=read("/pad/chart?symbol=SOL&hours=24").catch(()=>({closes:[],price:null}));
        }
        const sol=await this.ambientChart;
        const funding=(p.perps?.positions || []).map(r=>r.nextFunding).filter(n=>Number.isFinite(n) && n>Date.now()/1000);
        const hours=marketHours();
        p.ambient={type:'ambient',epoch:Math.floor(Date.now()/1000),price:sol.price ?? null,closes:sol.closes?.slice(-24) || [],
          pnl:pad.unrealised ?? null,nextFunding:funding.length?Math.min(...funding):null,
          hours:`NY ${hours.nyTime} / ${hours.state}`,crew:`Crew: ${(this.crewStatus?.() || []).length} review round(s)`,observedAt:new Date().toISOString()};
        this.send(p,p.ambient);
      }
      if (this.getStatus(p).market !== pad.market) return;
      this.send(p, {
        type: "pulse",
        market: pad.market,
        // A live chart (SOL / BTC / ETH from CoinGecko, call-subscriber.mjs) carries its own price; the pad labels it.
        price: chart.live === true && chart.symbol === pad.market ? chart.price : pad.price,
        live: chart.live === true && chart.symbol === pad.market,
        change24h: chart.symbol === pad.market ? chart.change24h : null,
        // A live window is 120 closes (30 min of 15 s buckets); other feeds keep their 48.
        closes: chart.symbol === pad.market ? chart.closes?.slice(chart.live === true ? -120 : -48) || [] : [],
        window: chart.live === true && chart.symbol === pad.market ? chart.window : undefined,
        // An hourly chart's data credit ("GECKOTERMINAL"), drawn under it on the pad; a live chart labels itself.
        credit: chart.live !== true && chart.symbol === pad.market && chart.closes?.length ? chart.credit : undefined,
        unrealised: pad.unrealised,
        positions: pad.positions,
        positionDetails: pad.positionDetails,
        chainOk: pad.chainOk,
        spentToday: pad.spentToday,
        dayLimit: pad.dayLimit,
        hoursState: pad.hoursState,
        hoursNote: pad.hoursNote,
        nyTime: pad.nyTime,
        marketOpen: pad.marketOpen,
      });
    } catch {
      this.send(p, {
        type: "pulse",
        price: null,
        change24h: null,
        unrealised: null,
        closes: [],
      });
    } finally {
      p.pulseBusy = false;
    }
  }
  setOptions(value) {
    const next = { ...this.options, ...value };
    next.tiltGuard=validateTilt(next.tiltGuard);
    next.sounds=validateSounds(next.sounds);
    for (const k of Object.keys(next))
      if (!(k in this.options)) throw Error("unknown pad setting");
    if (
      !Number.isFinite(next.liqGuardPct) || next.liqGuardPct<=0 || next.liqGuardPct>100 ||
      !Number.isFinite(next.holdThreshold) ||
      next.holdThreshold < 0 ||
      next.holdThreshold > 1000000 ||
      !Number.isInteger(next.brightness) ||
      next.brightness < 1 ||
      next.brightness > 255
    )
      throw Error("invalid pad settings");
    for (const k of [
      "legacyV1",
      "allowBlindSigning",
      "ambient",
      "night",
      "highContrast",
      "speakAmounts",
      "leftHanded",
      "usbDebug",
    ])
      if (typeof next[k] !== "boolean") throw Error("invalid pad setting");
    mkdirSync(this.stateDir, { recursive: true });
    writeFileSync(
      path.join(this.stateDir, "pad-options.json"),
      JSON.stringify(next),
      { mode: 0o600 },
    );
    this.options = next;
    for (const p of this.peers)
      if (p.device) this.send(p, { type: "config", ...next });
    return next;
  }
  pair({ device, pk, xpk, code }) {
    const candidate = this.pendingPairings.get(device);
    if (
      !candidate ||
      candidate.pk !== pk ||
      candidate.xpk !== xpk ||
      !/^\d{6}$/.test(code)
    )
      throw Error("scan device QR and enter its current code");
    const previous = this.pairings.get(device);
    this.pairings.set(device, { pk, xpk, code });
    for (const p of this.peers)
      if (p.candidate?.device === device && !p.verified) {
        if (p.handshake && previous?.code === code) continue;
        p.secure = null;
        p.handshake = null;
        this.startPair(p, p.candidate);
      }
    return { ok: true };
  }
  /** The pad behind a verified session announced itself again (Dec 15 hardware: a panic reboot, and four link resets
   * with the board still up). Drop that session's state and let the caller re-pair from the pinned pairing on the same
   * transport, so the pad is back within a round trip. Only the same paired identity with a fresh nonce counts: a
   * replayed or foreign hello leaves the live session alone (returns false). */
  sessionLost(p, hello) {
    const pin = this.pairings.get(p.device);
    if (hello.device !== p.device || hello.nonce === p.candidate?.nonce || !pin || pin.pk !== hello.pk || pin.xpk !== hello.xpk)
      return false;
    p.sessionRequest?.reject(Error("pad restarted during signing"));
    p.sessionRequest = null;
    p.clearReview = null;
    p.displayed = null;
    p.verified = false;
    p.secure = null;
    p.handshake = null;
    p.sendQueue = [];
    p.audioQueue = [];
    p.ttsState = null;
    delete p.marketMenu;
    for (const s of p.streams.values()) s.live?.abort();
    p.streams.clear();
    p.last = Date.now();
    this.emit("diagnostic", `pad ${p.device} restarted its ${p.name} session; re-pairing`);
    this.signals?.publish({ type: "pad_link", ...this.snapshot(), restarted: { device: p.device, link: p.name } });
    return true;
  }
  startPair(p, m) {
    if (p.handshake && Date.now() - p.handshake.at < 10000 &&
        p.handshake.candidate.nonce === m.nonce) return;
    const pin = this.pairings.get(m.device);
    if (!pin || pin.pk !== m.pk || pin.xpk !== m.xpk) return;
    p.handshake = { keys: keypair(), challenge: challenge(), candidate: m, at: Date.now() };
    const h = p.handshake;
    h.text = transcript(
      m.device,
      m.xpk,
      rawPublic(h.keys.publicKey),
      h.challenge,
      m.nonce,
    );
    h.session = sessionKeys(h.keys.privateKey, m.xpk, pin.code, h.text);
    this.send(p, {
      v: 2,
      type: "pair",
      deskpk: rawPublic(h.keys.publicKey),
      challenge: h.challenge,
      nonce: m.nonce,
    });
  }
  signal(p, e) {
    if(p.secure && p.verified && Number(p.firmware?.split('.')[0])>=4 && ['awaiting','accepted','signed','executed','refused','expired','failed'].includes(e.state)){
      const s=e.proposal.signal,v=e.proposal.verdict;
      this.send(p,{type:'journal_decision',signalId:e.id,side:String(s.side || '').slice(0,32),market:String(s.symbol || s.market || '').slice(0,96),
        sizeUsd:v.sizeUsd,venue:String(e.receipt?.venue || e.proposal.routing?.best?.venue || s.venue || '').slice(0,32),state:e.state,
        signature:e.receipt?.signature || '',reason:String(e.error || e.ruleId || v.why?.join('; ') || '').slice(0,192)});
    }
    if(e.proposal.signal.source==='pad-flatten')return; // One plan review; child IDs are signing grants, not new trade prompts.
    const remainingMs = Math.max(0, e.expiresAt - Date.now());
    if (this.killed.has(p.device)) return;
    if (e.state === "awaiting") {
      const { signal: s, verdict: v, routing } = e.proposal;
      let trusted;
      try {
        trusted = trustedSignal(e);
      } catch {
        if (p.secure) {
          this.send(p, {
            type: "error",
            code: "QUOTE_REQUIRED",
            fix: "Refresh the executable quote and fees",
          });
          return;
        }
      }
      const fp = trusted ? fingerprint(trusted) : undefined;
      p.displayed = {
        id: e.id,
        fingerprint: fp,
        size: Number(trusted?.size || v.sizeUsd),
      };
      this.send(p, {
        type: "signal",
        signalId: e.id,
        state: e.state,
        remainingMs,
        autoAccept: !!v.autoAccept,
        market: s.symbol,
        // The ticket's title in words (firmware shows it instead of the market in hand): an outcome market's name,
        // else the symbol without its mint.
        title: s.marketName || (String(s.symbol || "").startsWith("pmamm:") ? "Outcome" : String(s.symbol || "").split("@")[0]),
        side: s.side,
        sizeUsd: v.sizeUsd,
        reduceOnly:s.reduceOnly===true,
        reducePct:s.reducePct,
        venue: trusted?.venue || routing?.best?.venue || s.venue || "",
        why: (v.why || []).join("; ").slice(0, 180),
        // "Take this trade?": who raised it (the source badge) and the strategy's own line (the Why row).
        source: signalSource(s),
        reason: signalReason(s),
        trusted,
        fingerprint: fp,
        holdThreshold: this.options.holdThreshold,
      });
    } else {
      if (p.displayed?.id === e.id) p.displayed = null;
      this.send(p, {
        type: "signal_state",
        signalId: e.id,
        state: e.state,
        reason: String(e.error || e.ruleId || e.proposal.verdict.why?.join("; ") || "").slice(0,192),
        remainingMs,
        autoAccept: !!e.automatic,
      });
    }
  }
  /** An automatic trade happened (the autopilot, an auto-accepted rule): every verified pad shows a short notice,
   * "Autopilot bought $5 SOL". Pass the signals entry, or {signalId, state, side, symbol, sizeUsd, venue, source,
   * reason}. Information only: nothing here can trade. Returns how many pads were told. */
  autoTrade(info = {}) {
    const s = info.proposal?.signal, v = info.proposal?.verdict;
    const record = {
      type: "auto_trade",
      signalId: String(info.signalId ?? info.id ?? "").slice(0, 64),
      state: String(info.state || "").slice(0, 24),
      side: String(info.side ?? s?.side ?? "").toUpperCase(),
      symbol: String(info.symbol ?? s?.symbol ?? s?.market ?? "").slice(0, 96),
      sizeUsd: Number(info.sizeUsd ?? v?.sizeUsd ?? s?.sizeUsd),
      venue: String(info.venue ?? info.receipt?.venue ?? info.proposal?.routing?.best?.venue ?? s?.venue ?? "").slice(0, 32),
      source: s ? signalSource(s) : signalSource({ source: info.source, agent: info.agent ?? info.source }),
      reason: signalReason(s || info),
    };
    if (!["BUY", "SELL", "LONG", "SHORT"].includes(record.side) || !record.symbol || !(record.sizeUsd >= 0))
      throw Error("auto_trade needs side, symbol and sizeUsd");
    let told = 0;
    for (const p of this.peers)
      if (p.secure && p.verified && this.preferred(p.device) === p) { this.send(p, record); told++; }
    return told;
  }
  startFlatten(p) {
    if(!(Number(p.firmware?.split('.')[0])>=4) || !this.flatten)return;
    this.flatten.begin(p.device).then(record=>{if(record && this.peers.has(p)){p.flatten=record;this.send(p,record);}})
      .catch(error=>this.signals?.publish({type:'flatten_error',device:p.device,error:error.message}));
  }
  killedInput(p,m) {
    const id=p.sessionRequest?.signalId || p.sessionRequest?.flattenSignal || p.clearReview?.id;
    const review=['session_state','session_signature','clear_approval'].includes(m.type) && this.flatten?.allows(id,this.signals?.get(id)?.proposal,p.device);
    return ['ping','tilt_state','earcon','journal_begin','journal_entry','journal_end','pad_view'].includes(m.type) || review || (m.type==='key' && ['flatten:yes','flatten:no'].includes(m.action));
  }
  sessionPeer(device,signalId) {
    for(const p of this.peers)if(p.clearReview && Date.now()>=p.clearReview.expiresAt)p.clearReview=null;
    const candidates=[...this.peers].filter(p=>p.secure && p.verified && this.preferred(p.device)===p && (!this.killed.has(p.device) || this.flatten?.allows(signalId,this.signals?.get(signalId)?.proposal,p.device)) && Date.now()-p.last<15000 && (!device || p.device===device));
    if(candidates.length!==1)throw Error("Setup required: select one paired, online, rearmed pad");
    return candidates[0];
  }
  waitSession(p, expected, send, timeoutMs=120000, timeoutMessage="pad signing timed out; debit may remain reserved") {
    if(p.sessionRequest || p.clearReview)throw Error("pad busy reviewing a transaction");
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(Error(timeoutMessage)),timeoutMs);
      timer.unref();
      const finish=(error,value)=>{clearTimeout(timer);if(p.sessionRequest?.finish===finish)p.sessionRequest=null;error?reject(error):resolve(value);};
      p.sessionRequest={...expected,secure:p.secure,finish,reject:error=>finish(error)};
      try{send();}catch(error){finish(error);}
    });
  }
  approveCrew(device,prepared,expiresAt) {
    const p=this.sessionPeer(device);
    if(prepared.request?.cosign!==true || prepared.request.sign===true || expiresAt<=Date.now())throw Error("invalid crew request");
    return this.waitSession(p,{type:"crew_approval",signalId:prepared.request.signalId,messageHash:prepared.messageHash},()=>{
      for(const frame of prepared.frames)this.send(p,frame.type==="clear_begin"?{...frame,signalId:prepared.request.signalId,remainingMs:Math.min(prepared.request.remainingMs,expiresAt-Date.now())}:frame);
    },Math.max(1,expiresAt-Date.now()));
  }
  cancelCrew(device,signalId) {
    for(const p of this.peers)if(p.device===device && p.sessionRequest?.type==="crew_approval" && p.sessionRequest.signalId===signalId){
      p.sessionRequest.reject(Error("crew round closed"));
      if(p.secure && p.verified)this.send(p,{type:"clear_cancel"});
    }
  }
  priceAlerts(device,alerts) {
    if(alerts!==undefined)alerts=validatePriceAlerts(alerts);
    const p=this.sessionPeer(device),requestId=randomUUID();
    // The pad answers at once (xorrpad.ino priceAlerts.message). A pad that does not must not hold the session slot, and
    // with it every signature, for the 120 s a signing review gets (Dec 16 sweep: GET /pad/price-alerts hung 120 s).
    return this.waitSession(p,{type:"price_alerts_state",requestId},()=>this.send(p,{type:"price_alerts",requestId,...(alerts===undefined?{}:{alerts})}),
      15000,"the pad did not answer the price-alerts request in 15 s");
  }
  sessionStatus(device,signalId) {
    const p=this.sessionPeer(device,signalId),requestId=randomUUID();
    // The wallet card and session-policy controls read the same public state.
    // Share only an in-flight status read; policy/signature requests stay exclusive.
    if(p.sessionStatusRead?.secure===p.secure)return p.sessionStatusRead.promise;
    const read={secure:p.secure};
    read.promise=this.waitSession(p,{type:"session_state",requestId,flattenSignal:signalId},()=>this.send(p,{type:"session_status",requestId,signalId}))
      .finally(()=>{if(p.sessionStatusRead===read)delete p.sessionStatusRead;});
    p.sessionStatusRead=read;
    return read.promise;
  }
  configureSession(device,policy) {
    const p=this.sessionPeer(device),requestId=randomUUID();
    return this.waitSession(p,{type:"session_state",requestId},()=>this.send(p,{type:"session_policy",requestId,policy}));
  }
  async signSession(device,input) {
    assertSigningCluster(input.cluster);
    const p=this.sessionPeer(device,input.signalId),secure=p.secure;
    if(p.sessionRequest || p.clearReview)throw Error("pad busy reviewing a transaction");
    const prepared=await prepareClearSign({...input,sign:true});
    if(this.sessionPeer(p.device,input.signalId)!==p || p.secure!==secure)throw Error("pad connection changed");
    if(prepared.frames.length+(p.sendQueue?.length||0)>128)throw Error("pad busy");
    return this.waitSession(p,{type:"session_signature",signalId:input.signalId,messageHash:prepared.messageHash},()=>{
      for(const frame of prepared.frames)this.send(p,frame.type==='clear_begin'?{...frame,signalId:input.signalId}:frame);
    });
  }
  async clearSign(device, input) {
    const p=this.sessionPeer(device),secure=p.secure;
    if(p.sessionRequest || p.clearReview)throw Error("pad busy reviewing a transaction");
    const prepared=await prepareClearSign({...input,sign:false});
    if(this.sessionPeer(p.device)!==p || p.secure!==secure)throw Error("pad connection changed during review preparation");
    if(p.sessionRequest || p.clearReview)throw Error("pad busy reviewing a transaction");
    if(prepared.frames.length+(p.sendQueue?.length||0)>128)throw Error("pad busy; retry clear signing");
    p.clearReviewSession=secure;
    p.clearReview={id:input.signalId,fingerprint:prepared.fingerprint,messageHash:prepared.messageHash,expiresAt:Date.now()+prepared.request.remainingMs};
    for(const frame of prepared.frames)this.send(p,frame);
    return {ok:true,fingerprint:prepared.fingerprint,messageHash:prepared.messageHash};
  }
  /** A pad's serial diagnostics ("# " lines over USB, on when the usbDebug option is set). Printed with
   * XORR_PAD_SERIAL_LOG=1; the desk trace overrides this to log every line. */
  serialText(p, text) {
    if (process.env.XORR_PAD_SERIAL_LOG === "1") console.log(`[serial ${new Date().toISOString().slice(11, 19)}] ${text.replace(/^#\s?/, "")}`);
  }
  /** Debug console commands for the paired pad (usbDebug on): read-only ones and "press <key> [ms]". The firmware
   * refuses a remote YES and a call's agree/fade; BUY/SELL are refused here while any auto-accept is on, because a
   * decision they open would then fill without YES. */
  debugCommand(device, command, { autoAccept = false } = {}) {
    if (!this.options.usbDebug) throw Error("Setup required: turn on the pad option usbDebug (POST /pad/options)");
    const c = String(command || "").trim();
    if (!/^(press [a-z:]+( \d{2,4})?|chime [a-z_]+|rearm|screen|status|pad|map|heap)$/.test(c)) throw Error("debug command not allowed");
    if (/^press (yes|long|short)\b/.test(c)) throw Error("remote presses never send YES or a trade side");
    if (/^press (buy|sell)\b/.test(c) && autoAccept) throw Error("BUY/SELL refused: auto-accept is on, a decision would fill without YES");
    const peers = [...this.peers].filter((p) => (!device || p.device === device) && p.secure && p.verified);
    if (!peers.length) throw Error("connect the paired pad");
    for (const p of peers) this.send(p, { type: "debug", command: c });
    return { ok: true, sent: peers.length, command: c };
  }
  rearm(device) {
    const peers = [...this.peers].filter(
      (p) => p.device === device && p.secure && p.verified,
    );
    if (!peers.length) throw Error("connect the paired pad");
    this.flatten?.cancel(device);
    for (const p of peers) {
      p.rearmUntil = Date.now() + 15000;
      this.send(p, { type: "rearm_request" });
      this.send(p,this.getStatus(p));
    }
    this.signals?.publish({type:'pad_link',...this.snapshot()});
    return { ok: true, pending: "Hold YES on the pad for 800ms" };
  }
  setProfiles(profiles) {
    if (!Array.isArray(profiles) || !profiles.length || profiles.length > 8)
      throw Error("one to eight profiles required");
    const names = new Set();
    const next = profiles.map((p) => {
      if (
        typeof p.name !== "string" ||
        !p.name.length ||
        p.name.length > 20 ||
        names.has(p.name) ||
        !Array.isArray(p.layers) ||
        p.layers.length !== 3
      )
        throw Error("invalid profile");
      names.add(p.name);
      return { name: p.name, layers: p.layers.map(validateKeymap) };
    });
    mkdirSync(this.stateDir, { recursive: true });
    writeFileSync(
      path.join(this.stateDir, "pad-profiles.json"),
      JSON.stringify(next),
      { mode: 0o600 },
    );
    this.profiles = next;
    for (const p of this.peers)
      if (p.secure && p.verified) this.syncProfiles(p);
    return next;
  }
  syncProfiles(p) {
    if (!this.profiles.length) return;
    this.send(p, { type: "profiles", names: this.profiles.map((p) => p.name) });
    this.profiles.forEach((v, profile) =>
      v.layers.forEach((map, layer) =>
        this.send(p, { type: "profile_map", profile, layer, map }),
      ),
    );
  }
  selectProfile({ device, profile, layer }) {
    if (
      !Number.isInteger(profile) ||
      profile < 0 ||
      profile >= this.profiles.length ||
      !Number.isInteger(layer) ||
      layer < 0 ||
      layer > 2
    )
      throw Error("invalid profile selection");
    const peers=[...this.peers].filter(p=>p.device===device&&p.secure&&p.verified);if(!peers.length)throw Error("connect the paired pad");
    for (const p of peers)this.send(p,{type:"profile_select",profile,layer});
    return { ok: true };
  }
  async abilityRequest(p,message) {
    if(!p.secure || !p.verified || this.preferred(p.device)!==p)throw Error("Paired encrypted device required");
    const secure=p.secure,id=randomUUID();
    return new Promise((resolve,reject)=>{
      const finish=(error,value)=>{clearTimeout(timer);this.off("ability",done);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>finish(Error("Ability response timeout; reconnect and check pad status")),15000);
      const done=e=>{
        if(e.peer!==p || e.message.id!==id)return;
        if(p.secure!==secure || !p.verified || this.preferred(p.device)!==p)return finish(Error("Ability connection changed"));
        e.message.ok?finish(null,e.message):finish(Error(e.message.error||"Ability refused"));
      };
      this.on("ability",done);
      try{this.send(p,{...message,id});}catch(error){finish(error);}
    });
  }
  async abilities(device,command={type:"ability_status"}) {
    const p=this.sessionPeer(device);
    if(p.abilityBusy)throw Error("Ability install already running");
    return this.abilityRequest(p,command);
  }
  async installAbility(device,slot,bundle) {
    if(!Number.isInteger(slot)||slot<0||slot>1)throw Error("Choose ability slot 0 or 1");
    const wasm=verifyAbility(bundle),p=this.sessionPeer(device),secure=p.secure;
    if(p.abilityBusy || p.updating || p.sessionRequest || p.clearReview)throw Error("Pad is busy");
    p.abilityBusy=true;
    try{
      const exchange=message=>{if(p.secure!==secure)throw Error("Ability connection changed");return this.abilityRequest(p,message);};
      const status=await exchange({type:"ability_status"});verifyAbility(bundle,status.developerPublicKey);
      await exchange({type:"ability_begin",slot,manifest:bundle.manifest});
      for(let offset=0;offset<wasm.length;offset+=256)await exchange({type:"ability_chunk",offset,data:wasm.subarray(offset,offset+256).toString("hex")});
      await exchange({type:"ability_end"});return exchange({type:"ability_status"});
    }finally{p.abilityBusy=false;}
  }
  async otaChannel(device, channel) {
    if (channel !== undefined && !['stable','beta'].includes(channel)) throw Error('Choose stable or beta');
    const p = this.sessionPeer(device);
    if (p.updating || p.abilityBusy || p.clearReview || p.sessionRequest) throw Error('Pad is busy');
    const result = await this.otaRequest(p, {type: channel === undefined ? 'ota_status' : 'ota_channel', channel});
    p.otaChannel = result.channel;
    return result;
  }
  otaRequest(p, message) {
    const id = randomUUID(), secure = p.secure;
    return new Promise((resolve,reject) => {
      const finish = (error, value) => { clearTimeout(timer); this.off('ota', done); error ? reject(error) : resolve(value); };
      const timer = setTimeout(() => finish(Error('OTA response timeout')), 15000);
      const done = e => {
        if(e.peer !== p || e.message.id !== id) return;
        if(p.secure !== secure || !p.verified || this.preferred(p.device) !== p) return finish(Error('OTA connection changed'));
        e.message.ok ? finish(null,e.message) : finish(Error(e.message.error || 'OTA refused'));
      };
      this.on('ota',done);
      try { this.send(p,{...message,id}); } catch(error) { finish(error); }
    });
  }
  async update(device, manifest, image, publicKey, patch) {
    verifyManifest(manifest, image, publicKey);
    if (patch) verifyPatch(manifest, patch, publicKey);
    const p = [...this.peers]
      .filter((p) => p.device === device && p.secure && p.verified)
      .sort(
        (a, b) =>
          ["usb", "ble", "wifi"].indexOf(a.name) -
          ["usb", "ble", "wifi"].indexOf(b.name),
      )[0];
    if (!p) throw Error("secure device connection required");
    if (p.updating || p.abilityBusy || p.clearReview || p.sessionRequest) throw Error("Pad is busy");
    const secure = p.secure;
    if (manifest.channel !== undefined) {
      const status = await this.otaChannel(device);
      if (!otaEligible(manifest, device, status.channel)) throw Error('OTA channel or rollout excludes this pad');
    }
    const delta = !!(patch && manifest.delta && p.firmware === manifest.delta.fromVersion);
    const payload = delta ? patch : image;
    if(p.updating || p.abilityBusy || p.clearReview || p.sessionRequest || p.secure !== secure || this.preferred(device) !== p) throw Error('OTA connection changed');
    p.updating = true;
    p.otaStatus = {
      version: manifest.version,
      progress: 0,
      state: "uploading",
    };
    let lastProgress;
    const progress = () => {
      const value = `${p.otaStatus.state}:${p.otaStatus.progress}`;
      if (value !== lastProgress) this.signals?.publish({ type: "ota_progress", device, ...p.otaStatus });
      lastProgress = value;
    };
    progress();
    const exchange = message => {
      if(p.secure !== secure || !p.verified || this.preferred(device) !== p) throw Error('OTA connection changed');
      return this.otaRequest(p,message);
    };
    try {
      await exchange({ type: "ota_begin", manifest, delta });
      for (let offset = 0; offset < payload.length; offset += 512) {
        await exchange({
          type: "ota_chunk",
          offset,
          data: payload.subarray(offset, offset + 512).toString("base64"),
        });
        p.otaStatus.progress = Math.floor(
          (Math.min(payload.length, offset + 512) * 100) / payload.length,
        );
        progress();
      }
      await exchange({ type: "ota_end" });
      p.otaStatus.state = "rebooting";
      progress();
      return { ok: true };
    } catch (e) {
      p.otaStatus.state = "error";
      p.otaStatus.error = e.message;
      progress();
      throw e;
    } finally {
      p.updating = false;
    }
  }
  forward(e) {
    for (const p of this.peers)
      if (p.device && (!p.secure || p.verified)) {
        if (e.type === "scan") {
          p.scan={...scanRecord({summary:e.summary,markets:e.markets,signals:e.top?[e.top]:[]}),setupCount:e.setupCount,loadingCount:e.loadingCount,checkedCount:e.checkedCount,unavailableCount:e.unavailableCount,at:e.at};p.scanAt=Date.now();
          this.send(p,p.scan);
        }
        if (e.type === "signal") this.signal(p, e.signal);
        if (e.type === "receipt")
          this.send(p, {
            type: "receipt",
            signalId: e.id || e.signalId,
            // Confirmed receipts alone supply realized PnL. Quotes/marks never do.
            ...tiltReceipt(e.receipt,this.signals?.get?.(e.id || e.signalId || e.receipt.signalId)?.proposal?.signal,p.firmware),
            ...(() => { const sig = this.signals?.get?.(e.id || e.signalId || e.receipt.signalId)?.proposal?.signal;
              return sig ? { side: String(sig.side || "").slice(0, 8), symbol: String(sig.symbol || "").slice(0, 24) } : {}; })(),
          });
        if (e.type === "speech_error" && e.text && (!e.device || p.device === e.device))
          this.send(p,{type:"reply",text:e.text.slice(0,2000),headline:replyHeadline(e.text).slice(0,48),voiceOff:e.voiceOff});
        // The reply's words: with the first audio chunk, or before any audio when the voice renders slowly (Chatterbox).
        if ((e.type === "speech_text" || (e.type === "speech_chunk" && e.seq === 0 && !e.shown)) && e.text)
          this.send(p, { type: "reply", text: e.text.slice(0, 2000), headline: replyHeadline(e.text).slice(0, 48) });
        if (e.type === "speech_chunk")
          this.audioChunk(p, Buffer.from(e.pcm, "base64"), e);
        if (e.type === "speech" && e.pcm)
          this.audio(p, Buffer.from(e.pcm, "base64"));
      }
  }
  audioChunk(p, pcm, { stream, seq, end }) {
    if (!p.secure || p.name !== "ble") {
      this.send(p, {
        type: "tts",
        stream,
        seq,
        end,
        sampleRate: 16000,
        pcm: pcm.toString("base64"),
      });
      return;
    }
    if (seq === 0) {
      p.ttsState = { stream, pending: Buffer.alloc(0), seq: 0 };
      p.opusEncoder ||= new OpusScript(16000, 1, OpusScript.Application.VOIP);
      p.opusEncoder.encoderCTL(4028); // OPUS_RESET_STATE
      p.opusEncoder.encoderCTL(4002, 24000);
      p.opusEncoder.encoderCTL(4006, 0); // bounded 60-byte, 20 ms CBR packets
    }
    const s = p.ttsState;
    if (!s || s.stream !== stream) return;
    s.pending = Buffer.concat([s.pending, pcm]);
    while (s.pending.length >= 640 || (end && s.pending.length)) {
      const frame = Buffer.alloc(640);
      s.pending.copy(frame, 0, 0, 640);
      s.pending = s.pending.subarray(Math.min(640, s.pending.length));
      const data = Buffer.from(p.opusEncoder.encode(frame, 320)).toString(
        "base64",
      );
      this.send(p, {
        type: "tts",
        stream,
        seq: s.seq++,
        end: false,
        sampleRate: 16000,
        codec: "opus",
        data,
      });
    }
    if (end) {
      this.send(p, {
        type: "tts",
        stream,
        seq: s.seq++,
        end: true,
        sampleRate: 16000,
        codec: "opus",
        data: "",
      });
      p.ttsState = null;
    }
  }
  audio(p, pcm) {
    const stream = randomUUID();
    let seq = 0;
    for (let i = 0; i < pcm.length; i += 512)
      this.audioChunk(p, pcm.subarray(i, i + 512), {
        stream,
        seq: seq++,
        end: i + 512 >= pcm.length,
      });
  }
  async request(route, body, raw = false) {
    const response = await fetch(this.baseUrl + route, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(raw ? {"x-pad-text-reply": "1"} : {}),
        "content-type": raw ? "application/octet-stream" : "application/json",
      },
      body: raw ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(raw && route === "/voice" ? voiceDeadlineMs() : 65000),
    });
    if (raw && response.ok) return {
      pcm: Buffer.from(await response.arrayBuffer()),
      text: decodeURIComponent(response.headers.get("x-reply") || ""),
      voiceOff: response.headers.get("x-voice-off") || "",
      brain: response.headers.get("x-brain") || "",
      action: response.headers.get("x-action") || "",
    };
    const result = await response.json();
    if (!response.ok || result.ok === false || result.execution?.ok === false)
      throw new Error(
        result.error || result.execution?.error || `backend ${response.status}`,
      );
    return result;
  }
  async ingress(p, m) {
    if (!this.peers.has(p)) return;
    // Any frame proves the link is alive. Without this, a Wi-Fi pad that is still pairing (no encrypted frame yet)
    // ages past maintain()'s 15 s cut-off and is dropped between our pair challenge and its proof.
    if (!p.secure) p.last = Date.now();
    if (p.secure && m.v !== 2) throw Error("encrypted frame required");
    // The pad keeps announcing itself every 5 s until it opens the desk's "ready". Over Wi-Fi polling that hello
    // can land between its pair proof and our ready: ignore it while the fresh handshake (< 10 s) completes,
    // instead of failing it as a bad encrypted frame and dropping the peer mid-pairing.
    if (m.v === 2 && m.type === "hello" && p.secure && !p.verified && Date.now() - p.handshake?.at < 10000) return;
    if (m.v === 2) {
      // A hello on an established session: the pad lost it (a reboot, or its link reset) and can no longer open our
      // frames. It re-pairs on this same transport at once (sessionLost), not after the 15 s watchdog.
      const restarted = m.type === "hello" && p.secure && p.verified;
      if (m.type === "hello" && (!p.secure || restarted ||
          (!p.verified && Date.now() - p.handshake?.at >= 10000))) {
        const hello = p.name === "usb" ? checkCRC(m) : m;
        if (
          !["2.0.0","3.0.0","4.0.0"].includes(hello.fw) ||
          !/^\w[\w-]{0,63}$/.test(hello.device) ||
          !/^[0-9a-f]{64}$/.test(hello.pk) ||
          !/^[0-9a-f]{64}$/.test(hello.xpk) ||
          !/^[0-9a-f]{64}$/.test(hello.nonce)
        )
          throw Error("invalid v2 identity");
        if (restarted && !this.sessionLost(p, hello)) return;
        p.attestation = attestationState();
        p.candidate = hello;
        if (p.secure) {
          p.secure = null;
          p.handshake = null;
          p.sendQueue = [];
        }
        this.pendingPairings.set(hello.device, hello);
        this.startPair(p, hello);
        return;
      }
      if (m.type === "pair_proof" && p.handshake && !p.secure) {
        const proof = p.name === "usb" ? checkCRC(m) : m;
        const h = p.handshake;
        if (Date.now() - h.at >= 10000) throw Error("pairing challenge expired");
        if (!verifyHandshake(h.text, proof.signature, h.candidate.pk))
          throw Error("device identity mismatch");
        p.attestation = verifyDeviceAttestation({
          certificate: proof.certificate, signature: proof.attestationSignature,
        }, { device: h.candidate.device, deviceKey: h.candidate.pk, context: h.text }, this.factoryRoots);
        p.secure = new SecureSession(h.session.desk, h.session.pad, {
          serial: p.name === "usb",
        });
        p.device = h.candidate.device;
        p.firmware = h.candidate.fw;
        this.send(p, { type: "ready", ...this.options });
        return;
      }
      if (!p.secure) throw Error("pairing required");
      try {
        m = p.secure.open(m);
      } catch (e) {
        if (e.message === "replayed frame") {
          this.send(p, { type: "ack" });
          return;
        }
        throw e;
      }
      p.last = Date.now();
      if (m.type !== "ack") this.send(p, { type: "ack" });
      this.flush(p);
      if (m.type === "ack") return;
      if (m.type === "ready") {
        if (p.verified) throw Error("session already ready");
        if (typeof m.killed !== "boolean") throw Error("kill latch state required");
        p.verified = true;
        if (m.killed) this.killed.add(p.device);
        if (this.killed.has(p.device)) {
          await this.request("/key", { id: "kill" });
          this.send(p, { type: "kill_sync" });
          this.startFlatten(p);
        }
        this.pendingPairings.delete(p.device);
        this.signals?.publish({ type: "pad_link", ...this.snapshot() });
        this.send(p, { type: "keymap", ...this.keymap });
        this.send(p, { type: "config", ...this.options });
        this.send(p, this.getStatus(p));
        this.syncProfiles(p);
        if(this.isPredictor(p))this.predictPulse(p);
        for (const e of this.signals?.list() || [])
          if (e.state === "awaiting") this.signal(p, e);
        p.last = Date.now();
        return;
      }
      if (!p.verified) throw Error("encrypted ready required");
      if (m.type === "telemetry") {
        p.telemetry = m;
        this.signals?.publish({
          type: "pad_telemetry",
          device: p.device,
          telemetry: m,
        });
        p.last = Date.now();
        return;
      }
      if (m.type === "crash") {
        if (!Number.isInteger(m.offset) || m.offset < 0 ||
            !Number.isInteger(m.size) || m.size < 1 || m.size > 262144 ||
            typeof m.dump !== "string" || !/^[a-f0-9]{64}$/.test(m.dump) ||
            typeof m.data !== "string" || m.data.length > 684 ||
            typeof m.end !== "boolean" ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(m.data))
          throw Error("invalid crash chunk");
        const chunk = Buffer.from(m.data, "base64");
        if (!chunk.length || chunk.length > 512 || m.offset+chunk.length > m.size ||
            m.end !== (m.offset+chunk.length === m.size)) throw Error("crash size limit");
        if (m.offset === 0) p.crash = { dump: m.dump, size: m.size, offset: 0, chunks: [] };
        const c = p.crash;
        if (!c || c.dump !== m.dump || c.size !== m.size || c.offset !== m.offset)
          throw Error("crash order");
        c.chunks.push(chunk);c.offset += chunk.length;
        if (m.end) {
          const image = Buffer.concat(c.chunks);
          p.crash = null;
          if (createHash("sha256").update(image).digest("hex") !== m.dump)
            throw Error("crash checksum");
          const dir = path.join(this.stateDir,"crashes");
          mkdirSync(dir,{recursive:true,mode:0o700});
          const file = path.join(dir, p.device+"-"+m.dump+".coredump");
          const temporary = file+"."+randomUUID()+".tmp";
          let fd;
          try {
            fd=openSync(temporary,"wx",0o600);writeFileSync(fd,image);fsyncSync(fd);
            closeSync(fd);fd=undefined;renameSync(temporary,file);
            fd=openSync(dir,"r");fsyncSync(fd);closeSync(fd);fd=undefined;
          } finally {
            if(fd !== undefined) closeSync(fd);
            try {unlinkSync(temporary);} catch(e) {if(e.code!=="ENOENT")throw e;}
          }
          this.send(p,{type:"crash_saved",dump:m.dump,size:m.size});
        }
        return;
      }
      if (m.type === "ability_result") {
        this.emit("ability", { peer: p, message: m });
        return;
      }
      if (m.type === "ota_result") {
        this.emit("ota", { peer: p, message: m });
        return;
      }
      if (m.type === "speak_amount") {
        if (m.signalId !== p.displayed?.id)
          throw Error("displayed signal required");
        await this.speak?.(`Confirm ${p.displayed.size} dollars`);
        return;
      }
      if (m.type === "factory_result") {
        if(m.pk!==p.candidate.pk||!verifyHandshake(m.payload,m.signature,m.pk)||JSON.parse(m.payload).serial!==p.device)throw Error("invalid factory signature");
        this.signals?.publish({
          type: "factory_result",
          device: p.device,
          result: m,
        });
        return;
      }
      if (m.type === "profile_state") {
        if (typeof m.ok !== "boolean" || !Number.isInteger(m.profile) ||
            m.profile < 0 || m.profile > 7 || !Number.isInteger(m.layer) ||
            m.layer < 0 || m.layer > 2) throw Error("invalid profile state");
        p.profileState = { ok: m.ok, profile: m.profile, layer: m.layer };
        if(this.isPredictor(p) || p.predict?.enabled)this.predictPulse(p);
        this.signals?.publish({ type: "pad_profiles", device: p.device, ...p.profileState });
        return;
      }
      if (m.type === "kill") {
        this.flatten?.cancel(p.device);
        this.killed.add(p.device);
        this.pushStatus(p.device);
        await this.request("/key", { id: "kill" });
        this.pushStatus(p.device);
        this.startFlatten(p);
        this.signals?.publish({type:'pad_link',...this.snapshot()});
        this.send(p, { type: "result", id: m.id, ok: true });
        return;
      }
      if (m.type === "rearm_confirm") {
        if (!Number.isFinite(m.heldMs) || m.heldMs < 800 ||
            !p.rearmUntil || Date.now() >= p.rearmUntil || !this.killed.has(p.device))
          throw Error("rearm hold required");
        p.rearmUntil = 0;
        this.killed.delete(p.device);
        try{if(!this.killed.size)await this.request("/arm",{});}catch(e){this.killed.add(p.device);this.pushStatus(p.device);throw e;}
        this.send(p, { type: "rearm_complete" });
        this.flatten?.cancel(p.device);p.flatten=null;this.pushStatus(p.device);
        this.signals?.publish({type:'pad_link',...this.snapshot()});
        return;
      }
      if (this.killed.has(p.device) && !this.killedInput(p,m)) {
        // Answer the pad's own record (its id, a headline): a throw here would answer the sealed frame, with neither.
        const error = "Killed: re-arm on the pad to trade";
        this.send(p, { type: "result", id: m.id, ok: false, error, headline: errorHeadline(error) });
        return;
      }
    }
    p.last = Date.now();
    if (m.type === "ping") {
      this.send(p, this.getStatus(p));
      return;
    }
    // A PORTFOLIO key can be waiting on this public session-key response.
    // Validate it through receive(), without queueing it behind that same key.
    const sessionReply = ['session_state','session_signature','clear_approval','crew_approval'].includes(m.type) && p.secure;
    const work = sessionReply ? this.receive(p,m) : p.tail.then(() => this.receive(p, m));
    if (!sessionReply) p.tail = work.catch(() => {});
    return work.catch((e) => {
      // Telemetry (the mirrored view, tilt counters, earcons) has no answer on the pad: a refusal is the desk's to log,
      // never a label on the pad's screen (Dec 15: "invalid pad view" covered the CALL page 88 times).
      if (["pad_view", "tilt_state", "earcon"].includes(m.type)) {
        this.emit("diagnostic", `${m.type} from ${p.device || p.name}: ${e.message}`);
        return;
      }
      // A refused frame ends that recording on the desk: its remaining frames are dropped quietly (below), so the pad
      // shows one "Desk busy" instead of a "Refused" for every 20 ms of speech (Dec 16: 60 refusals in 7 s).
      if (m.type === "voice") { if (!m.end && typeof m.stream === "string") p.droppedVoice = m.stream; this.voiceFailed(p, m.id, e); return; }
      this.send(p, {
        type: "result",
        id: m.id,
        ok: false,
        error: e.message,
        headline: errorHeadline(e.message),
        status: e.message.startsWith("Setup required:")
          ? "Setup required"
          : undefined,
      });
    });
  }
  async receive(p, m) {
    if (!this.peers.has(p)) return;
    if (["key", "knob", "voice", "signal_state", "clear_approval", "session_state", "session_signature", "crew_approval", "price_alerts_state"].includes(m.type) &&
        (Date.now() - p.last >= 15000 || this.preferred(p.device) !== p))
      throw Error("inactive transport: nothing will execute");
    if(['journal_begin','journal_entry','journal_end'].includes(m.type)){
      if(!p.secure || !p.verified || this.preferred(p.device)!==p)throw Error('verified journal required');
      const record=journalRecord(p,m);if(record){this.journals.set(p.device,record);this.signals?.publish({type:'pad_journal',device:p.device,revision:record.revision});}return;
    }
    if(m.type==="pad_view") {
      if(!p.secure || !p.verified || this.preferred(p.device)!==p || !['home','ambient','journal','scan','fund','portfolio','outcomes','predict','positions','liq_guard','cooldown','flatten','decision','killed','error','autopilot','limits','alert','perp','perp_fill','prediction','market_tools','call'].includes(m.screen) || !Number.isInteger(m.selected) || m.selected<0 || m.selected>31)throw Error('invalid pad view');
      if(m.millis!=null && (!Number.isInteger(m.millis) || m.millis<0 || m.millis>0xffffffff))throw Error('invalid pad clock');
      p.view={screen:m.screen,selected:m.selected,millis:m.millis,observedAt:new Date().toISOString()};
      this.screenEvent(p);return;
    }
    if(m.type==="earcon") {
      if(!p.secure || !p.verified || this.preferred(p.device)!==p || typeof m.audible!=="boolean" || !Number.isInteger(m.volume) || m.volume<0 || m.volume>100 || !EARCON_KINDS.includes(m.kind))throw Error("verified earcon required");
      this.signals?.publish({type:"pad_earcon",device:p.device,kind:m.kind,id:m.id,audible:m.audible,sounds:{...this.options.sounds,volume:m.volume}});return;
    }
    if(m.type==="tilt_state") {
      if(!p.secure || !p.verified || this.preferred(p.device)!==p)throw Error("verified tilt state required");
      const state=tiltState(m);
      if (!this.tiltStates.has(p.device)) this.tiltStates.set(p.device,null);
      // Failed persistence holds unknown in memory and is retried before ready.
      if (this.tiltStates.get(p.device) === null) {
        mkdirSync(this.stateDir,{recursive:true,mode:0o700});
        writeFileSync(this.tiltFile+'.tmp',JSON.stringify([...this.tiltStates.keys()])+'\n',{mode:0o600});
        renameSync(this.tiltFile+'.tmp',this.tiltFile);
      }
      p.tiltGuard=state;this.tiltStates.set(p.device,state);this.signals?.publish({type:"pad_tilt",device:p.device,tiltGuard:p.tiltGuard});return;
    }
    if (p.secure && this.killed.has(p.device) && !this.killedInput(p,m)) throw Error("Killed: re-arm on the pad to trade");
    if (m.type === "hello") {
      if (
        typeof m.device !== "string" ||
        !/^[\w-]{1,64}$/.test(m.device) ||
        m.fw !== "1.0.0"
      )
        throw new Error("invalid pad hello");
      p.device = m.device;
      p.firmware = m.fw;
      this.signals?.publish({ type: "pad_link", ...this.snapshot() });
      this.send(p, {
        type: "caps",
        heartbeatMs: 5000,
        maxLine: 4096,
        sampleRate: 16000,
      });
      this.send(p, { type: "keymap", ...this.keymap });
      this.send(p, this.getStatus(p));
      for (const e of this.signals?.list() || [])
        if (e.state === "awaiting") this.signal(p, e);
      return;
    }
    if (m.type === "ping") {
      this.send(p, this.getStatus(p));
      return;
    }
    if (!p.device) throw new Error("hello required");
    if (m.type === "keymap_state") {
      this.signals?.publish({ type: "pad", device: p.device, message: m });
      return;
    }
    if(m.type==="crew_approval" || m.type==="price_alerts_state" || m.type==="session_state" || m.type==="session_signature"){
      const pending=p.sessionRequest;
      if(!p.secure || !p.verified || !pending || pending.secure!==p.secure || pending.type!==m.type ||
        (!["crew_approval","session_signature"].includes(m.type)?pending.requestId!==m.requestId:pending.signalId!==m.signalId || pending.messageHash!==m.messageHash) ||
        typeof m.ok!=="boolean")throw Error("unsolicited or stale pad signer response");
      if(m.type==="session_state" && m.ok){p.sessionState=m;}
      if(m.type==="session_signature" && m.ok && (!/^[0-9a-f]{128}$/.test(m.signature) || typeof m.publicKey!=="string"))throw Error("invalid pad signature");
      if(m.type==="crew_approval" && m.ok)verifyCrewApproval({device:p.device,publicKey:p.candidate.pk,name:p.device},{...m,device:p.device},pending.messageHash);
      pending.finish(m.ok?null:Error(m.error || "pad signing refused"),{...m,device:p.device});
      this.signals?.publish({type:"pad_signer",operation:m.type,device:p.device,ok:m.ok,automatic:m.automatic===true,signalId:m.signalId,
        messageHash:m.messageHash,error:m.error,fingerprint:m.messageHash?base58(Buffer.from(m.messageHash,"hex")).slice(0,6):undefined,
        ...publicReview(m)});
      return;
    }
    if(m.type==="clear_approval"){
      const review=p.clearReview;
      if(!p.secure || p.clearReviewSession!==p.secure || !p.verified || !review || Date.now()>=review.expiresAt ||
        m.signalId!==review.id || m.fingerprint!==review.fingerprint || m.messageHash!==review.messageHash ||
        typeof m.accepted!=="boolean" || typeof m.blind!=="boolean" ||
        (m.accepted && (!Number.isInteger(m.heldMs) || m.heldMs<(m.blind?3800:800) || (m.blind && !this.options.allowBlindSigning))))throw Error("clear-sign approval refused");
      p.clearReview=null;
      const approval={type:"clear_approval",device:p.device,...review,accepted:m.accepted,blind:m.blind,error:m.error,...publicReview(m)};
      this.emit("clear_approval",approval);this.signals?.publish(approval);return;
    }
    if (!["key", "knob", "signal_state", "voice"].includes(m.type))
      throw new Error("unsupported pad message");
    if (typeof m.id !== "string" || !/^[\w:-]{1,96}$/.test(m.id))
      throw new Error("event id required");
    const identity = p.device + ":" + m.id;
    if (this.seen.has(identity)) {
      this.send(p, {
        type: "result",
        id: m.id,
        ok: false,
        error: "duplicate event; refresh state",
      });
      return;
    }
    this.seen.set(identity, true);
    if (this.seen.size > 8192) this.seen.delete(this.seen.keys().next().value);
    this.signals?.publish({
      type: "pad",
      device: p.device,
      link: p.name,
      message:
        m.type === "voice"
          ? {
              ...m,
              pcm: undefined,
              data: undefined,
              bytes: Buffer.from(m.pcm || m.data || "", "base64").length,
            }
          : m,
    });
    let summary, headline, botRunning;
    if (m.type === "key") {
      if (String(m.action).startsWith("desk:")) {
        if (!p.secure || !p.verified || this.preferred(p.device) !== p || m.edge !== "down" || this.killed.has(p.device))
          throw Error("Paired pad required");
        if (p.hardwareBusy) throw Error("Desk action pending");
        p.hardwareBusy = true;
        try {
          const record=await this.hardwareAction(m,p);
          this.send(p,{...record,refresh:m.refresh===true});
        }
        catch (e) { this.send(p, {type:"hardware", page:"error", headline:hardwareErrorHeadline(e.message), detail:String(e.message).slice(0,360)}); }
        finally { p.hardwareBusy = false; }
        return;
      }
      if(['flatten:yes','flatten:no'].includes(m.action)) {
        if(!p.secure || !p.verified || m.edge!=='down' || this.preferred(p.device)!==p)throw Error('Verified physical flatten answer required');
        const result=await this.flatten.answer(p.device,m);this.send(p,{type:'result',id:m.id,...result});return;
      }
      if(m.edge==='down' && ['liq:yes','liq:no'].includes(m.action)) {
        const proposal=guardKey({peer:p,message:m,killed:this.killed.has(p.device),
          pending:!!p.clearReview || !!p.sessionRequest || this.signals?.list().some(e=>e.state==='awaiting' && e.expiresAt>Date.now())});
        if(proposal) {
          // Re-read the actual position; never accept or execute on this press.
          const live=guardRecord((await this.read('/pad/perps')).positions,this.options.liqGuardPct);
          if(!live.active || live.proposal.positionId!==proposal.positionId || live.proposal.size!==proposal.size)throw Error('Liquidation guard changed; refresh position');
          if(this.signals?.list().some(e=>e.state==='awaiting' && e.expiresAt>Date.now()))throw Error('Decision pending');
          await this.request('/signals',proposal);
        }
        p.guardDismissed=true;p.liqGuard={...p.liqGuard,active:false,dismissed:true};this.send(p,p.liqGuard);
        this.signals?.publish({...p.liqGuard,device:p.device,decision:proposal?'proposed':'refused'});
        this.send(p,{type:'result',id:m.id,ok:true});return;
      }
      if(m.action!=="portfolio")p.outcomePositions=null;
      if(m.action==="predict:close") {this.send(p,{type:"result",id:m.id,ok:true});return;}
      if(m.edge==="down" && ["predict:yes","predict:no"].includes(m.action)) {
        const proposal=predictProposal({peer:p,message:m,enabled:this.isPredictor(p),killed:this.killed.has(p.device),
          pending:!!p.clearReview || !!p.sessionRequest || this.signals?.list().some(e=>e.state==="awaiting" && e.expiresAt>Date.now()),size:this.getStatus(p).sizeUsd});
        await this.read("/pm/quote?"+new URLSearchParams({market:proposal.market,side:proposal.side,usdc:String(proposal.size)}));
        if(this.signals?.list().some(e=>e.state==="awaiting" && e.expiresAt>Date.now()))throw Error("Decision pending: review it before proposing");
        await this.request("/signals",proposal);
        this.send(p,{type:"result",id:m.id,ok:true});return;
      }
      if(m.edge==="down" && m.action==="portfolio" && this.isPredictor(p)) {
        await this.outcomePositions(p);this.send(p,{type:"result",id:m.id,ok:true});return;
      }
      // ✓ / ✗ with no decision on the pad's screen arrive with no signalId. A trade held for a spoken yes
      // (voice-confirm.mjs; server.mjs wires answerHeld) takes them; otherwise the pad hears that nothing is pending.
      // Neither path can answer a decision the pad did not display: those need the trusted signalId below.
      if (p.secure && ["yes", "no"].includes(m.action) && !m.signalId) {
        if (m.edge !== "down") throw new Error("invalid key");
        const held = await this.answerHeld?.(m.action, p.device);
        if (!held) throw Error("nothing pending");
        if (held.ok === false) throw Error(String(held.error || held.reply || "not sent").split("\n")[0]);
        this.send(p, { type: "result", id: m.id, ok: true, summary: String(held.reply || m.action.toUpperCase()).slice(0, 120),
          headline: String(held.headline || "").slice(0, 48) || undefined });
        return;
      }
      if (p.secure && m.action === "yes") {
        if (
          m.signalId !== p.displayed?.id ||
          m.fingerprint !== p.displayed?.fingerprint ||
          !(
            Number.isFinite(m.heldMs) &&
            m.heldMs >=
              (p.displayed.size > this.options.holdThreshold ? 800 : 0)
          )
        )
          throw Error("trusted display confirmation required");
      }
      if (m.edge !== "down" || !/^[a-zA-Z0-9_.:-]{1,96}$/.test(m.action))
        throw new Error("invalid key");
      if (["yes", "no"].includes(m.action)) {
        if (!m.signalId) throw new Error("displayed signal id required");
        const answer = p.secure && p.verified && m.action === "yes" && this.acceptOnPad
          ? await this.acceptOnPad(m.signalId, m.fingerprint)
          : await this.request(
          `/signals/${encodeURIComponent(m.signalId)}/${m.action === "yes" ? "accept" : "refuse"}`,
          p.secure && m.action === "yes" ? { fingerprint: m.fingerprint } : {},
        );
        if (answer.execution?.ok === false) throw Error(answer.execution.error || "execution refused");
        // A YES the desk did not take (the tilt guard or the clock moved it) must never read as done on the pad.
        if (m.action === "yes" && ["refused", "expired"].includes(answer.state))
          throw Error(answer.state === "expired" ? "Decision expired" : String(answer.proposal?.verdict?.why?.at?.(-1) || "Refused by the desk").split("\n")[0]);
        if (m.action === "no") summary = headline = declinedHeadline(answer);
      } else {
        const outcome = m.action.match(
          /^pmamm:([1-9A-HJ-NP-Za-km-z]{32,44}):(yes|no)(:close)?$/,
        );
        if (outcome)
          await this.request("/signals", {
            kind: "predict",
            market: outcome[1],
            side: outcome[2],
            size: this.getStatus(p).sizeUsd,
            // `:close` sells every share of that outcome the signing wallet holds (reduce-only, held YES).
            ...(outcome[3] ? { reduceOnly: true, venue: "pmamm", source: "pad-outcome-close" } : {}),
          });
        else {
          const result = await this.request("/key", { id: m.action, ...p.knobDefaults });
          summary = typeof result.summary === "string" ? result.summary.slice(0, 120) : undefined;
          headline = typeof result.headline === "string" ? result.headline.slice(0, 48) : undefined;
          if (typeof result.bot?.running === "boolean") botRunning = result.bot.running;
          // An agent key, a hold or BUY/SELL can change the baton or the market in hand.
          if (result.agent || result.market) this.pushStatus(p.device);
          if (['portfolio','fund'].includes(m.action) && result.portfolio)
            this.send(p,{type:'portfolio',...result.portfolio});
          if(m.action === 'fund' && result.fund)this.send(p,result.fund);
        }
      }
    } else if (m.type === "signal_state") {
      if (p.secure) throw Error("use trusted key confirmation");
      if (
        !["accept", "refuse"].includes(m.state) ||
        !/^[\w-]{1,96}$/.test(m.signalId)
      )
        throw new Error("invalid signal answer");
      await this.request(`/signals/${m.signalId}/${m.state}`, {});
    } else if (m.type === "knob") {
      if(m.mode==="predict") {
        if(!p.secure || !p.verified || !this.isPredictor(p) || this.killed.has(p.device) ||
          !Number.isInteger(m.delta) || Math.abs(m.delta)>128 || !p.predict?.markets.length || Date.now()-p.predictAt>=30000 ||
          this.signals?.list().some(e=>e.state==="awaiting" && e.expiresAt>Date.now()))throw Error("invalid predict scroll");
        const n=p.predict.total;
        p.predictIndex=((p.predictIndex || 0)+m.delta%n+n)%n;
        p.predict=predictRecord(p.predictData,{selected:p.predictIndex});p.predictAt=p.predictDataAt;p.predict.validForMs=Math.max(0,30000-(Date.now()-p.predictDataAt));p.predict.sizeUsd=this.getStatus(p).sizeUsd || 1;p.predictSelected=p.predict.selected;
        this.send(p,p.predict);
        this.send(p,{type:"result",id:m.id,ok:true});return;
      }
      if(m.mode==="market") {
        if(!Number.isInteger(m.delta) || m.delta===0 || Math.abs(m.delta)>16)throw Error("invalid market scroll");
        const result=await this.request("/key",{id:"market",delta:m.delta});
        summary=typeof result.summary==="string"?result.summary.slice(0,120):undefined;
        headline=typeof result.headline==="string"?result.headline.slice(0,48):undefined;
        this.pushStatus(p.device);
      } else {
      if (!Number.isFinite(m.sizeUsd) || m.sizeUsd <= 0)
        throw new Error("invalid knob size");
      if (m.mode && m.mode !== "size") {
        if (
          !["leverage", "slippage"].includes(m.mode) ||
          !Number.isFinite(m.value) ||
          m.value < 1 ||
          m.value > (m.mode === "leverage" ? 100 : 5000)
        )
          throw Error("invalid knob setting");
        p.knobDefaults = {
          ...p.knobDefaults,
          [m.mode === "slippage" ? "slippageBps" : "leverage"]: m.value,
        };
      } else await this.request("/size", { usd: m.sizeUsd });
      }
    } else {
      if (p.droppedVoice && m.stream === p.droppedVoice && m.seq !== 0) {
        if (m.end) p.droppedVoice = null;
        this.send(p, { type: "result", id: m.id, ok: true, dropped: true });
        return;
      }
      if (m.seq === 0) p.droppedVoice = null;
      let pcm;
      if (m.codec === "opus") {
        // One 20 ms Opus packet in `data`, or up to 12 in `frames`: the pad's secure link carries about 8 messages a
        // second (one in flight at a time), so one packet per message let through ~160 ms of speech a second (Dec 16).
        const packets = Array.isArray(m.frames) ? m.frames : [m.data];
        if (
          !p.secure ||
          m.sampleRate !== 16000 ||
          !Number.isInteger(m.seq) ||
          typeof m.stream !== "string" ||
          (!m.stream.length || m.stream.length > 96) ||
          typeof m.end !== "boolean" ||
          !packets.length || packets.length > 12 ||
          packets.some(d => typeof d !== "string" || d.length > 344 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(d)) ||
          (Array.isArray(m.frames) ? packets.some(d => !d.length) : (!m.data.length && !m.end))
        )
          throw Error("invalid Opus frame");
        const decoded = packets.map(d => Buffer.from(d, "base64"));
        if (decoded.some(b => b.length > 256)) throw Error("Opus packet too large");
        // The pad records one utterance at a time: a new one means any older stream is dead (its end frame was lost).
        if (m.seq === 0 && p.streams.size) { for (const s of p.streams.values()) s.live?.abort(); p.streams.clear(); }
        const active = p.streams.get(m.stream);
        if (m.seq !== 0 && (!active || active.seq !== m.seq)) throw Error("voice sequence/limit");
        p.opusDecoder ||= new OpusScript(16000, 1, OpusScript.Application.VOIP);
        if (m.seq === 0) p.opusDecoder.decoderCTL(4028);
        const out = [];
        for (const packet of decoded) {
          if (!packet.length) continue;
          const one = Buffer.from(p.opusDecoder.decode(packet));
          if (one.length !== 640) throw Error("invalid decoded audio");
          out.push(one);
        }
        pcm = Buffer.concat(out);
      } else {
        if (p.secure && p.name === "ble") throw Error("BLE requires Opus");
        if (
          m.sampleRate !== 16000 ||
          !Number.isInteger(m.seq) ||
          typeof m.stream !== "string" ||
          (!m.stream.length || m.stream.length > 96) ||
          typeof m.end !== "boolean" ||
          typeof m.pcm !== "string" ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
            m.pcm,
          )
        )
          throw new Error("invalid PCM chunk");
        pcm = Buffer.from(m.pcm, "base64");
        if (pcm.length > 512 || pcm.length % 2)
          throw Error("invalid PCM length");
      }
      // One bounded utterance per connection. Idle streams expire even on a live link.
      for (const [id, s] of p.streams)
        if (Date.now() - s.at > 15000) {
          s.live?.abort();
          p.streams.delete(id);
        }
      if (m.seq === 0 && p.voiceTurn) throw Error("Desk busy: still answering the last question");
      if (m.seq === 0 && p.streams.size === 0)
        p.streams.set(m.stream, {
          seq: 0,
          chunks: [],
          bytes: 0,
          live: await this.voiceInput?.(p.device),
        });
      const s = p.streams.get(m.stream);
      if (!s || s.seq !== m.seq || s.bytes + pcm.length > 384000) {
        s?.live?.abort();
        p.streams.delete(m.stream);
        throw new Error("voice sequence/limit");
      }
      s.seq++;
      s.at = Date.now();
      s.bytes += pcm.length;
      (s.heard ||= []).push(pcm);
      if (s.live) {
        try {
          s.live.write(pcm);
        } catch (e) {
          s.live.abort();
          p.streams.delete(m.stream);
          throw e;
        }
      } else s.chunks.push(pcm);
      if (m.end) {
        p.streams.delete(m.stream);
        p.last = Date.now();
        voiceLevel(Buffer.concat(s.heard || []), p.device || p.name);
        this.voiceTurn(p, m.id, s);   // answered later, off this pad's frame chain
        return;
      }
    }
    this.send(p, { type: "result", id: m.id, ok: true, ...(summary ? { summary } : {}), ...(headline ? { headline } : {}), ...(botRunning !== undefined ? { bot: botRunning } : {}) });
  }
  /** One MIC answer (speech to text, the agent, its speech: 2–95 s), run off the pad's frame chain: VOICE's Dec 16
   * run held every key and HTTP poll of the pad behind a 95 s backtest turn and the session dropped. One turn per pad
   * at a time. The answer goes to the session that asked; after a re-pair or a drop, a late one is logged and dropped. */
  voiceTurn(p, id, s) {
    const session = p.secure, current = () => this.peers.has(p) && p.secure === session;
    const late = () => this.emit("diagnostic", `late voice answer for ${p.device || p.name} dropped: its session changed`);
    const turn = (async () => {
      if (s.live) return s.live.finish();
      const answer = await this.request("/voice", Buffer.concat(s.chunks), true);
      if (!current()) return;
      if (answer.text) this.send(p, {type: "reply", text: answer.text.slice(0, 2000),
        headline: replyHeadline(answer.text, answer.action).slice(0, 48), voiceOff: answer.voiceOff, brain: answer.brain, action: answer.action});
      if (answer.pcm.length) this.audio(p, answer.pcm);
    })().then(
      () => current() ? this.send(p, { type: "result", id, ok: true }) : late(),
      (e) => current() ? this.voiceFailed(p, id, e) : late(),
    ).catch((e) => this.emit("diagnostic", `voice answer for ${p.device || p.name}: ${e.message}`))
      .finally(() => { if (p.voiceTurn === turn) p.voiceTurn = null; });
    p.voiceTurn = turn;
    return turn;
  }
  voiceFailed(p, id, e) {
    if (e.message === "Setup required: DEEPGRAM_API_KEY") {
      this.send(p,{type:"reply",text:"Type your question on the desk.",headline:"Microphone unavailable",voiceOff:"Deepgram key missing"});
      this.send(p,{type:"result",id,ok:false,error:"Microphone unavailable",headline:"Microphone unavailable"});
      return;
    }
    this.send(p, { type: "result", id, ok: false, error: e.message, headline: errorHeadline(e.message),
      status: e.message.startsWith("Setup required:") ? "Setup required" : undefined });
  }
  async http(req, res, device) {
    let p = [...this.peers].find((p) => p.httpDevice === device);
    if (!/^[\w-]{1,64}$/.test(device || "")) {
      res.writeHead(400);
      res.end();
      return;
    }
    if (!p) {
      const out = [];
      p = this.peer("wifi", (line) => {
        if (out.length >= 1024) throw new Error("pad stalled");
        out.push(line);
      });
      p.out = out;
      p.httpDevice = device;
    }
    try {
      const input = req.padV2Only
        ? new Lines((m) => {
            if (m.v !== 2) throw Error("v2 required");
            p.lines.feed(JSON.stringify(m) + "\n");
          })
        : p.lines;
      let bytes = 0;
      for await (const data of req) {
        bytes += data.length;
        if (bytes > 65536) throw new Error("pad request too large");
        input.feed(data);
      }
      if (input.pending.length) throw new Error("incomplete pad record");
      await Promise.all([...p.inflight]);
      await p.tail;
      if (p.device && p.device !== device) throw new Error("device mismatch");
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(p.out.splice(0).join(""));
    } catch {
      this.remove(p);
      res.writeHead(400);
      res.end();
    }
  }
  bind(server) {
    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: 65536,
      handleProtocols: (ps) =>
        ps.has("xorrpad-v2")
          ? "xorrpad-v2"
          : ps.has("xorrpad")
            ? "xorrpad"
            : false,
    });
    server.on("upgrade", (req, socket, head) => {
      if (new URL(req.url, "http://localhost").pathname !== "/padlink") return;
      const protocols = String(req.headers["sec-websocket-protocol"] || "")
        .split(",")
        .map((s) => s.trim());
      const given =
        req.headers.authorization?.replace(/^Bearer /, "") ||
        req.headers["x-pad-token"] ||
        protocols.find((s) => s.startsWith("pad-token."))?.slice(10);
      if (given !== this.token && !protocols.includes("xorrpad-v2")) {
        socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        let p;
        try {
          p = this.peer(
            "wifi",
            (line) => {
              if (ws.bufferedAmount > 1024 * 1024)
                throw new Error("pad stalled");
              ws.send(line);
            },
            () => ws.terminate(),
          );
        } catch {
          ws.terminate();
          return;
        }
        p.v2Only = given !== this.token;
        ws.on("message", (data) => {
          try {
            p.lines.feed(data);
          } catch {
            this.remove(p);
          }
        });
        ws.on("error", () => this.remove(p));
        ws.on("close", () => this.remove(p));
      });
    });
    server.once("listening", () => {
      this.baseUrl ||= `http://127.0.0.1:${server.address().port}`;
    });
    server.once("close", () => {
      this.close();
      wss.close();
    });
  }
  async discover() {
    const { SerialPort } = await import("serialport");
    const attempts = new Map();
    const scan = async () => {
      if (this.stopped) return;
      try {
        const ports = await SerialPort.list();
        const paths = process.env.XORR_PAD_SERIAL
          ? [process.env.XORR_PAD_SERIAL]
          : ports
              .filter((p) => p.vendorId?.toLowerCase() === "303a")
              .map((p) => p.path);
        for (const path of paths)
          if (
            ![...this.peers].some((p) => p.path === path) &&
            Date.now() >= (attempts.get(path)?.next || 0)
          ) {
            const serial = new SerialPort({ path, baudRate: 115200 });
            const peer = this.attach(serial, "usb");
            peer.path = path;
            serial.once("close", () => {
              const n = peer.verified ? 0 : (attempts.get(path)?.n || 0) + 1;
              attempts.set(path, {
                n,
                next: Date.now() + Math.min(30000, 250 * 2 ** Math.min(n, 7)),
              });
            });
          }
      } catch (e) {
        this.emit("diagnostic", `USB discovery: ${e.message}`);
      }
    };
    await scan();
    clearInterval(this.scanTimer);
    this.scanTimer = setInterval(scan, 5000);
    this.scanTimer.unref();
    try {
      await this.discoverBle();
    } catch {
      this.emit(
        "diagnostic",
        "BLE adapter unavailable; phone relay or USB/Wi-Fi remains available",
      );
    }
  }
  async discoverBle() {
    const noble = (await import("@abandonware/noble")).default;
    this.noble = noble;
    const backoff = new ReconnectBackoff();
    const scan = () => {
      clearTimeout(this.bleScanTimer);
      this.bleScanTimer = setTimeout(() => {
        if (!this.stopped && noble.state === "poweredOn")
          noble.startScanningAsync([UART], false).catch(() => {
            backoff.fail();
            scan();
          });
      }, Math.max(0, backoff.next - Date.now()));
      this.bleScanTimer.unref();
    };
    this.bleDiscover = async (peripheral) => {
      if (this.bleConnecting || this.stopped || !backoff.ready()) return;
      this.bleConnecting = true;
      try {
        await noble.stopScanningAsync();
        await peripheral.connectAsync();
        const { characteristics } =
          await peripheral.discoverSomeServicesAndCharacteristicsAsync(
            [UART],
            [],
          );
        const rx = characteristics.find(
          (c) => c.uuid.replace(/-/g, "") === UART.replace("0001", "0002"),
        );
        const tx = characteristics.find(
          (c) => c.uuid.replace(/-/g, "") === UART.replace("0001", "0003"),
        );
        if (!rx || !tx) throw new Error("UART characteristics unavailable");
        const mtu = Math.max(20, (peripheral.mtu || 23) - 3);
        const stream = new Duplex({
          read() {},
          write(data, _enc, cb) {
            (async () => {
              for (let i = 0; i < data.length; i += mtu)
                await rx.writeAsync(data.subarray(i, i + mtu), false);
            })().then(() => cb(), cb);
          },
          destroy(err, cb) {
            peripheral.disconnectAsync().catch(() => {});
            cb(err);
          },
        });
        tx.on("data", (data) => stream.push(data));
        await tx.subscribeAsync();
        let peer;
        peripheral.once("disconnect", () => {
          stream.destroy();
          this.bleConnecting = false;
          if (peer?.verified) backoff.reset();
          backoff.fail();
          scan();
        });
        peer = this.attach(stream, "ble");
      } catch {
        this.bleConnecting = false;
        await peripheral.disconnectAsync().catch(() => {});
        backoff.fail();
        scan();
      }
    };
    this.bleState = (state) => {
      if (state === "poweredOn" && !this.stopped)
        scan();
    };
    noble.on("discover", this.bleDiscover);
    noble.on("stateChange", this.bleState);
    this.bleState(noble.state);
  }
  close() {
    this.stopped = true;
    clearInterval(this.heartbeat);
    clearInterval(this.scanTimer);
    clearInterval(this.retryTimer);
    clearTimeout(this.bleScanTimer);
    this.signals?.off("event", this.onEvent);
    this.noble?.off("discover", this.bleDiscover);
    this.noble?.off("stateChange", this.bleState);
    this.noble?.stopScanningAsync().catch(() => {});
    for (const p of this.peers) this.remove(p);
  }
}

/** One line per pad recording: length, RMS and peak (dBFS), so "I didn't catch that" can be told apart from a silent or
 * clipped microphone. XORR_VOICE_DUMP=<dir> also keeps the audio as a 16 kHz WAV there (debugging only; off by default). */
function voiceLevel(pcm, who) {
  const n = pcm.length >> 1; if (!n) return;
  let sum = 0, peak = 0;
  for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2); sum += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
  const db = v => v > 0 ? (20 * Math.log10(v / 32768)).toFixed(1) : "-inf";
  let file = "";
  const dir = process.env.XORR_VOICE_DUMP;
  if (dir) try {
    mkdirSync(dir, { recursive: true });
    const head = Buffer.alloc(44);
    head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28);
    head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
    file = `${dir}/pad-voice-${new Date().toISOString().replace(/[:.]/g, "-")}.wav`;
    writeFileSync(file, Buffer.concat([head, pcm]));
  } catch (e) { file = `(not saved: ${e.message})`; }
  console.log(`[voice] ${who}: ${(n / 16000).toFixed(2)} s, rms ${db(Math.sqrt(sum / n))} dBFS, peak ${db(peak)} dBFS${file ? ` · ${file}` : ""}`);
}
