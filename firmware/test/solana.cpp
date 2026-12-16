#include "vendor/doctest.h"
#include "../xorrpad/logic/clear-sign.h"
#include <fstream>
#include <iterator>
#include <algorithm>
#include <cstring>
using namespace xorr::solana;
struct Fixture {std::vector<uint8_t> bytes;std::vector<TableData> tables;std::string hash;};
static Fixture fixture(const char *name) {
  std::ifstream f(std::string("firmware/test/fixtures/")+name+".json");
  REQUIRE(f.good());std::string text((std::istreambuf_iterator<char>(f)),{});JsonDocument j;
  REQUIRE_FALSE(deserializeJson(j,text));Fixture out;std::string hex=j["message"];
  out.bytes.resize(hex.size()/2);REQUIRE(xorr::unhex(hex,out.bytes.data(),out.bytes.size()));out.hash=j["sha256"].as<std::string>();
  for(auto row:j["tables"].as<JsonArray>()){
    TableData t;REQUIRE(keyFromString(row["table"].as<std::string>(),t.table));t.owner=row["owner"].as<std::string>();
    hex=row["data"].as<std::string>();t.data.resize(hex.size()/2);REQUIRE(xorr::unhex(hex,t.data.data(),t.data.size()));
    for(auto key:row["resolved"].as<JsonArray>()){Key k;REQUIRE(keyFromString(key.as<std::string>(),k));t.resolved.push_back(k);}out.tables.push_back(t);
  }
  return out;
}
TEST_CASE("Solana real legacy and v0 SDK messages decode amount and destination") {
  for(auto name:{"system-legacy","system-v0"}){
    auto f=fixture(name);auto v=review(f.bytes,f.tables);REQUIRE(v.valid());CHECK_FALSE(v.blind);
    CHECK(v.message.v0==(std::string(name)=="system-v0"));REQUIRE(v.decoded.size()==3);
    CHECK(v.decoded[2].amount==123456789);CHECK(v.decoded[2].decimals==9);
    CHECK(v.decoded[2].destination=="So11111111111111111111111111111111111111112");
    auto h=xorr::sha(f.bytes.data(),f.bytes.size());CHECK(xorr::hex(h.data(),32)==f.hash);CHECK(v.message.hash==f.hash);
    CHECK(v.message.fingerprint==xorr::base58(h.data(),32).substr(0,6));
  }
}
TEST_CASE("Solana real SPL and Token2022 transfer and checked layouts") {
  for(auto name:{"spl-transfer","spl-checked","token2022-transfer","token2022-checked"}){
    auto f=fixture(name);auto v=review(f.bytes);REQUIRE(v.valid());CHECK_FALSE(v.blind);REQUIRE(v.decoded.size()==1);
    CHECK(v.decoded[0].amount==123456);CHECK(v.decoded[0].decimals==(std::string(name).find("checked")!=std::string::npos?6:-1));
  }
}
TEST_CASE("Solana v1 pm-AMM builders decode live devnet swaps and setup") {
  for(auto name:{"pmamm-yes","pmamm-no"}){
    auto f=fixture(name);auto v=review(f.bytes,f.tables);REQUIRE(v.valid());CHECK_FALSE(v.blind);
    REQUIRE(v.decoded.back().name=="pm-AMM swap");CHECK(v.decoded.back().amount==1000000);CHECK(v.decoded.back().output>0);
    CHECK(v.decoded.back().inputMint=="3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
    CHECK(v.decoded.back().side==(std::string(name)=="pmamm-yes"?"USDC -> YES":"USDC -> NO"));
  }
}
TEST_CASE("Solana v1 Phoenix builder decodes real IOC packet options") {
  for(auto name:{"phoenix-long","phoenix-short"}){
    auto f=fixture(name);auto v=review(f.bytes,f.tables);REQUIRE(v.valid());CHECK_FALSE(v.blind);
    const auto &d=v.decoded.back();CHECK(d.name=="Phoenix place order");CHECK(d.amount>0);CHECK(d.price>0);
    CHECK(d.side==(std::string(name)=="phoenix-long"?"bid / long":"ask / short"));
  }
}
TEST_CASE("Solana v1 Jupiter capture parses real address lookup evidence") {
  auto f=fixture("jupiter-route");auto v=review(f.bytes,f.tables);REQUIRE(v.valid());
  CHECK(v.message.v0);bool route=false;for(const auto &d:v.decoded)if(d.name.find("Jupiter")!=std::string::npos){route=true;}CHECK(route);CHECK(v.blind);
}
TEST_CASE("Solana rejects every truncated real message") {
  auto f=fixture("system-v0");for(size_t n=0;n<f.bytes.size();n++){auto b=f.bytes;b.resize(n);CHECK_FALSE(parse(b).valid);}
}
TEST_CASE("Solana header rejects unknown version readonly payer and bad counts") {
  auto f=fixture("system-v0");for(auto value:{129,255}){auto b=f.bytes;b[0]=value;CHECK_FALSE(parse(b).valid);}
  auto b=f.bytes;b[1]=0;CHECK_FALSE(parse(b).valid);b=f.bytes;b[2]=1;CHECK_FALSE(parse(b).valid);b=f.bytes;b[3]=255;CHECK_FALSE(parse(b).valid);
}
TEST_CASE("Solana rejects trailing junk oversized and duplicate account keys") {
  auto f=fixture("system-v0");auto b=f.bytes;b.push_back(0);CHECK_FALSE(parse(b).valid);
  b.resize(1233);CHECK_FALSE(parse(b).valid);b=f.bytes;std::copy(b.begin()+5,b.begin()+37,b.begin()+37);CHECK_FALSE(parse(b).valid);
}
TEST_CASE("Solana compact u16 is canonical and bounded") {
  for(std::vector<uint8_t> b: {std::vector<uint8_t>{128,0}, {129,128,0},{255,255,4},{128},{128,128,128}}){Reader r{b.data(),b.size()};r.compact();CHECK_FALSE(r.ok);}
  std::vector<uint8_t>b={255,255,3};Reader r{b.data(),b.size()};CHECK(r.compact()==65535);CHECK(r.done());
}
TEST_CASE("Solana decoded known program cannot hide instruction suffix or new opcode") {
  auto f=fixture("system-legacy");auto m=parse(f.bytes);REQUIRE(m.valid);auto ix=m.instructions.back();ix.data.push_back(0);CHECK_FALSE(decode(m,ix).known);
  ix=m.instructions.back();ix.data[0]=99;CHECK_FALSE(decode(m,ix).known);ix=m.instructions.back();ix.accounts.pop_back();CHECK_FALSE(decode(m,ix).known);
}
TEST_CASE("Solana fingerprint changes with a transaction amount or blockhash") {
  auto f=fixture("system-legacy");auto original=parse(f.bytes);auto b=f.bytes;b.back()^=1;CHECK(parse(b).fingerprint!=original.fingerprint);
  b=f.bytes;b[4+32*original.staticCount]^=1;CHECK(parse(b).fingerprint!=original.fingerprint);
}
TEST_CASE("Solana lookup evidence cannot be omitted or desk resolution changed") {
  auto f=fixture("jupiter-route");REQUIRE_FALSE(f.tables.empty());
  CHECK_FALSE(parse(f.bytes).valid);auto tables=f.tables;tables[0].resolved[0][0]^=1;CHECK_FALSE(parse(f.bytes,tables).valid);
  tables=f.tables;tables[0].owner="11111111111111111111111111111111";CHECK_FALSE(parse(f.bytes,tables).valid);
  tables=f.tables;tables[0].data.resize(55);CHECK_FALSE(parse(f.bytes,tables).valid);
  tables=f.tables;tables[0].data[4]=0;CHECK_FALSE(parse(f.bytes,tables).valid);
  tables=f.tables;tables.push_back(tables[0]);CHECK_FALSE(parse(f.bytes,tables).valid);
}
TEST_CASE("Solana approval defaults blind off and needs every review row plus extra three seconds") {
  auto f=fixture("system-v0");auto v=review(f.bytes);v.blind=true;
  Approval a;a.configure(false,1);REQUIRE(a.offer(v,1));for(size_t i=0;i<v.rows.size();i++)a.visit(i);
  CHECK_FALSE(a.confirm(99999,1));a.configure(true,1);CHECK_FALSE(a.confirm(3799,1));CHECK(a.confirm(3800,1));
  CHECK_FALSE(a.confirm(99999,2));a.configure(false,2);CHECK_FALSE(a.confirm(99999,2));
}
TEST_CASE("Solana approval resets review on replacement and connection changes") {
  auto f=fixture("system-v0");auto v=review(f.bytes);Approval a;a.configure(false,7);REQUIRE(a.offer(v,7));
  CHECK_FALSE(a.confirm(800,7));for(size_t i=0;i<v.rows.size();i++)a.visit(i);CHECK_FALSE(a.confirm(799,7));CHECK(a.confirm(800,7));
  REQUIRE(a.offer(v,7));CHECK_FALSE(a.confirm(99999,7));CHECK_FALSE(a.offer(v,8));CHECK_FALSE(a.offer({},7));CHECK_FALSE(a.confirm(99999,7));
}
TEST_CASE("Solana key parsing rejects overflow noncanonical and invalid base58") {
  Key key;CHECK(keyFromString("11111111111111111111111111111111",key));CHECK_FALSE(keyFromString("0",key));CHECK_FALSE(keyFromString("111",key));CHECK_FALSE(keyFromString(std::string(44,'z'),key));
}

TEST_CASE("Solana v1 builder known Jupiter route decodes instruction amounts") {
  auto f=fixture("jupiter-known-route");auto v=review(f.bytes,f.tables);REQUIRE(v.valid());
  bool found=false;for(const auto &d:v.decoded)if(d.name.find("Jupiter")!=std::string::npos){found=true;CHECK(d.amount==10000000);CHECK(d.output>0);CHECK_FALSE(d.outputMint.empty());}CHECK(found);
}

static std::string requestJson() {
 auto f=fixture("system-v0");JsonDocument d;d["signalId"]="native-review";d["remainingMs"]=10000;
 d["message"]=xorr::hex(f.bytes.data(),f.bytes.size());d["tables"].to<JsonArray>();std::string s;serializeJson(d,s);return s;
}
TEST_CASE("Solana chunk upload binds exact bytes epoch timeout and remaining lifetime") {
 auto s=requestJson();auto hash=xorr::sha(s.data(),s.size());Upload u;Request r;
 REQUIRE(u.begin(s.size(),xorr::hex(hash.data(),32),4,100));
 REQUIRE(u.chunk(0,xorr::hex(reinterpret_cast<const uint8_t*>(s.data()),s.size()),4,101));
 REQUIRE(u.finish(r,4,200));CHECK(r.remainingMs==9900);CHECK(r.id=="native-review");CHECK(r.value.valid());
 CHECK_FALSE(u.finish(r,4,201));
}
TEST_CASE("Solana chunk upload refuses reordered corrupted oversized and stale data") {
 auto s=requestJson();auto h=xorr::sha(s.data(),s.size());auto hash=xorr::hex(h.data(),32);Upload u;Request r;
 CHECK_FALSE(u.begin(131073,hash,1,0));CHECK_FALSE(u.begin(s.size(),"bad",1,0));
 REQUIRE(u.begin(s.size(),hash,1,0));CHECK_FALSE(u.chunk(1,"00",1,1));
 REQUIRE(u.begin(s.size(),hash,1,0));CHECK_FALSE(u.chunk(0,"00",2,1));
 REQUIRE(u.begin(s.size(),hash,1,0));CHECK_FALSE(u.chunk(0,"00",1,30000));
 REQUIRE(u.begin(s.size(),hash,1,0));CHECK_FALSE(u.chunk(0,"0g",1,1));
 REQUIRE(u.begin(s.size(),hash,1,0));CHECK_FALSE(u.finish(r,1,1));
 REQUIRE(u.begin(s.size(),std::string(64,'0'),1,0));REQUIRE(u.chunk(0,xorr::hex(reinterpret_cast<const uint8_t*>(s.data()),s.size()),1,1));CHECK_FALSE(u.finish(r,1,2));
}
TEST_CASE("Solana review request rejects invalid JSON byte encoding and lifetime") {
 Request r;CHECK_FALSE(parseRequest("{}",r));auto s=requestJson();REQUIRE(parseRequest(s,r));
 JsonDocument d;REQUIRE_FALSE(deserializeJson(d,s));d["remainingMs"]=0;serializeJson(d,s=std::string());CHECK_FALSE(parseRequest(s,r));
 d["remainingMs"]=10000;d["message"]="ff";serializeJson(d,s=std::string());CHECK_FALSE(parseRequest(s,r));
}

TEST_CASE("Solana Jupiter ordinary route mint is proven by ATA derivation") {
 std::ifstream file("firmware/test/fixtures/jupiter-known-route.json");std::string s((std::istreambuf_iterator<char>(file)),{});
 JsonDocument d;REQUIRE_FALSE(deserializeJson(d,s));d["signalId"]="route-proof";d["remainingMs"]=120000;
 std::string request;serializeJson(d,request);Request r;REQUIRE(parseRequest(request,r));
 bool route=false;for(const auto &decoded:r.value.decoded)if(decoded.name=="Jupiter v6 route"){
  route=true;CHECK(decoded.known);CHECK(decoded.inputMint=="So11111111111111111111111111111111111111112");CHECK(decoded.amount==10000000);
 }CHECK(route);CHECK(r.value.blind); // Unauthenticated address tables always need blind consent.
 d["mintProofs"][0]["mint"]="11111111111111111111111111111111";
 serializeJson(d,request=std::string());CHECK_FALSE(parseRequest(request,r));
}
// SURFACE Dec 16 (from the SIGNING audit): Jupiter pays the output to the optional destination_token_account when it is
// set (IDL: route slot 4, route_v2 slot 7; the program id marks it unused). The pad showed slot 3 / slot 2 as "to" with
// known=1, so a redirected route displayed a false destination. Now it is unknown: blind consent only.
static std::vector<MintProof> fixtureProofs(const char *name) {
 std::ifstream f(std::string("firmware/test/fixtures/")+name+".json");std::string s((std::istreambuf_iterator<char>(f)),{});
 JsonDocument d;REQUIRE_FALSE(deserializeJson(d,s));std::vector<MintProof> out;
 for(auto row:d["mintProofs"].as<JsonArray>()){MintProof p;REQUIRE(keyFromString(row["account"].as<std::string>(),p.account));
  REQUIRE(keyFromString(row["mint"].as<std::string>(),p.mint));REQUIRE(keyFromString(row["owner"].as<std::string>(),p.owner));
  REQUIRE(keyFromString(row["program"].as<std::string>(),p.program));p.bump=row["bump"];REQUIRE(verifyMintProof(p));out.push_back(p);}
 return out;
}
static void compactTo(std::vector<uint8_t> &out,size_t n){do{uint8_t b=n&127;n>>=7;if(n)b|=128;out.push_back(b);}while(n);}
// Byte offset of one instruction's serialized account list inside the message (re-serialized patch, not an in-memory edit).
static size_t accountsAt(const std::vector<uint8_t> &bytes,const Instruction &ix) {
 std::vector<uint8_t> pattern{ix.program};compactTo(pattern,ix.accounts.size());size_t lead=pattern.size();
 pattern.insert(pattern.end(),ix.accounts.begin(),ix.accounts.end());compactTo(pattern,ix.data.size());
 pattern.insert(pattern.end(),ix.data.begin(),ix.data.end());
 auto at=std::search(bytes.begin(),bytes.end(),pattern.begin(),pattern.end());REQUIRE(at!=bytes.end());
 REQUIRE(std::search(at+1,bytes.end(),pattern.begin(),pattern.end())==bytes.end());
 return size_t(at-bytes.begin())+lead;
}
TEST_CASE("Solana Jupiter route with a destination_token_account override is unknown, never a false destination") {
 auto f=fixture("jupiter-known-route");auto proofs=fixtureProofs("jupiter-known-route");
 auto m=parse(f.bytes,f.tables);REQUIRE(m.valid);
 const Instruction *route=nullptr;for(const auto &ix:m.instructions)if(address(m.keys[ix.program])=="JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4")route=&ix;
 REQUIRE(route);REQUIRE(route->accounts.size()>4);
 auto honest=decode(m,*route,proofs);REQUIRE(honest.known);REQUIRE(honest.name=="Jupiter v6 route");
 CHECK(address(m.keys[route->accounts[4]])=="JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");CHECK(honest.destination==address(m.keys[route->accounts[3]]));
 // Point slot 4 (destination_token_account) at slot 2's account (the user's source account) and re-serialize.
 auto b=f.bytes;b[accountsAt(b,*route)+4]=route->accounts[2];
 auto v=review(b,f.tables,proofs);REQUIRE(v.valid());CHECK(v.message.hash!=f.hash);
 bool found=false;for(const auto &d:v.decoded)if(d.name=="Jupiter v6 route"){found=true;CHECK_FALSE(d.known);}CHECK(found);
 CHECK(v.blind);auto row=std::find(v.rows.begin(),v.rows.end(),"UNKNOWN / Jupiter v6 route");REQUIRE(row!=v.rows.end());
 // The route shows no "to" row at all, only the arbitrary-effects warning.
 REQUIRE(row+2<v.rows.end());CHECK(*(row+1)=="program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");CHECK(*(row+2)=="unparsed instruction: arbitrary effects");
}
static Key testKey(const char *seed){Key k{};auto h=xorr::sha(seed,std::strlen(seed));std::copy(h.begin(),h.end(),k.begin());return k;}
TEST_CASE("Solana Jupiter route_v2 with a destination_token_account override is unknown, never a false destination") {
 // IDL route_v2: 0 user_transfer_authority (signer) 1 source 2 user destination 3 source mint 4 destination mint
 // 5 source token program 6 destination token program 7 destination_token_account? 8 event authority 9 program.
 Message m;m.valid=true;m.required=1;m.staticCount=10;
 const char *seeds[]={"owner","source","user-dest","in-mint","out-mint","tok-a","tok-b","attacker","event"};
 for(auto seed:seeds)m.keys.push_back(testKey(seed));
 Key jup;REQUIRE(keyFromString("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",jup));m.keys.push_back(jup);
 Instruction ix;ix.program=9;ix.accounts={0,1,2,3,4,5,6,9,8,9};
 auto h=xorr::sha("global:route_v2",15);ix.data.assign(h.begin(),h.begin()+8);
 auto le=[&](uint64_t v,int n){for(int i=0;i<n;i++)ix.data.push_back(uint8_t(v>>(8*i)));};
 le(1000000,8);le(2000000,8);le(50,2);le(0,2);le(0,2);le(1,4);le(0,1);le(10000,2);le(0,1);le(1,1); // one Saber step, 100%
 auto honest=decode(m,ix);REQUIRE(honest.known);CHECK(honest.name=="Jupiter collateral route");
 CHECK(honest.destination==address(testKey("user-dest")));
 ix.accounts[7]=7; // destination_token_account set: Jupiter pays the attacker's account, not slot 2
 auto redirected=decode(m,ix);CHECK_FALSE(redirected.known);CHECK(redirected.name=="Jupiter collateral route");
 ix.accounts[7]=2; // even the user's own destination named twice is not the program-id sentinel
 CHECK_FALSE(decode(m,ix).known);
}
TEST_CASE("Solana SPL Approve is a standing delegate right: unknown, blind consent only") {
 auto f=fixture("spl-transfer");auto m=parse(f.bytes);REQUIRE(m.valid);REQUIRE(m.instructions.size()==1);
 auto ix=m.instructions[0];REQUIRE(ix.data[0]==3);
 auto b=f.bytes;b[accountsAt(b,ix)+ix.accounts.size()+1]=4; // the opcode byte after the account list and data length: Transfer -> Approve
 auto v=review(b);REQUIRE(v.valid());REQUIRE(v.decoded.size()==1);
 const auto &d=v.decoded[0];CHECK(d.name=="SPL token approval");CHECK_FALSE(d.known);CHECK(d.amount==123456);
 CHECK(std::find(d.details.begin(),d.details.end(),"delegate can move these tokens later")!=d.details.end());
 CHECK(v.blind);CHECK(std::find(v.rows.begin(),v.rows.end(),"UNKNOWN / SPL token approval")!=v.rows.end());
}
TEST_CASE("Solana account index and compact account counts reject out of bounds") {
 auto f=fixture("system-v0");auto m=parse(f.bytes);REQUIRE(m.valid);
 Reader reader{f.bytes.data(),f.bytes.size()};reader.at=4;reader.compact();reader.at+=32*m.staticCount+32;
 reader.compact();auto position=reader.at;auto b=f.bytes;b[position]=255;CHECK_FALSE(parse(b).valid);
 b=f.bytes;b[position+2]=255;CHECK_FALSE(parse(b).valid);
}
TEST_CASE("Solana u64 amounts retain maximum precision without floating point") {
 auto f=fixture("system-legacy");auto m=parse(f.bytes);auto ix=m.instructions.back();
 std::fill(ix.data.begin()+4,ix.data.end(),255);auto d=decode(m,ix);REQUIRE(d.known);CHECK(d.amount==UINT64_MAX);
}
TEST_CASE("Solana malformed Phoenix options and flags require blind signing") {
 auto f=fixture("phoenix-long");auto m=parse(f.bytes);auto ix=m.instructions.back();
 auto original=ix;ix.data[10]=2;CHECK_FALSE(decode(m,ix).known);
 ix=original;ix.data.back()=2;CHECK_FALSE(decode(m,ix).known);
 ix=original;ix.data[ix.data.size()-2]=128;CHECK(decode(m,ix).known);
 ix=original;ix.data[ix.data.size()-2]=64;CHECK_FALSE(decode(m,ix).known);
}

TEST_CASE("Solana unknown instruction review never invents a zero amount") {
 auto f=fixture("system-legacy");f.bytes[f.bytes.size()-12]=99;
 auto v=review(f.bytes);REQUIRE(v.valid());CHECK(v.blind);
 for(const auto &row:v.rows)CHECK(row.find("amount raw ")==std::string::npos);
}
