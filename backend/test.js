import fs from "fs";
import crypto from "crypto";
import zlib from "zlib";

// ----- CONFIG ----- //
// Paste your long QR string here
const qrPayload = "

1529754671490498533610592657236676811928228135729240170753896041766337778219758433041766200686586514186514089603006227939475104232638764464086481753421338518296958342582236181883634019095713085026290948772837172480651341041455905412960547815805467911162064879623488569713703008189680857457794045746176730722766162809667227719364147318013338981977402529538548427194699777414683165475313085489352343578038421335312530300233670699685488786894522071010679734377348679100114609575723720422240801950640968274932490393683105031563275800993426853256639617739703971156938972562229581939500123214520753051242202931599731233301908427699924521186655853157112333852278960912778099288582241584061962432284520475686677698361128425050792299598738000398187434860419258491468055636901707849483881079740012367413192934960513442978432291638463337013776336300460816447027617788169591616386658165333856180821391834888439077720367428476079299408026603516711988470192307736471412096855521315213423613646705687199250491153765918186389769677079021524631512191434549954536559173997936011672204806155504349913956324625338994757409400486103418889302769568367400869032999357207943866601991808665218270818713746767669889886438070462561662666996376520767402594430531475832215019386066732316933713958683340609244516648643559610652989362312034374037337998729579266502153195822119902682784630110604247862209603008745715093281213986400619287602553543546957707330046651156065198047882064689530172990857615114067940672640979418978924063258473330543230862737831039518365472784355520990467608194330576393823207057000488028312231340905259408368261367782567227496738712672646810552384468212103081563352554936645027308570472411271009938769403773340244737305455492807925907734179567006692432075347612776584188871087483451589291660062783831489248401343913399674262206426519571016645678940983679475322079494041353595293617266496567203721640843703158192035835454254237267992327141650982093980702981966320227863272812037803849709455339844472265823182236798544800663490520089722641617881012404779928661319353533274895229541300898962683139614467135575043588037192119108375730090466981386851643966705654595812975582807591553160277684004398290583164656192210261774125509219102935653277536635269423621516192352460879136956714158277583429620481098329895941555039985279363047573473006330899243861794867955777339443180749239840220997283089447142494726653134470123523808275351429434170991588886725704775036752892023777248903751159319210059116055956840969840401615026005125455738587449551443961468999809413559794442840556796904096002983169941882126371401946597816841678350952507630117801173424573543441853061525660164498865172432410577466915740422694264708670884377580741330447509135496905719988611915194204611511670076219961251844640327402050765719231864381469353164858092041316341897250202505270578966649106414052398729487232998377656026641653130031511689266520214047373743691195677874192763307657099739136";

// Path to your certificate (ensure this file exists)
const certPath = "./uidai_offline_publickey_26022021.cer"; 

console.log("-> Starting Aadhaar QR payload processing...");

try {
  // 1) BigInt string -> Buffer
  const bigInt = BigInt(qrPayload);
  let hex = bigInt.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const compressedBytes = Buffer.from(hex, "hex");
  
  // 2) Decompress
  const decompressed = zlib.gunzipSync(compressedBytes);
  console.log(" - Decompressed bytes:", decompressed.length);

  // --- SEPARATE SIGNATURE FIRST ---
  const sigLen = 256;
  const signature = decompressed.subarray(decompressed.length - sigLen);
  const dataAndHashes = decompressed.subarray(0, decompressed.length - sigLen);

  // --- PARSE TEXT DATA ---
  const textParts = [];
  let offset = 0;
  
  // We scan for delimiters (0xFF)
  for (let i = 0; i < 20; i++) {
    const delimiterIndex = dataAndHashes.indexOf(0xFF, offset);
    if (delimiterIndex === -1) break; 
    const field = dataAndHashes.subarray(offset, delimiterIndex);
    textParts.push(field.toString("utf-8"));
    offset = delimiterIndex + 1; 
  }

  // --- HANDLE V2 VERSION ---
  // If Index[0] is "V2", it's a version flag. We shift mapping by 1.
  // The actual fields start at index 1.
  let shift = 0;
  if (textParts[0] === "V2") {
      console.log(" - Detected V2 Secure QR Code.");
      shift = 1;
  }

  // --- MAPPING ---
  // Note: VTC is the last text field.
  const parsedData = {
    emailMobileStatus: textParts[0 + shift], 
    referenceId:       textParts[1 + shift],
    name:              textParts[2 + shift],
    dob:               textParts[3 + shift],
    gender:            textParts[4 + shift],
    co:                textParts[5 + shift],
    dist:              textParts[6 + shift],
    landmark:          textParts[7 + shift],
    house:             textParts[8 + shift],
    location:          textParts[9 + shift],
    pincode:           textParts[10 + shift],
    po:                textParts[11 + shift],
    state:             textParts[12 + shift],
    street:            textParts[13 + shift],
    subdist:           textParts[14 + shift],
    vtc:               textParts[15 + shift] 
  };
  
  // --- RE-CALCULATE OFFSET FOR PHOTO ---
  // We need to find the byte position exactly after the VTC field.
  // We count delimiters. The VTC field is the 16th field (index 15) if shift is 0.
  // If shift is 1 (V2), VTC is the 17th field (index 16).
  let delimiterCount = 0;
  let photoStartOffset = 0;
  const targetDelimiters = 16 + shift; 

  for(let i=0; i < dataAndHashes.length; i++) {
     if(dataAndHashes[i] === 0xFF) {
         delimiterCount++;
         if(delimiterCount === targetDelimiters) {
             photoStartOffset = i + 1;
             break;
         }
     }
  }

  console.log("\n--- EXTRACTED DATA ---");
  console.log("Name:    ", parsedData.name);
  console.log("Address: ", `${parsedData.house}, ${parsedData.vtc}, ${parsedData.dist}, ${parsedData.state} - ${parsedData.pincode}`);

  // --- HASH LOGIC ---
  const indicator = parseInt(parsedData.emailMobileStatus, 10);
  let hashSize = 0;
  if (indicator === 1 || indicator === 2) hashSize = 32;
  else if (indicator === 3) hashSize = 64;

  // --- EXTRACT PHOTO & HASHES ---
  const photoBuffer = dataAndHashes.subarray(photoStartOffset, dataAndHashes.length - hashSize);
  
  if (photoBuffer.length > 100) {
    fs.writeFileSync("output_photo.jp2", photoBuffer);
    console.log(`📸 Photo saved (${photoBuffer.length} bytes)`);
  }

  // --- VERIFY SIGNATURE (FIXED) ---
  console.log("\n-> Verifying Signature...");
  
  // 1. Read Certificate as Binary Buffer (Do not use "utf8")
  const certBuffer = fs.readFileSync(certPath);
  
  // 2. Create Public Key Object (Handles both PEM and DER automatically)
  const publicKey = crypto.createPublicKey(certBuffer);

  // 3. Verify
  const verified = crypto.verify(
    "sha256",
    dataAndHashes, 
    {
      key: publicKey,
      padding: crypto.constants.RSA_PKCS1_PADDING
    },
    signature
  );

  if (verified) {
    console.log("✅ UIDAI Signature Verified Successfully!");
  } else {
    console.log("❌ Signature Verification FAILED.");
    console.log("   (Double check if the QR code date matches the certificate validity)");
  }

} catch (err) {
  console.error("Error:", err.message);
}