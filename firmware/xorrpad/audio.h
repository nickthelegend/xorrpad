#pragma once
#include <ESP_I2S.h>   // Arduino-ESP32 core 3.x
#include "config.h"
#include <Preferences.h>
#include <time.h>
#include <functional>
#include "logic/voice.h"
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/stream_buffer.h>

// Two independent I2S peripherals: INMP441 mic (RX) and MAX98357A amp (TX).
// Record and playback are sequential in hold-to-talk, so they never fight.
class Audio {
public:
#ifdef XORR_BENCH_VOLUME
  int volume = XORR_BENCH_VOLUME;
#else
  int volume = 80;
#endif
  xorr::SoundOptions sounds;
  std::function<void(xorr::Chime)> onChime;
  xorr::Chime active=xorr::Chime::Accept;
  unsigned cursor=0;
  bool playing=false,speakerUp=false,configured=false;
  int utcMinute()const {time_t t=time(nullptr);if(t<1700000000)return -1;struct tm utc;gmtime_r(&t,&utc);return utc.tm_hour*60+utc.tm_min;}
  bool configure(JsonVariantConst d,bool persist=true){
    xorr::SoundOptions next;if(!xorr::soundOptions(d,next))return false;
    if(configured && next.volume==sounds.volume && next.mute==sounds.mute && next.knobTick==sounds.knobTick && next.quietStart==sounds.quietStart && next.quietEnd==sounds.quietEnd && volume==next.volume)return true;
    if(persist){String raw;serializeJson(d,raw);Preferences p;if(!p.begin("xorrsound",false))return false;
      bool ok=p.putString("settings",raw)==raw.length();p.end();if(!ok)return false;}
    sounds=next;volume=next.volume;
#ifdef XORR_BENCH_VOLUME
    if(volume>XORR_BENCH_VOLUME)volume=XORR_BENCH_VOLUME;
#endif
    playing=false;configured=true;return true;
  }
  I2SClass mic;
  I2SClass spk;

