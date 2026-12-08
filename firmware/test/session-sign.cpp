#include "vendor/doctest.h"
#include "../xorrpad/logic/session-sign.h"
#include "../xorrpad/logic/venue-owner.h"
#include "../xorrpad/logic/presentation.h"
#include <fstream>
#include <random>
using namespace xorr::session;
static xorr::solana::Request captured(const char *name){
  std::ifstream f(std::string("firmware/test/fixtures/")+name+".json");REQUIRE(f.good());
  std::string text((std::istreambuf_iterator<char>(f)),{});JsonDocument d;REQUIRE_FALSE(deserializeJson(d,text));
  d["signalId"]="session-native";d["remainingMs"]=120000;serializeJson(d,text=std::string());
  xorr::solana::Request r;REQUIRE(xorr::solana::parseRequest(text,r));return r;
}
static Policy policy(const xorr::solana::Review &v){
  Policy p;p.trade=2000000;p.day=3000000;p.maxLeverage=1;p.mint=v.decoded.back().inputMint;
  for(const auto &ix:v.message.instructions){auto a=xorr::solana::address(v.message.keys[ix.program]);if(std::find(p.programs.begin(),p.programs.end(),a)==p.programs.end())p.programs.push_back(a);}
  return p;
}
TEST_CASE("session caps use real pm-AMM instruction input, not desk amount"){
  auto r=captured("pmamm-yes");auto p=policy(r.value);auto owner=r.value.message.keys[0];
  // ATA creation needs an independently bounded rent charge: deliberately refused.
  CHECK_FALSE(exposure(r.value,p,owner).ok);
  auto t=captured("session-usdc-transfer");p=policy(t.value);owner=t.value.message.keys[0];
  REQUIRE(exposure(t.value,p,owner).ok);CHECK(exposure(t.value,p,owner).amount==123456);
  p.trade=123455;CHECK_FALSE(exposure(t.value,p,owner).ok);
}
TEST_CASE("session rejects unauthorized programs assets signers and unchecked amounts"){
 auto r=captured("session-usdc-transfer");auto p=policy(r.value);auto k=r.value.message.keys[0];
 p.programs={"11111111111111111111111111111111"};CHECK_FALSE(exposure(r.value,p,k).ok);
 p=policy(r.value);p.mint="11111111111111111111111111111111";CHECK_FALSE(exposure(r.value,p,k).ok);
 p=policy(r.value);k[0]^=1;CHECK_FALSE(exposure(r.value,p,k).ok);
 r=captured("spl-transfer");CHECK_FALSE(exposure(r.value,p,r.value.message.keys[0]).ok);
}
TEST_CASE("session refuses real Phoenix without instruction leverage even with allowlist"){
 auto r=captured("phoenix-long");auto p=policy(r.value);p.mint="3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
 auto e=exposure(r.value,p,r.value.message.keys[0]);CHECK_FALSE(e.ok);CHECK(e.error=="Phoenix leverage absent from instruction");
}
TEST_CASE("session automatic acceptance requires pad policy and exact swap market"){
 auto r=captured("session-usdc-transfer");auto p=policy(r.value);p.autoTrade=200000;p.market="11111111111111111111111111111111";
 REQUIRE(p.valid());CHECK_FALSE(exposure(r.value,p,r.value.message.keys[0]).automatic);
 p.market=r.value.decoded.back().destination;CHECK(exposure(r.value,p,r.value.message.keys[0]).automatic);
 p.autoTrade=0;CHECK_FALSE(exposure(r.value,p,r.value.message.keys[0]).automatic);
}
TEST_CASE("session blind and malformed reviews cannot evade caps"){
 auto r=captured("session-usdc-transfer");auto p=policy(r.value);auto k=r.value.message.keys[0];r.value.blind=true;
 CHECK_FALSE(exposure(r.value,p,k).ok);r.value.blind=false;r.value.decoded.clear();CHECK_FALSE(exposure(r.value,p,k).ok);
}
TEST_CASE("session policy roundtrip validates exact integers allowlist and default off"){
 auto r=captured("session-usdc-transfer");auto p=policy(r.value);JsonDocument d;policyJson(d.to<JsonObject>(),p);Policy restored;
 REQUIRE(parsePolicy(d.as<JsonVariantConst>(),restored));CHECK(restored.autoTrade==0);CHECK(restored.day==p.day);
 for(auto field:{"trade","day","maxLeverage","programs"}){JsonDocument bad;bad.set(d);bad.remove(field);CHECK_FALSE(parsePolicy(bad.as<JsonVariantConst>(),restored));}
 d["maxLeverage"]=2;CHECK_FALSE(parsePolicy(d.as<JsonVariantConst>(),restored));
}
TEST_CASE("session rolling daily cap survives serialized reboot and failed signature delivery"){
 Counter c;std::string disk;auto save=[&](const Counter &v){JsonDocument d;v.json(d.to<JsonArray>());serializeJson(d,disk=std::string());return true;};
 REQUIRE(c.reserve(60,100,0,save));JsonDocument d;REQUIRE_FALSE(deserializeJson(d,disk));Counter reboot;
 CHECK(c.spent()==60);CHECK(c.spent(dayMs-1)==60);CHECK(c.spent(dayMs)==0);
 REQUIRE(reboot.restore(d.as<JsonVariantConst>()));CHECK_FALSE(reboot.reserve(41,100,0,save));
 CHECK(reboot.spent()==60);
 REQUIRE(reboot.reserve(40,100,dayMs-1,save));CHECK_FALSE(reboot.reserve(1,100,0,save));
 REQUIRE(reboot.reserve(60,100,1,save));CHECK_FALSE(reboot.reserve(1,100,0,save));
}
TEST_CASE("session counter never signs before durable write and rejects overflow corruption"){
 Counter c;CHECK_FALSE(c.reserve(1,100,0,[](const Counter&){return false;}));CHECK(c.debits.empty());
 auto save=[](const Counter&){return true;};REQUIRE(c.reserve(UINT64_MAX,UINT64_MAX,0,save));CHECK_FALSE(c.reserve(1,UINT64_MAX,0,save));
 JsonDocument d;deserializeJson(d,"[{\"age\":0,\"amount\":0}]");CHECK_FALSE(c.restore(d.as<JsonVariantConst>()));
 CHECK_FALSE(c.reserve(0,100,0,save));
}
TEST_CASE("session counter capacity fails closed and expires after full powered day"){
 Counter c;auto save=[](const Counter&){return true;};for(int i=0;i<64;i++)REQUIRE(c.reserve(1,100,0,save));
 CHECK_FALSE(c.reserve(1,100,0,save));CHECK(c.reserve(100,100,dayMs,save));
}
TEST_CASE("session authorization requires full review fresh hold or pad stored matching auto policy"){
 auto r=captured("session-usdc-transfer");auto p=policy(r.value);auto k=r.value.message.keys[0];xorr::solana::Approval a;
 a.configure(false,7);REQUIRE(a.offer(r.value,7));CHECK_FALSE(authorize(a,p,k,800,7).ok);
 for(size_t i=0;i<r.value.rows.size();i++)a.visit(i);
 CHECK_FALSE(authorize(a,p,k,799,7).ok);CHECK(authorize(a,p,k,800,7).ok);CHECK_FALSE(authorize(a,p,k,800,8).ok);
 p.autoTrade=123456;p.market=r.value.decoded.back().destination;
 REQUIRE(a.offer(r.value,7));CHECK(authorize(a,p,k,0,7).ok);p.market=p.mint;CHECK_FALSE(authorize(a,p,k,0,7).ok);
}
TEST_CASE("review telemetry contains only bounded actual decoded public rows"){
 auto r=captured("session-usdc-transfer");JsonDocument out;xorr::solana::reviewTelemetry(r.value,out);
 REQUIRE(out["decoded"].size()>0);CHECK(out["decoded"][0].as<std::string>()==r.value.rows[0]);
 r.value.rows=std::vector<std::string>(100,std::string(100,'x'));out.clear();xorr::solana::reviewTelemetry(r.value,out);
 CHECK(out["decoded"].size()==12);CHECK(out["decodedTruncated"].as<bool>());
}
TEST_CASE("agent grant: clear rows, long hold, owner only, no hidden drain or big fee float"){
 auto r=captured("grant-open");auto owner=r.value.message.keys[0];
 REQUIRE(r.value.grant);CHECK_FALSE(r.value.blind);
 auto has=[&](const std::string &row){return std::find(r.value.rows.begin(),r.value.rows.end(),row)!=r.value.rows.end();};
 CHECK(has("XORR agent grant"));CHECK(has("agent 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"));
 CHECK(has("expires 2025-11-30 00:00:00 UTC"));CHECK(has("market 31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777"));
 CHECK(has("per trade $3.00"));CHECK(has("total $8.00"));CHECK(has("caps enforced on chain; revoke any time"));
 CHECK(has("XORR grant fund"));
 auto e=grantExposure(r.value,owner);REQUIRE(e.ok);CHECK(e.amount==20000000);CHECK_FALSE(e.automatic);
 auto other=owner;other[0]^=1;CHECK_FALSE(grantExposure(r.value,other).ok);
 // The trade policy path never signs a grant, whatever its caps.
 Policy p;p.trade=100000000;p.day=100000000;p.maxLeverage=1;p.mint="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";p.programs={xorr::solana::grantProgram};
 CHECK_FALSE(exposure(r.value,p,owner).ok);
 xorr::solana::Approval a;a.configure(false,1);REQUIRE(a.offer(r.value,1));CHECK(a.holdMs()==3800);
 CHECK_FALSE(authorizeGrant(a,owner,3800,1).ok); // rows not read
 for(size_t i=0;i<r.value.rows.size();i++)a.visit(i);
 CHECK_FALSE(authorizeGrant(a,owner,3799,1).ok);CHECK(authorizeGrant(a,owner,3800,1).ok);
 CHECK_FALSE(grantExposure(captured("grant-open-drain").value,owner).ok);
 auto f=captured("grant-open-float");auto fe=grantExposure(f.value,owner);CHECK_FALSE(fe.ok);CHECK(fe.error=="agent fee float");
}
TEST_CASE("agent grant revoke: decoded, owner only, never auto"){
 auto r=captured("grant-revoke");auto owner=r.value.message.keys[0];
 REQUIRE(r.value.grant);CHECK_FALSE(r.value.blind);
 CHECK(std::find(r.value.rows.begin(),r.value.rows.end(),"XORR grant revoke")!=r.value.rows.end());
 CHECK(std::find(r.value.rows.begin(),r.value.rows.end(),"token accounts swept 3")!=r.value.rows.end());
 auto e=grantExposure(r.value,owner);REQUIRE(e.ok);CHECK(e.amount==0);CHECK_FALSE(e.automatic);
 auto other=owner;other[1]^=1;CHECK_FALSE(grantExposure(r.value,other).ok);
}

