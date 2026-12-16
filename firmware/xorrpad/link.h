#pragma once
#ifdef XORR_BENCH
void benchLog(const char *fmt, ...);
#endif
#include <ArduinoJson.h>
#ifndef CONFIG_BT_NIMBLE_SM_SC_ONLY
#define CONFIG_BT_NIMBLE_SM_SC_ONLY 1
#endif
#include "certs.h"
#include "config.h"
#include "secure.h"
#include "attestation.h"
#include "logic/link-policy.h"
#include "settings.h"
#include <HTTPClient.h>
#include <NimBLEDevice.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <mbedtls/base64.h>
#include <bootloader_random.h>
#include "logic/voice.h"
#include "netcall.h"
#include "usbwire.h"

// BLE callbacks only enqueue bytes; JSON, NVS, HTTP and I2S run on loop().
class PadLink : public NimBLECharacteristicCallbacks,
                public NimBLEServerCallbacks {
public:
  typedef void (*Handler)(JsonVariantConst);
  enum Transport { NONE = 0, WIFI = 1, BLE = 2, USB = 3 };
  secure::Identity identity;
  secure::Attestation attestation;
  bool factoryProvisioning = false;
  bool legacy = false, killed = false;
  volatile bool blePairing = false;
  uint32_t onPassKeyDisplay() override {
    blePairing = true;
    return identity.code.toInt();
  }
  bool idle() const {
    auto via = active();
    return via != NONE && _sessions[via].queue.empty() &&
           !_sessions[via].pending.size();
  }
  uint32_t connectionEpoch() const {return _connectionEpoch;}
  bool secureReady() const {
    return active() != NONE && _sessions[active()].established;
  }
  void begin(Settings *settings, Handler handler, NetCall *net = nullptr) {
    _net = net;
#if XORR_LINK_USB
    // No radio in this build: the SAR ADC feeds the hardware RNG instead (identity keys, session nonces).
    bootloader_random_enable();
#else
    NimBLEDevice::init(
        "xorrpad"); // Start radio entropy before generating identity keys.
    ble_hs_cfg.sm_sc_only = 1;
#endif
    if (!identity.begin())
      return;
    attestation.begin(identity);
    Preferences cfg;
    cfg.begin("xorrv2", true);
    legacy = cfg.getBool("legacy", false);
#ifdef XORR_BENCH
    legacy = false;  // bench build: always the secure v2 link
#endif
#ifdef XORR_FORCE_LEGACY
    legacy = true;  // bench build: token-authenticated v1 link, no pairing handshake
#endif
    cfg.end();
    _settings = settings;
    _handler = handler;
    char id[32];
    snprintf(id, sizeof id, "esp32-%012llx", ESP.getEfuseMac());
    _device = id;
    snprintf(id, sizeof id, "%08lx", (unsigned long)esp_random());
    _boot = id;
    _queue = xQueueCreate(32, sizeof(Packet));
    _wifiResults = xQueueCreate(1, sizeof(WifiResult *));
#if XORR_LINK_USB
    return;  // USB only: no BLE server, no Wi-Fi
#endif
#ifdef XORR_BENCH
    // Bench build is Wi-Fi only. With the BLE controller up, coexistence time-slicing made Wi-Fi RTS/CTS
    // time out and the S3 Wi-Fi driver crashed in rcReachRetryLimit (LoadProhibited). Release BLE entirely.
    NimBLEDevice::deinit(true);
    return;
#endif
    NimBLEDevice::setMTU(247);
    NimBLEDevice::setSecurityAuth(true, true, true);
    NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
    NimBLEDevice::setSecurityPasskey(identity.code.toInt());
    _server = NimBLEDevice::createServer();
    _server->setCallbacks(this, false);
    _server->advertiseOnDisconnect(true);
    NimBLEService *service =
        _server->createService("6e400001-b5a3-f393-e0a9-e50e24dcca9e");
    _tx = service->createCharacteristic("6e400003-b5a3-f393-e0a9-e50e24dcca9e",
                                        NIMBLE_PROPERTY::NOTIFY | NIMBLE_PROPERTY::READ_ENC |
                                            NIMBLE_PROPERTY::READ_AUTHEN);
    NimBLECharacteristic *rx = service->createCharacteristic(
        "6e400002-b5a3-f393-e0a9-e50e24dcca9e",
        NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_ENC |
            NIMBLE_PROPERTY::WRITE_AUTHEN);
    rx->setCallbacks(this);
    _tx->setCallbacks(this);
    service->start();
    auto *ad = NimBLEDevice::getAdvertising();
    ad->addServiceUUID(service->getUUID());
    ad->start();
  }
  void onConnect(NimBLEServer *server, NimBLEConnInfo &info) override {
    if (server->getConnectedCount() > 1)
      server->disconnect(info.getConnHandle());
  }
  void onAuthenticationComplete(NimBLEConnInfo &info) override {
    blePairing = false;
    if (!info.isEncrypted() || !info.isAuthenticated() ||
        info.getSecKeySize() != 16)
      _server->disconnect(info.getConnHandle());
    else
      _subscribed = _subscribeRequested;
  }
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo &info) override {
    if (!info.isEncrypted() || !info.isAuthenticated())
      return;
    auto value = c->getValue();
    Packet p;
    p.n = min((size_t)512, (size_t)value.size());
    memcpy(p.data, value.data(), p.n);
    _mtu = info.getMTU();
    if (!_queue || value.size() > 512 || xQueueSend(_queue, &p, 0) != pdTRUE)
      _overflow = true;
  }
  void onSubscribe(NimBLECharacteristic *, NimBLEConnInfo &info,
                   uint16_t sub) override {
    _subscribeRequested = sub != 0;
    _subscribed = _subscribeRequested && info.isEncrypted() && info.isAuthenticated();
    if (_subscribeRequested && !_subscribed)
      NimBLEDevice::startSecurity(info.getConnHandle());
    _mtu = info.getMTU();
  }
  Transport active() const {
    const uint32_t now = millis();
    bool usable[4] = {false, wifiUp() && eligible(WIFI),
                       _subscribed && _server && _server->getConnectedCount() && eligible(BLE),
                       _usb.up(now) && eligible(USB)};
    return (Transport)xorr::preferredTransport(now, _seen, usable);
  }
  // The desk was heard (an authenticated frame, any transport) within DeskLiveness::offlineMs. "Desk offline" is
  // drawn from this and nothing else.
  bool deskOnline(uint32_t now) const { return _desk.online(now); }
  // USB carries the verified session (the radio policy turns Wi-Fi off while this holds).
  bool usbVerified() const { return active() == USB && _sessions[USB].established; }
  // A desk reads frames from the USB stream (debug text stays off it then: usbwire.h).
  bool deskReadsUsb(uint32_t now) const { return XORR_LINK_USB || xorr::deskReadsUsb(now, _usbRxAt, _sessions[USB].established); }
  // Sessions dropped because the desk could no longer read them (a desk restart), since boot.
  uint32_t sessionsLost() const { return _sessionsLost; }
  // Wi-Fi may carry desk traffic. Off while the USB link is verified: drop queued Wi-Fi frames and the Wi-Fi session.
  void allowWifi(bool allowed) {
    if (allowed == _wifiAllowed) return;
    _wifiAllowed = allowed;
    if (!allowed) { _out = ""; _seen[WIFI] = 0; _line[WIFI] = ""; _sessions[WIFI].reset(); _wifiDelay = 1000; _wifiFailures = 0; }
  }
  bool wifiUp() const { return _wifiAllowed && WiFi.isConnected(); }
  const char *name() const {
    switch (active()) {
    case USB:
      return "usb";
    case BLE:
      return "ble";
    case WIFI:
      return "wifi";
    default:
      return "offline";
    }
  }
  bool ready() const { return active() != NONE; }
  String eventId() { return _boot + ":" + String(++_sequence); }
  // A kill supersedes unsent inputs and retries; keep sequence counters intact.
  void stopInputs() {
    killed = true;
    for (auto &s : _sessions) { s.queue.clear(); s.pending.clear(); }
    _out = "";
    newVoice();
  }
  bool send(JsonDocument &doc) {
    String type = doc["type"] | "";
    if (killed && (type == "knob" || type == "voice" ||
        (type == "key" && doc["action"] != "kill" && doc["action"]!="flatten:yes" && doc["action"]!="flatten:no"))) return false;
    Transport via = active();
    if (via == NONE)
      return false;
    if (_sessions[via].established) {
      String payload;
      serializeJson(doc, payload);
      auto &s = _sessions[via];
      if(s.queue.size()>=32)return false;
      s.queue.push_back(payload);
      flush(via);
      return true;
    }
    if (legacy) {
      doc["v"] = 1;
      String line;
      serializeJson(doc, line);
      line += '\n';
      write(via, line);
      return true;
    }
    return false;
  }
  void tick() {
#if defined(XORR_BENCH) || XORR_LINK_USB
    if (!identity.ok)  // bench / USB-only: no BLE server
      return;
#else
    if (!_server || !identity.ok)
      return;
#endif
    Transport chosen = active();
    if (chosen != _previous) {
      _out = "";
      for (int i = 1; i < 4; i++)
        if (i != chosen) {
          _sessions[i].queue.clear();
          _sessions[i].pending.clear();
        }
      _previous = chosen;
    }
    bool usbBytes = false;
    while (Serial.available()) {
      feed(USB, (char)Serial.read());
      usbBytes = true;
    }
    if (usbBytes) _usbRxAt = millis();
    _usb.sample(millis(), bool(Serial), usbBytes);
    if (_overflow) {
      _overflow = false;
      _line[BLE] = "";
      _seen[BLE] = 0;
      _sessions[BLE].reset();
    }
    Packet p;
    while (_queue && xQueueReceive(_queue, &p, 0) == pdTRUE)
      for (size_t i = 0; i < p.n; i++)
        feed(BLE, p.data[i]);
    if (!_server || !_server->getConnectedCount()) {
      _subscribed = false;
      _subscribeRequested = false;
      blePairing = false;
      _seen[BLE] = 0;
    }
    const uint32_t now = millis();
    for (int i = 1; i < 4; i++) {
      // USB: debounced (UsbLiveness). bool(Serial) blinking false on a healthy cable no longer drops the session.
      bool disconnected = (i == USB && !_usb.up(now)) ||
                          (i == BLE && !_subscribed) ||
                          (i == WIFI && !wifiUp());
      // No authenticated frame for sessionStaleMs (8 s on USB and BLE, 15 s on Wi-Fi): the session is dead. Drop it;
      // the hello below goes out every second until the desk re-pairs.
      if (disconnected || (_seen[i] && now - _seen[i] >= xorr::sessionStaleMs(i == WIFI))) {
        _seen[i] = 0;
        _sessions[i].reset();
        _watch[i] = {};
        _line[i] = "";
        continue;
      }
      if (_sessions[i].offered && !_sessions[i].established && now - _sessions[i].at >= 10000)
        _sessions[i].reset();
      String retry = _sessions[i].retry();
      if (retry.length())
        write((Transport)i, retry);
      if (!_sessions[i].established && !legacy) _seen[i] = 0;
      flush((Transport)i);
    }
    {
      for (int i = 1; i < 4; i++) {
        Transport via = (Transport)i;
        // A verified session pings every 5 s; without one, USB and BLE say hello every second so a lost session
        // (a desk restart, a reset after retries ran out) re-pairs in about a second. Wi-Fi stays at 5 s: it only
        // travels with the next POST.
        const uint32_t every = via == WIFI ? 5000 : xorr::helloInterval(_sessions[i].established);
        if (_helloAt[i] && now - _helloAt[i] < every)
          continue;
        if (via == BLE && !_subscribed)
          continue;
        if (via == WIFI && !wifiUp())
          continue;
        // Just answered a pair challenge: give the desk 3 s to send ready before announcing again (a hello landing
        // between our proof and its ready would start a second handshake).
        if (_sessions[i].offered && !_sessions[i].established && now - _sessions[i].at < 3000)
          continue;
        // USB: written even while bool(Serial) blinks false. The write is what lets the S3 CDC see the host again.
        _helloAt[i] = now;
        if (legacy && !_sessions[i].offered) {
          JsonDocument old;
          old["v"] = 1;
          old["type"] = "hello";
          old["device"] = identity.device;
          old["fw"] = "1.0.0";
#ifdef XORR_FORCE_LEGACY
          old["reset"] = (int)esp_reset_reason();  // bench: why the pad last restarted
          old["up"] = millis() / 1000;
#endif
          String legacyLine;
          serializeJson(old, legacyLine);
          write(via, legacyLine + '\n');
        }
        if (_sessions[i].established) {
          JsonDocument ping;
          ping["type"] = "ping";
          write(via, _sessions[i].seal(ping, via == USB, false));
          continue;
        }
        JsonDocument doc;
        doc["v"] = 2;
        doc["type"] = "hello";
        doc["device"] = identity.device;
        doc["fw"] = XORR_FW_VERSION;
        doc["pk"] = secure::hex(identity.epub, 32);
        doc["xpk"] = secure::hex(identity.xpub, 32);
        doc["nonce"] = _sessions[i].nonce();
#ifdef XORR_BENCH
        doc["reset"] = (int)esp_reset_reason();
        doc["up"] = millis() / 1000;
#endif
        write(via, secure::line(doc, via == USB));
      }
    }

    // The desk's answer to the last Wi-Fi POST, made on the net task (wifiExchange), handled here on the loop.
    WifiResult *r = nullptr;
    if (_wifiResults && xQueueReceive(_wifiResults, &r, 0) == pdTRUE && r) {
      _wifiBusy = false;
      if (r->status == 200 && wifiUp()) {
        for (size_t i = 0; i < r->reply.length(); i++)
          feed(WIFI, r->reply[i]);
        // A 200 before the session opens is the desk answering a pairing pad: keep polling fast, or the
        // pair proof lands after the desk's 10 s challenge window and pairing over Wi-Fi never completes.
        if (_seen[WIFI] || !_sessions[WIFI].established) {
          _wifiDelay = 1000;
          _wifiFailures = 0;
        } else
          _wifiDelay = xorr::backoff(++_wifiFailures);
      } else
        _wifiDelay = xorr::backoff(++_wifiFailures);
      delete r;
    }
    if (wifiUp() && !_wifiBusy && now - _wifiAt >= _wifiDelay) {
      _wifiAt = now;
      if (!_out.length())
        return;
      String url = String(_settings->backendUrl);
      while (url.endsWith("/"))
        url.remove(url.length() - 1);
      url += "/padlink?device=" + _device;
      const bool tls = _settings->secure();
      const String auth = legacy && _settings->padToken[0] ? String("Bearer ") + _settings->padToken : String();
      // Do not replay inputs after an uncertain HTTP result.
      const String body = _out;
      _out = "";
      QueueHandle_t results = _wifiResults;
      _wifiBusy = _net && results && _net->post([url, body, tls, auth, results] { wifiExchange(url, body, tls, auth, results); });
      if (!_wifiBusy)
        _wifiDelay = xorr::backoff(++_wifiFailures);
    }
  }
  bool voice(const int16_t *pcm, size_t samples, bool end) {
    if (!ready() || killed) return false;
    if (!_voiceStream.length()) {_voiceStream=eventId();_voiceSeq=0;_voiceBatchN=0;}
    const bool opus = secureReady();
    // Ten 20 ms Opus packets per message (about 2.6 KB sealed, under the 4 KB line): the secure link sends one
    // message per loop pass and waits for its answer, about 8 a second, so one packet each kept ~16% of the speech.
    auto emit = [&](const uint8_t *data, size_t n) {
      if(_voiceBatchN>=kVoiceBatch && !sendVoiceBatch()) return false;
      _voiceBatch[_voiceBatchN++]=secure::b64(data,n);
      return _voiceBatchN<kVoiceBatch || sendVoiceBatch();
    };
    if(opus && !_voiceEncoder.push(pcm,samples,end,emit)) return false;
    if(opus && end && _voiceBatchN && !sendVoiceBatch()) return false;
    if(!opus && active()==BLE) return false;
    if(!opus || end) {
      auto via=active();
      if(via==NONE || (_sessions[via].established && _sessions[via].queue.size()>=32)) return false;
      JsonDocument d;d["type"]="voice";d["id"]=eventId();
      d["stream"]=_voiceStream;d["seq"]=_voiceSeq++;d["end"]=end;
      d["sampleRate"]=xorr::voiceRate;
      if(opus) {d["codec"]="opus";d["data"]="";}
      else d["pcm"]=secure::b64((const uint8_t*)pcm,samples*2);
      send(d);
    }
    if(end) _voiceStream="";
    return true;
  }
  bool newVoice() {
    _voiceStream="";_voiceBatchN=0;
    return !secureReady() || _voiceEncoder.reset();
  }