  bool begin() {
    Preferences prefs;
    if(prefs.begin("xorrsound",true)){String raw=prefs.getString("settings","");prefs.end();JsonDocument d;if(raw.length()<=512 && !deserializeJson(d,raw))configure(d.as<JsonVariantConst>(),false);}
    spk.setPins(SPK_BCLK, SPK_LRC, SPK_DIN, -1, -1);
    bool okS = spk.begin(I2S_MODE_STD, AUDIO_SAMPLE_RATE,
                         I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);

    mic.setPins(MIC_SCK, MIC_WS, -1, MIC_SD, -1);
    bool okM = mic.begin(I2S_MODE_STD, AUDIO_SAMPLE_RATE,
                         I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
    speakerUp=okS;return okS && okM;
  }

  // While recording, the mic is read by its own task on core 0 into a 1 s ring: the main loop's screen draw and Opus
  // encoding take longer than the I2S DMA holds (6 x 240 frames = 90 ms), and reading one 16 ms block per loop pass
  // kept about 15% of the speech (Dec 16: 3.0 s held, 0.42 s reached the desk, "I didn't catch that").
  StreamBufferHandle_t micRing=nullptr;
  TaskHandle_t micTask=nullptr;
  volatile bool micOn=false;
  volatile uint32_t micCaptured=0,micDropped=0;
  static void micLoop(void *arg) {
    Audio *a=static_cast<Audio*>(arg);
    int16_t block[256];
    for(;;) {
      if(!a->micOn){vTaskDelay(pdMS_TO_TICKS(4));continue;}
      size_t b=a->mic.readBytes((char*)block,sizeof block);
      if(!b || !a->micOn) continue;
      size_t put=xStreamBufferSend(a->micRing,block,b,0);
      a->micCaptured+=b/2;
      if(put<b) a->micDropped+=(b-put)/2;
    }
  }
  // Start capture for one recording; false (no memory or task) leaves the direct read below in charge.
  bool micStart() {
    micOn=false;
    if(!micRing && !(micRing=xStreamBufferCreate(32000,2))) return false;
    if(!micTask && xTaskCreatePinnedToCore(micLoop,"xorr-mic",4096,this,5,&micTask,0)!=pdPASS){micTask=nullptr;return false;}
    xStreamBufferReset(micRing);
    micCaptured=micDropped=0;
    micOn=true;
    return true;
  }
  void micStop() { micOn=false; }

  // Mic samples: what the capture task has buffered (never blocks), or one direct block when it is not running.
  size_t readMic(int16_t* buf, size_t maxSamples) {
    if(micOn && micRing) return xStreamBufferReceive(micRing,buf,maxSamples*sizeof(int16_t),0)/sizeof(int16_t);
    size_t bytes = mic.readBytes((char*)buf, maxSamples * sizeof(int16_t));
    return bytes / sizeof(int16_t);
  }

  // Push PCM to the speaker (blocking — this is the back-pressure that paces
  // the streamed download in net.h).
  void writeSpk(const int16_t* buf, size_t samples) {
    int16_t scaled[256];
    while(samples) {
      size_t n = std::min(samples, size_t(256));
      int gain=sounds.allowed(xorr::Chime::Accept,utcMinute())?volume:0;
      for(size_t i=0;i<n;++i) scaled[i]=xorr::voiceScale(buf[i],gain);
      spk.write((uint8_t*)scaled,n*sizeof(int16_t));
      buf+=n;samples-=n;
    }
  }

  void chime(xorr::Chime kind) {
    if(kind==xorr::Chime::Tick && (!sounds.knobTick || playing))return;
    if(playing && (active==xorr::Chime::Kill || active==xorr::Chime::LiqAlarm) && kind!=xorr::Chime::Kill && kind!=xorr::Chime::LiqAlarm)return;
    if(onChime)onChime(kind);
    if(!speakerUp || !sounds.allowed(kind,utcMinute()))return;
    active=kind;cursor=0;playing=true;
  }

  // At most 8ms of PCM per loop; never wait for a whole cue before scanning keys.
  void tick(){
    if(!playing)return;
    if(!sounds.allowed(active,utcMinute())){playing=false;return;}
    int16_t pcm[128];unsigned n=std::min(128u,xorr::earconLength(active)-cursor);
    for(unsigned i=0;i<n;++i)pcm[i]=xorr::earconSample(active,cursor++);
    writeSpk(pcm,n);if(cursor>=xorr::earconLength(active))playing=false;
  }
  // Play a whole earcon now, blocking (~80 ms). Only for MIC open/close, where
  // the cue must finish before the microphone starts or after it stops.
  void chimeNow(xorr::Chime kind) {
    if(onChime)onChime(kind);
    if(!speakerUp || !sounds.allowed(kind,utcMinute()))return;
    playing=false;int16_t pcm[128];const unsigned n=xorr::earconLength(kind);
    for(unsigned i=0;i<n;){unsigned m=std::min(128u,n-i);for(unsigned j=0;j<m;++j)pcm[j]=xorr::earconSample(kind,i+j);writeSpk(pcm,m);i+=m;}
  }
  // A short sine cue. Used for start/stop/error feedback.
  void beep(float hz, uint32_t ms, int16_t amp = 8000) {
    uint32_t n = (AUDIO_SAMPLE_RATE * ms) / 1000;
    for (uint32_t i = 0; i < n; i++) {
      float t = (float)i / AUDIO_SAMPLE_RATE;
#ifdef XORR_BENCH_VOLUME
      int16_t s = (int16_t)(amp * XORR_BENCH_VOLUME / 100 * sinf(2.0f * PI * hz * t));
#else
      int16_t s = (int16_t)(amp * sinf(2.0f * PI * hz * t));
#endif
      writeSpk(&s, 1);
    }
  }
};