TEST_CASE("daily cap comes from the signed grant bytes and requires full review"){
 CHECK(xorr::solana::usd6(1000001)=="$1.000001");
 CHECK(xorr::solana::utc(61)=="1970-01-01 00:01:01 UTC");
 auto r=captured("grant-limits"); auto owner=r.value.message.keys[0];
 REQUIRE(r.value.grant); REQUIRE_FALSE(r.value.blind);
 REQUIRE(grantExposure(r.value,owner).ok);
 CHECK(std::find(r.value.rows.begin(),r.value.rows.end(),"per UTC day $5.00")!=r.value.rows.end());
 xorr::solana::Approval approval;approval.configure(false,1);REQUIRE(approval.offer(r.value,1));
 CHECK_FALSE(authorizeGrant(approval,owner,3800,1).ok);
}

TEST_CASE("attended venue owner signs only the fully reviewed message with a fresh long hold"){
 auto fixture=captured("pmamm-yes");
 std::random_device entropy;uint8_t root[32],seed[32],pub[32];
 for(auto &byte:root)byte=uint8_t(entropy());
 xorr::venue::ownerSeed(root,seed);Ed25519::derivePublicKey(pub,seed);
 auto bytes=fixture.bytes;
 // The captured legacy message begins with its header and compact account count.
 REQUIRE(bytes[0]==1);REQUIRE(bytes[3]==fixture.value.message.keys.size());
 std::copy(pub,pub+32,bytes.begin()+4);
 auto v=xorr::solana::review(bytes);
 REQUIRE(xorr::venue::order(v));JsonDocument out;xorr::solana::Approval a;
 a.configure(false,7);REQUIRE(a.offer(v,7));
 CHECK_FALSE(xorr::venue::sign(root,a,bytes,3800,7,out));
 for(size_t i=0;i<v.rows.size();++i)a.visit(i);
 CHECK_FALSE(xorr::venue::sign(root,a,bytes,3799,7,out));
 CHECK_FALSE(xorr::venue::sign(root,a,bytes,3800,8,out));
 CHECK_FALSE(xorr::venue::sign(root,a,fixture.bytes,3800,7,out));
 uint8_t another[32];std::copy(root,root+32,another);another[0]^=1;CHECK_FALSE(xorr::venue::sign(another,a,bytes,3800,7,out));
 REQUIRE(xorr::venue::sign(root,a,bytes,3800,7,out));
 uint8_t signature[64];REQUIRE(xorr::unhex(out["signature"].as<std::string>(),signature,64));
 CHECK(Ed25519::verify(signature,pub,bytes.data(),bytes.size()));
 const auto comparedMessage = a.get().message.hash;
 const auto originalBytes = bytes;
 const auto originalSignature = out["signature"].as<std::string>();
 const std::string wireFee = "0.001800";
 CHECK(xorr::displayFee(wireFee)=="0.0018");
 CHECK(wireFee=="0.001800");
 CHECK(bytes==originalBytes);
 CHECK(a.get().message.hash==comparedMessage);
 JsonDocument redrawn;REQUIRE(xorr::venue::sign(root,a,bytes,3800,7,redrawn));
 CHECK(redrawn["signature"].as<std::string>()==originalSignature);
 CHECK(Ed25519::verify(signature,pub,originalBytes.data(),originalBytes.size()));
 v.blind=true;CHECK_FALSE(xorr::venue::order(v));
}

