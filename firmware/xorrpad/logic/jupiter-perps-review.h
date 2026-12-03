// MIT · Copyright (c) 2026 Nivesh Gajengi
// Included inside solana::decode. Instruction layouts are the Jupiter Perps Anchor ABI.
// Oracle helpers can update feed accounts but must not receive the owner's account.
  const std::string jupiterPerps="PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu";
  if(program==jupiterPerps){
    const std::string pool="5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq";
    r.at=8;
    if(discriminator(ix.data,"global:set_token_ledger") && ix.accounts.size()==3){
      d.name="Jupiter token ledger";d.source=a(1);d.destination=a(0);return finish();
    }
    if(discriminator(ix.data,"global:instant_increase_position_pre_swap") && ix.accounts.size()==16 && signer(0) && a(5)==pool){
      d.name="Jupiter collateral swap";d.source=a(1);d.destination=a(2);d.amount=r.le(8);d.output=r.le(8);
      d.details={"input custody "+a(6),"output custody "+a(9)};return finish();
    }
    if(discriminator(ix.data,"global:swap_with_token_ledger") && ix.accounts.size()==17 && signer(0) && a(5)==pool && a(16)==jupiterPerps){
      d.name="Jupiter collateral swap";d.source=a(1);d.destination=a(2);d.output=r.le(8);
      d.details={"Input from token ledger","Minimum output raw "+std::to_string(d.output),"Input custody "+a(6),"Output custody "+a(9)};
      return finish();
    }
    if(discriminator(ix.data,"global:close_position_request3") && (ix.accounts.size()==14 || (ix.accounts.size()==15 && a(12)==jupiterPerps)) &&
       signer(1) && ix.accounts[1]==0 && a(3)==pool && a(9)=="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" &&
       a(ix.accounts.size()-2)=="37hJBDnntwqhGbK7L6M1bLyvccj4u55CCUiLPdYkiqBN" && a(ix.accounts.size()-1)==jupiterPerps){
      d.name="Jupiter close trigger request";d.source=a(1);d.market=a(6);d.destination=a(4);
      d.details={"Return to "+a(2),"Mint "+a(8)};return finish();
    }
    bool decreaseV2=discriminator(ix.data,"global:instant_decrease_position2");
    bool increase=discriminator(ix.data,"global:instant_increase_position"),decrease=decreaseV2 || discriminator(ix.data,"global:instant_decrease_position");
    bool create=discriminator(ix.data,"global:instant_create_tpsl"),update=discriminator(ix.data,"global:instant_update_tpsl");
    if(!increase && !decrease && !create && !update)return d;
    if(ix.accounts.size()!=(increase?20u:decrease?22u:create?20u:12u) || !signer(2) || ix.accounts[2]!=0 ||
       a(update?4:decrease?6:5)!=pool || a(ix.accounts.size()-1)!=jupiterPerps)return d;
    d.source=a(2);d.market=a(update?5:decrease?7:6);d.decimals=6;
    if(increase){
      d.name="Jupiter increase position";d.amount=r.le(8);
      auto tag=r.le(1);if(tag>1)return d;
      d.details.push_back(tag?"Collateral raw "+std::to_string(r.le(8)):"Collateral from token ledger");
      auto side=r.le(1);if(side!=1 && side!=2)return d;d.side=side==1?"Long":"Short";
      d.details.push_back("Price limit "+usd6(r.le(8)));
    }else if(decrease){
      d.name="Jupiter decrease position";d.details.push_back("Collateral delta "+usd6(r.le(8)));d.amount=r.le(8);
      d.details.push_back("Price limit "+usd6(r.le(8)));auto tag=r.le(1);if(tag>1)return d;
      if(tag){auto entire=r.le(1);if(entire>1)return d;d.details.push_back(entire?"Close entire position":"Partial decrease");}
      d.destination=a(3);
    }else{
      d.name=create?"Jupiter create TP/SL":"Jupiter update TP/SL";d.destination=a(create?7:6);
      if(create)d.details.push_back("Collateral delta "+usd6(r.le(8)));
      d.amount=r.le(8);d.details.push_back("Trigger "+usd6(r.le(8)));
      if(create){auto above=r.le(1),entire=r.le(1);if(above>1 || entire>1)return d;
        d.details.push_back(above?"Trigger above":"Trigger below");d.details.push_back(entire?"Full position":"Partial position");
        d.details.push_back("Counter "+std::to_string(r.le(8)));}
    }
    d.details.push_back("Request time "+std::to_string(r.le(8)));
    if(decreaseV2)d.details.push_back("Counter "+std::to_string(r.le(8)));
    d.details.push_back("Notional "+usd6(d.amount));return finish();
  }
  if(program=="Ed25519SigVerify111111111111111111111111111" && ix.accounts.empty() && ix.data.size()==16 && ix.data[0]==1 && ix.data[1]==0){
    d.name="Verify oracle signature";d.details.push_back("Signature offsets "+xorr::hex(ix.data.data(),ix.data.size()));d.known=true;return d;
  }
  if(program=="DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e" &&
      std::find(ix.accounts.begin(),ix.accounts.end(),uint8_t(0))==ix.accounts.end()){
    if(discriminator(ix.data,"global:update_many_with_pyth_lazer") && ix.accounts.size()>=6 && ix.data.size()>=16){
      r.at=8;auto len=r.le(4);if(len!=ix.data.size()-16)return d;
      r.at+=len;auto instruction=r.le(2),signature=r.le(1),raise=r.le(1);if(raise>1 || !r.done())return d;
      d.details.push_back("Verify ix "+std::to_string(instruction)+" signature "+std::to_string(signature));
      d.name="Doves Pyth price update";d.details.push_back("Oracle data SHA256 "+hex(sha(ix.data.data(),ix.data.size()).data(),32));
      d.known=true;return d;
    }
    if(discriminator(ix.data,"global:update_ag_price2") && ix.accounts.size()>=3 && ix.data.size()==8){
      d.name="Doves aggregate price";d.destination=a(1);d.known=true;return d;
    }
  }
