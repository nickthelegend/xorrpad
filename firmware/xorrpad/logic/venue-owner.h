// MIT · Copyright (c) 2026 Nivesh Gajengi
#pragma once
#include "clear-sign.h"
#include <Ed25519.h>

namespace xorr::venue {
// A separate owner from the policy-limited session wallet. Only a physical hold
// on a fully decoded venue order can use it. No remote or automatic signing path.
inline void ownerSeed(const uint8_t root[32],uint8_t out[32]){
  SHA256 h;const char domain[]="XORR attended venue owner v1";
  h.update(domain,sizeof(domain)-1);h.update(root,32);h.finalize(out,32);
}
inline std::string publicKey(const uint8_t root[32]){
  uint8_t seed[32],pub[32];ownerSeed(root,seed);Ed25519::derivePublicKey(pub,seed);memset(seed,0,32);
  return base58(pub,32);
}
// Returning funds: exactly one decoded transfer out of the venue owner (SOL, or a token with its mint
// and decimals checked), nothing else but compute budget and creating the receiver's token account.
// The pad shows the amount and the destination, and it still needs the 3.8 s hold.
inline bool returnFunds(const solana::Review &v){
  if(!v.valid() || v.blind || v.decoded.size()!=v.message.instructions.size())return false;
  unsigned transfers=0;
  for(const auto &d:v.decoded){
    if(!d.known)return false;
    if(d.name=="System transfer"){if(d.source!=solana::address(v.message.keys[0]))return false;++transfers;}
    else if(d.name=="SPL Token transferChecked" || d.name=="Token-2022 transferChecked")++transfers;
    else if(d.name!="ComputeBudget" && d.name!="Create token account")return false;
  }
  return transfers==1;
}
inline bool order(const solana::Review &v){
  if(!v.valid() || v.blind || v.decoded.size()!=v.message.instructions.size())return false;
  if(returnFunds(v))return true;
  unsigned trades=0;
  const solana::Decoded *replacement=nullptr;
  for(const auto &d:v.decoded){
    if(!d.known)return false;
    if(d.name=="Jupiter close trigger request"){
      if(replacement || trades || d.source!=solana::address(v.message.keys[0]))return false;
      replacement=&d;continue;
    }
    if(d.name=="Jupiter increase position" || d.name=="Jupiter decrease position" ||
       d.name=="Jupiter create TP/SL" || d.name=="Jupiter update TP/SL" || d.name=="pm-AMM claim" ||
       d.name=="pm-AMM swap" || d.name=="Jupiter Prediction claim" || d.name=="Jupiter Prediction order"){
      if(d.source!=solana::address(v.message.keys[0]))return false;
      if(replacement && (d.name!="Jupiter create TP/SL" || d.market!=replacement->market || d.destination!=replacement->destination))return false;
      ++trades;
    }else if(d.name!="ComputeBudget" && d.name!="Create token account" && d.name!="Close token account" &&
             d.name!="Jupiter collateral route" && d.name!="Jupiter collateral swap" && d.name!="Jupiter token ledger" && d.name!="Verify oracle signature" &&
             d.name!="Doves Pyth price update" && d.name!="Doves aggregate price")return false;
  }
  return trades==1;
}
inline bool sign(const uint8_t root[32],const solana::Approval &approval,const std::vector<uint8_t> &bytes,
                 uint32_t held,uint32_t epoch,JsonDocument &out){
  const auto &v=approval.get();
  if(!order(v) || !approval.confirm(held,epoch) || held<3800 ||
     solana::address(v.message.keys[0])!=publicKey(root) || hex(sha(bytes.data(),bytes.size()).data(),32)!=v.message.hash)return false;
  uint8_t seed[32],pub[32],sig[64];ownerSeed(root,seed);Ed25519::derivePublicKey(pub,seed);
  Ed25519::sign(sig,seed,pub,bytes.data(),bytes.size());memset(seed,0,32);
  out["publicKey"]=base58(pub,32);out["signature"]=hex(sig,64);out["ok"]=true;out["automatic"]=false;
  return true;
}
}