private:
  bool eligible(Transport via) const {
    return _sessions[via].established || (legacy && !_sessions[via].offered);
  }
  uint32_t _connectionEpoch=0;
  Transport _previous = NONE;
  uint32_t _attestWindow=0;unsigned _attestAttempts=0;
  secure::Session _sessions[4];
  void flush(Transport via) {
    auto &s = _sessions[via];
    if (!s.established || s.pending.size() || s.queue.empty())
      return;
    JsonDocument d;
    if (deserializeJson(d, s.queue.front())) {
      s.queue.pop_front();
      return;
    }
    s.queue.pop_front();
    write(via, s.seal(d, via == USB));
  }
  xorr::VoiceEncoder _voiceEncoder;
  static constexpr uint8_t kVoiceBatch = 10;
  String _voiceBatch[kVoiceBatch];
  uint8_t _voiceBatchN = 0;
  bool sendVoiceBatch() {
    if(!_voiceBatchN) return true;
    auto via=active();
    if(via==NONE || (_sessions[via].established && _sessions[via].queue.size()>=32)) return false;
    JsonDocument d;d["type"]="voice";d["id"]=eventId();
    d["stream"]=_voiceStream;d["seq"]=_voiceSeq++;d["end"]=false;
    d["sampleRate"]=xorr::voiceRate;d["codec"]="opus";
    JsonArray frames=d["frames"].to<JsonArray>();
    for(uint8_t i=0;i<_voiceBatchN;++i) frames.add(_voiceBatch[i]);
    _voiceBatchN=0;send(d);return true;
  }
  struct Packet {
    size_t n;
    char data[512];
  };
  QueueHandle_t _queue = nullptr;
  volatile bool _overflow = false, _subscribed = false, _subscribeRequested = false;
  volatile uint16_t _mtu = 23;
  NimBLEServer *_server = nullptr;
  NimBLECharacteristic *_tx = nullptr;
  Settings *_settings = nullptr;
  Handler _handler = nullptr;
  String _device, _boot, _line[4], _out, _voiceStream;
  bool _discard[4] = {false};
  uint32_t _seen[4] = {0}, _pairWindow = 0, _pairAttempts = 0,
           _wifiDelay = 1000, _wifiFailures = 0, _helloAt[4] = {0}, _wifiAt = 0,
           _sequence = 0, _voiceSeq = 0, _usbRxAt = 0, _sessionsLost = 0;
  xorr::UsbLiveness _usb;
  xorr::SessionWatch _watch[4];
  xorr::DeskLiveness _desk;
  NetCall *_net = nullptr;
  bool _wifiAllowed = !XORR_LINK_USB, _wifiBusy = false;
  struct WifiResult { int status; String reply; };
  QueueHandle_t _wifiResults = nullptr;
  // Net task only (netcall.h): one POST of the queued desk frames, its reply handed back through a queue.
  static void wifiExchange(const String &url, const String &body, bool secure, const String &auth, QueueHandle_t results) {
    HTTPClient http;
    WiFiClient plain;
    WiFiClientSecure tls;
    http.setConnectTimeout(1000);
    http.setTimeout(2000);
    http.setReuse(false);
    bool ok;
    if (secure) {
      tls.setCACert(ISRG_ROOT_X1);
      ok = http.begin(tls, url);
    } else
      ok = http.begin(plain, url);
    auto *r = new WifiResult{0, String()};
    if (ok) {
      http.addHeader("X-Xorr-Protocol", "2");
      if (auth.length())
        http.addHeader("Authorization", auth);
      http.addHeader("Content-Type", "application/x-ndjson");
      r->status = http.POST(body);
      if (r->status == 200)
        r->reply = http.getString();
      http.end();
    }
    if (xQueueSend(results, &r, pdMS_TO_TICKS(1000)) != pdTRUE)
      delete r;
  }
  // A frame the verified session on `via` cannot read (logic/link-policy.h SessionWatch). Once it is clear the desk lost
  // the session, drop ours and say hello on the next tick; the desk re-pairs in one round trip.
  void sessionUnreadable(Transport via, bool plain) {
    if (!_sessions[via].established || !_watch[via].lost(plain, millis(), _seen[via]))
      return;
    _sessions[via].reset();
    _watch[via] = {};
    _seen[via] = 0;
    _helloAt[via] = 0;
    ++_sessionsLost;
  }
  void write(Transport via, const String &line) {
    if (line.length() > 4096)
      return;
    if (via == USB) {
      // Whole frame or nothing (usbwire.h): written only when the CDC TX ring has room for all of it, under the one USB
      // lock, so neither a cable blink nor a host that stopped reading can leave part of a frame on the wire, and the
      // loop never stalls. A dropped frame is retried by the session (reliable) or replaced by the next one.
      usbwire::line(line);
      return;
    }
    if (via == BLE && _subscribed) {
      size_t chunk = max(20, (int)_mtu - 3);
      for (size_t i = 0; i < line.length(); i += chunk) {
        size_t n = min(chunk, line.length() - i);
        bool ok = false;
        for (int retry = 0; retry < 10 && !ok; retry++) {
          ok = _tx->notify((const uint8_t *)line.c_str() + i, n);
          if (!ok)
            delay(5);
        }
        if (!ok) {
          _seen[BLE] = 0;
          break;
        }
        delay(3);
      }
      return;
    }
    if (via == WIFI && _out.length() + line.length() <= 65536)
      _out += line;
  }
  void feed(Transport via, char ch) {
    if (ch == '\r')
      return;
    if (ch != '\n') {
      if (_discard[via])
        return;
      if (_line[via].length() >= 4095) {
        _line[via] = "";
        _discard[via] = true;
      } else
        _line[via] += ch;
      return;
    }
    if (_discard[via]) {
      _discard[via] = false;
      return;
    }
    String line = _line[via];
    _line[via] = "";
    JsonDocument d;
    if (deserializeJson(d, line))
      return;
    auto &session = _sessions[via];
    String type = d["type"] | "";
    if (d["v"] == 2) {
      // Independent phone-origin liveness proof. Public, domain-separated and BLE-only.
      if(type=="attest_request"&&via==BLE){
        if(millis()-_attestWindow>=60000){_attestWindow=millis();_attestAttempts=0;}
        if(_attestAttempts>=4)return;
        auto context=xorr::phoneAttestationContext(identity.device.c_str(),xorr::hex(identity.xpub,32),session.nonce().c_str(),d.as<JsonVariantConst>());
        if(context.empty())return;
        ++_attestAttempts;JsonDocument proof;proof["v"]=2;proof["type"]="attest_response";
        attestation.proof(identity,proof,context);
        // The pairing proof uses attestationSignature; the phone verifier has a single signature field.
        if(proof["attestationSignature"].is<const char*>()){proof["signature"]=proof["attestationSignature"];proof.remove("attestationSignature");}
        write(BLE,secure::line(proof,false));return;
      }
      // Physical factory boot chord + USB only; no network provisioning path.
      if (type == "factory_cert" && via == USB && factoryProvisioning &&
          secure::check(d, true)) {
        JsonDocument result;
        result["v"] = 2; result["type"] = "factory_cert_result";
        result["ok"] = attestation.provision(identity, d["certificate"]);
        write(USB, secure::line(result, true));
        return;
      }
      // A pair challenge on a verified session: the desk lost it (it pairs only after a hello).
      if (type == "pair" && session.established) {
        sessionUnreadable(via, true);
        return;
      }
      // Not verified yet: a new challenge replaces one still open (the desk restarted mid-pairing), rather than
      // waiting out the 10 s offer.
      if (type == "pair" && !session.established) {
        if (millis() - _pairWindow >= 60000) {
          _pairWindow = millis();
          _pairAttempts = 0;
        }
        if (_pairAttempts >= 5)
          return;
        _pairAttempts++;
        if (!secure::check(d, via == USB))
          return;
        String signature;
        if (!session.pair(identity, d.as<JsonVariantConst>(), signature))
          return;
        JsonDocument proof;
        proof["v"] = 2;
        proof["type"] = "pair_proof";
        proof["signature"] = signature;
        attestation.proof(identity, proof, session.pairingContext);
        write(via, secure::line(proof, via == USB));
        return;
      }
      JsonDocument plain;
      int result = session.open(d, plain, via == USB);
      if (!result) {
        sessionUnreadable(via, false);
        return;
      }
      if (result == 2) {
        JsonDocument ack;
        ack["type"] = "ack";
        write(via, session.seal(ack, via == USB, false));
        return;
      }
      type = plain["type"] | "";
      _seen[via] = millis();
      _desk.frame(_seen[via]);
      _watch[via].authenticated();
      if (type != "ack") {
        JsonDocument ack;
        ack["type"] = "ack";
        write(via, session.seal(ack, via == USB, false));
      }
      if (type == "ready") {
        session.established = true;
        ++_connectionEpoch;
        JsonDocument ready;
        ready["type"] = "ready";
        ready["killed"] = killed;
        write(via, session.seal(ready, via == USB));
      }
      flush(via);
      if (type == "ack" || type == "ping")
        return;
      if (type == "config" || type == "ready") {
        legacy = plain["legacyV1"] | false;
        Preferences cfg;
        cfg.begin("xorrv2", false);
        cfg.putBool("legacy", legacy);
        cfg.end();
      }
      if (active() == via && _handler)
        _handler(plain.as<JsonVariantConst>());
      return;
    }
    // A plain v1 frame on a verified v2 session: the desk has no session for us (its ping on opening the port, or its
    // plain "pairing required" answer to our sealed frames). Drop ours and say hello now.
    if (session.established && d["v"] == 1) {
      sessionUnreadable(via, true);
      return;
    }
    if (!legacy || session.established || d["v"] != 1)
      return;
    if (type == "ping") {
      _helloAt[via] = 0;
      return;
    }
    if (type != "caps" && type != "status" && type != "signal" &&
        type != "signal_state" && type != "receipt" && type != "tts" &&
        type != "keymap" && type != "result" && type != "portfolio" && type != "fund")
      return;
    _seen[via] = millis();
    _desk.frame(_seen[via]);
    if (active() != via)
      return;
    if (_handler)
      _handler(d.as<JsonVariantConst>());
  }
};