TEST_CASE("Jupiter replaces the selected trigger on the same owner and position"){
 auto request=captured("jupiter-perps-replace");auto v=request.value;
 REQUIRE_FALSE(v.blind);REQUIRE(xorr::venue::order(v));
 auto find=[&](const char *name){return std::find_if(v.decoded.begin(),v.decoded.end(),[&](const auto &d){return d.name==name;});};
 const auto close=find("Jupiter close trigger request"),create=find("Jupiter create TP/SL");
 REQUIRE(close!=v.decoded.end());REQUIRE(create!=v.decoded.end());CHECK(close<create);
 CHECK(close->source==create->source);CHECK(close->destination==create->destination);
 close->market="";CHECK_FALSE(xorr::venue::order(v));
}

TEST_CASE("the venue owner can return funds: one decoded transfer, nothing else"){
 for(auto name:{"system-legacy","spl-checked","token2022-checked","session-usdc-transfer","venue-return-usdc","venue-return-sol"}){
  auto v=captured(name).value;
  INFO(name);REQUIRE_FALSE(v.blind);
  CHECK(xorr::venue::returnFunds(v));CHECK(xorr::venue::order(v));
  auto twice=v;twice.decoded.push_back(twice.decoded.back());twice.message.instructions.push_back(twice.message.instructions.back());
  CHECK_FALSE(xorr::venue::returnFunds(twice));
  auto blind=v;blind.blind=true;CHECK_FALSE(xorr::venue::order(blind));
 }
 auto sys=captured("system-legacy").value;
 for(auto &d:sys.decoded)if(d.name=="System transfer")d.source="11111111111111111111111111111112";
 CHECK_FALSE(xorr::venue::returnFunds(sys));
 auto unchecked=captured("spl-transfer").value;CHECK_FALSE(xorr::venue::returnFunds(unchecked));
 auto trade=captured("pmamm-yes").value;CHECK_FALSE(xorr::venue::returnFunds(trade));
}
