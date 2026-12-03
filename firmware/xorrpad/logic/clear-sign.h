#pragma once
#include "solana.h"
#include <ArduinoJson.h>
namespace xorr::solana {
// Bounded public review text fits one encrypted response alongside a signature.
inline void reviewTelemetry(const Review &review,JsonDocument &out){
  auto rows=out["decoded"].to<JsonArray>();size_t used=0,count=0;
  for(const auto &row:review.rows){
    if(used+row.size()>1200 || count>=32)break;
    rows.add(row);used+=row.size();++count;
  }
  out["decodedTruncated"]=count<review.rows.size();
}
struct Request { std::string id;uint32_t remainingMs=0;bool sign=false,cosign=false,venueOwner=false,localFork=false;std::vector<uint8_t> bytes;Review value; };
inline bool parseRequest(const std::string &json,Request &out) {
  out={};if(json.size()>131072)return false;JsonDocument d;
  if(deserializeJson(d,json) || !d["signalId"].is<const char*>() || !d["remainingMs"].is<uint32_t>() ||
    !d["message"].is<const char*>() || !d["tables"].is<JsonArray>())return false;
  out.id=d["signalId"].as<std::string>();out.remainingMs=d["remainingMs"];
  if(out.id.empty() || out.id.size()>96 || !out.remainingMs || out.remainingMs>86400000)return false;
  std::string hex=d["message"];if(hex.empty() || hex.size()>2464 || hex.size()%2)return false;
  std::vector<uint8_t> bytes(hex.size()/2);if(!unhex(hex,bytes.data(),bytes.size()))return false;
  std::vector<TableData> tables;if(d["tables"].size()>32)return false;
  for(auto row:d["tables"].as<JsonArray>()) {
    TableData t;
    if(!row["table"].is<const char*>() || !row["data"].is<const char*>() ||
       !row["owner"].is<const char*>() || !row["resolved"].is<JsonArray>() ||
       !keyFromString(row["table"].as<std::string>(),t.table))return false;
    t.owner=row["owner"].as<std::string>();hex=row["data"].as<std::string>();
    if(hex.size()>2*(56+256*32) || hex.size()%2 || row["resolved"].size()>256)return false;
    t.data.resize(hex.size()/2);if(!unhex(hex,t.data.data(),t.data.size()))return false;
    for(auto value:row["resolved"].as<JsonArray>()){Key k;if(!value.is<const char*>() || !keyFromString(value.as<std::string>(),k))return false;t.resolved.push_back(k);}
    tables.push_back(std::move(t));
  }
  std::vector<MintProof> proofs;
  if(!d["mintProofs"].isNull() && (!d["mintProofs"].is<JsonArray>() || d["mintProofs"].size()>32))return false;
  for(auto row:d["mintProofs"].as<JsonArray>()){
    MintProof p;
    if(!row["bump"].is<uint8_t>() || !keyFromString(row["account"] | "",p.account) ||
       !keyFromString(row["mint"] | "",p.mint) || !keyFromString(row["owner"] | "",p.owner) ||
       !keyFromString(row["program"] | "",p.program))return false;
    p.bump=row["bump"];if(!verifyMintProof(p))return false;proofs.push_back(p);
  }
  if(!d["sign"].isNull() && !d["sign"].is<bool>())return false;
  if(!d["cosign"].isNull() && !d["cosign"].is<bool>())return false;
  out.cosign=d["cosign"] | false;if(out.cosign && (d["sign"] | false))return false;
  if(!d["venueOwner"].isNull() && !d["venueOwner"].is<bool>())return false;
  out.venueOwner=d["venueOwner"] | false;
  if(out.venueOwner && (out.cosign || d["sign"]!=true))return false;
  out.localFork=d["localFork"]==true;
  out.sign=d["sign"] | false;out.bytes=bytes;out.value=review(bytes,tables,proofs);if(!out.value.valid())return false;
  if(!d["quoteRows"].isNull()){
    if(!d["quoteRows"].is<JsonArray>() || d["quoteRows"].size()>8)return false;
    std::vector<std::string> rows;
    for(auto v:d["quoteRows"].as<JsonArray>()){
      if(!v.is<const char*>())return false;
      auto row=v.as<std::string>();
      if(row.empty() || row.size()>64 || !std::all_of(row.begin(),row.end(),[](char c){return c>=32 && c<=126;}))return false;
      rows.push_back("Desk quote: "+row);
    }
    out.value.rows.insert(out.value.rows.begin(),rows.begin(),rows.end());
  }
  if(out.venueOwner){
    out.value.rows.insert(out.value.rows.begin(),"Venue owner / hold 3.8s");
    const auto &message=out.value.message;
    for(size_t k=0;k<message.keys.size();++k){
      out.value.rows.push_back("Account "+std::to_string(k)+(message.signer(k)?" signer":"")+
        (message.writable(k)?" write ":" read ")+address(message.keys[k]));
    }
    for(size_t i=0;i<message.instructions.size();++i){
      const auto &ix=message.instructions[i];
      const std::string label="Ix "+std::to_string(i+1)+" program "+std::to_string(ix.program)+" accounts";
      std::string row=label;
      for(auto k:ix.accounts){
        if(row.size()>52){out.value.rows.push_back(row);row="Ix "+std::to_string(i+1)+" continued";}
        row+=" "+std::to_string(k);
      }
      out.value.rows.push_back(row);
    }
  }
  return true;
}
class Upload {
  std::string data,digest;size_t total=0;uint32_t epoch=0,since=0;
public:
  void reset(){data.clear();total=0;digest.clear();}
  bool live(uint32_t connection,uint32_t now)const{return total && connection==epoch && now-since<30000;}
  bool begin(size_t size,const std::string &hash,uint32_t connection,uint32_t now){
    reset();uint8_t tmp[32];if(!size || size>131072 || !unhex(hash,tmp,32))return false;
    total=size;digest=hash;epoch=connection;since=now;return true;
  }
  bool chunk(size_t offset,const std::string &hex,uint32_t connection,uint32_t now){
    if(!live(connection,now) || offset!=data.size() || hex.empty() || hex.size()>1536 || hex.size()%2 || hex.size()/2>total-data.size()){reset();return false;}
    std::vector<uint8_t> b(hex.size()/2);if(!unhex(hex,b.data(),b.size())){reset();return false;}
    data.append(reinterpret_cast<const char*>(b.data()),b.size());return true;
  }
  bool finish(Request &out,uint32_t connection,uint32_t now){
    if(!live(connection,now) || data.size()!=total){reset();return false;}
    auto h=sha(data.data(),data.size());bool ok=xorr::hex(h.data(),32)==digest && parseRequest(data,out);
    if(ok){auto elapsed=now-since;if(elapsed>=out.remainingMs)ok=false;else out.remainingMs-=elapsed;}
    reset();return ok;
  }
};
} // namespace xorr::solana
