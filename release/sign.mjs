// No npm dependencies. Signing reads the private key from the step environment only.
import {createHash,createPrivateKey,createPublicKey,sign,verify,generateKeyPairSync} from "node:crypto";
import {readFileSync,writeFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
const pin = readFileSync(new URL("../release-public-key.txt",import.meta.url),"utf8").trim();
const pub = createPublicKey({format:"jwk",key:{kty:"OKP",crv:"Ed25519",x:Buffer.from(pin,"base64").toString("base64url")}});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const payload = (tag,name,digest) => Buffer.from(["neurogenesis-release-v1",tag,name,digest,""].join("\n"));
const [command,tag,dir] = process.argv.slice(2);
if (command==="test") {
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const args=["v2.7.1","Socrates-Mac.zip",hash("test")];
  const raw=payload(...args), sig=sign(null,raw,privateKey);
  assert(verify(null,raw,publicKey,sig));
  for(let i=0;i<args.length;i++){
    const altered=args.slice(); altered[i]+="0";
    assert(!verify(null,payload(...altered),publicKey,sig));
  }
  assert(!verify(null,raw,pub,sig));
  for(const source of ["mac-app/Updater.swift","win-app/BridgeServer.cs"])
    assert(readFileSync(new URL("../"+source,import.meta.url),"utf8").includes(pin), source+" pin mismatch");
} else {
  assert(/^v\d+\.\d+\.\d+$/.test(tag));
  assert(["sign","verify"].includes(command));
  const key = command==="sign" ? createPrivateKey({format:"der",type:"pkcs8",key:Buffer.from(process.env.RELEASE_SIGNING_KEY,"base64")}) : null;
  if(key)assert(createPublicKey(key).equals(pub),"Release signing key does not match pinned public key");
  const manifest=join(dir,"release-signatures.txt");
  const names=readdirSync(dir).filter(name=>name!=="release-signatures.txt").sort();
  for(const name of ["Socrates-Mac.zip","Socrates-Windows.zip"]) assert(names.includes(name));
  const signed=[];
  const lines=key ? [] : readFileSync(manifest,"utf8").trim().split(/\r?\n/);
  for(const name of names) {
    assert(/^[a-zA-Z0-9_.-]+$/.test(name));
    const digest=hash(readFileSync(join(dir,name)));
    const bytes=payload(tag,name,digest);
    const signature=key ? sign(null,bytes,key).toString("base64") : lines.find(l=>l.startsWith(name+" "))?.split(" ")[2];
    assert(signature && verify(null,bytes,pub,Buffer.from(signature,"base64")), "Verification failed for "+name);
    const row=[name,digest,signature].join(" ");
    if(!key)assert(lines.includes(row));
    signed.push(row);
  }
  if(key)writeFileSync(manifest,signed.join("\n")+"\n",{flag:"wx"});
  else assert.deepEqual(lines,signed);
  console.log("Verified "+signed.length+" assets for "+tag);
}
