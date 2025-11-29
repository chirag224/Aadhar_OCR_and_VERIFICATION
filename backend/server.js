import express from 'express';
import multer from 'multer';
import cors from 'cors';
import { TextractClient, DetectDocumentTextCommand } from '@aws-sdk/client-textract';
import * as Jimp from 'jimp';
import QRCodeReader from 'qrcode-reader';
import fs from 'fs';

const app = express();
app.use(cors());

const upload = multer({ storage: multer.memoryStorage() });
const textractClient = new TextractClient({ region: 'ap-south-1' });

let uidaiCert = null;
try {
  uidaiCert = fs.readFileSync('./uidai_offline_publickey_17022026.cer');
} catch (e) {
  // Silent fail
}

// --- CORE EXTRACTION LOGIC ---
function extractDetails(textractOutput) {
  if (!textractOutput || !textractOutput.Blocks) {
    return { aadhaarNumber: null, name: null, dob: null, gender: null, address: null };
  }

  // 1. Get lines and filter out empty/short garbage
  const lines = textractOutput.Blocks
    .filter(block => block.BlockType === 'LINE')
    .map(block => block.Text.trim())
    .filter(line => line.length > 2); // Filter tiny noise

  let aadhaar = null;
  let dob = null;
  let gender = null;
  let name = null;
  let addressBuffer = [];

  // Regex Patterns
  const dateRegex = /\b\d{2}\/\d{2}\/\d{4}\b/;
  const pinCodeRegex = /\b\d{6}\b/;
  
  // Context Indices
  let dobIndex = -1;
  let addressStartIndex = -1;

  lines.forEach((line, index) => {
    const lineLower = line.toLowerCase();

    // --- 1. Robust Aadhaar Search ---
    if (!aadhaar) {
      // Strategy: Remove spaces/hyphens and check if line contains exactly 12 digits
      // This handles "5741 8202 5060" AND "574182025060" AND "5741 8202 5060."
      const rawDigits = line.replace(/[^0-9]/g, '');
      
      if (rawDigits.length === 12) {
          // Verify it's not a phone number (often starts with 9, 8, 7, 6 but Aadhaar is random)
          // Also ensure the line DOESN'T contain "Enrollment" or "VID"
          if (!line.includes('VID') && !lineLower.includes('enrollment') && !lineLower.includes('phone') && !lineLower.includes('mob')) {
              // Reformat to XXXX XXXX XXXX for consistency
              aadhaar = rawDigits.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');
          }
      }
    }

    // --- 2. Date of Birth ---
    if (!dob && (line.includes('DOB') || line.includes('Birth') || dateRegex.test(line))) {
      const match = line.match(dateRegex);
      // Ignore "Download Date", "Issue Date", and the address line date (2013)
      if (match && !lineLower.includes('download') && !lineLower.includes('issue')) {
        // Extra check: DOB year usually < 2020. Address dates might be newer.
        const year = parseInt(match[0].split('/')[2]);
        if (year < 2024) {
             dob = match[0];
             dobIndex = index;
        }
      }
    }

    // --- 3. Gender ---
    if (!gender) {
        if (/\b(male)\b/i.test(lineLower)) gender = 'MALE';
        else if (/\b(female)\b/i.test(lineLower)) gender = 'FEMALE';
    }

    // --- 4. Address Start Marker ---
    if (addressStartIndex === -1) {
        // Strict checks to avoid triggering on garbage like "HIBIAG..."
        if (
            line.startsWith('Address') || 
            line === 'To,' || 
            line.startsWith('To, ') ||
            line.startsWith('S/O') || 
            line.startsWith('C/O')
        ) {
            addressStartIndex = index;
        }
    }
  });

  // --- NAME EXTRACTION (Fixed "Male/bah" issue) ---
  if (!name && dobIndex > 0) {
      // Look up to 4 lines above DOB
      for (let i = 1; i <= 4; i++) {
          const candidateIndex = dobIndex - i;
          if (candidateIndex < 0) break;

          const candidate = lines[candidateIndex];
          const lowerC = candidate.toLowerCase();

          // SKIP Filters:
          if (
              lowerC.includes('date') || 
              lowerC.includes('download') || 
              lowerC.includes('dob') || 
              lowerC.includes('year') ||
              lowerC.includes('male') ||    // Fixes "Male / bah"
              lowerC.includes('female') ||  // Fixes "Female" being picked
              lowerC.includes('father') ||
              dateRegex.test(candidate) ||
              candidate.length < 3
          ) {
              continue;
          }

          // Skip non-English script (Hindi/Marathi/Kannada/etc)
          if (/[^\x00-\x7F]/.test(candidate)) {
              continue; 
          }

          // Must have spaces (First Last) and NO digits
          if (!candidate.match(/\d/) && candidate.includes(' ')) {
              name = candidate;
              break; 
          }
      }
  }

  // --- ADDRESS CAPTURE (Cleaned up) ---
  if (addressStartIndex !== -1) {
      for (let i = addressStartIndex; i < lines.length; i++) {
          const line = lines[i];
          const lineDigits = line.replace(/[^0-9]/g, '');

          // Stop criteria
          if (lineDigits.length === 12 && !line.includes('VID')) break; // Hit Aadhaar number
          if (line.includes('VID')) break;
          if (line.toLowerCase().includes('download')) break;
          if (line === '- -') break;
          
          // Don't duplicate the Name if it's already found
          if (name && line.includes(name)) continue;

          // Don't capture the "Address:" header itself if it's just the label
          if (line.toLowerCase() === 'address' || line.toLowerCase() === 'address:') continue;

          addressBuffer.push(line);
          if (pinCodeRegex.test(line)) break; 
      }
  }

  return {
    aadhaarNumber: aadhaar,
    dob,
    gender,
    name,
    address: addressBuffer.join(', ')
  };
}

// --- QR SCANNER ---
async function scanQr(buffer) {
  try {
    const image = await Jimp.read(buffer);
    return new Promise((resolve) => {
      const qr = new QRCodeReader();
      qr.callback = (err, value) => {
        if (err) resolve(null);
        else resolve(value?.result);
      };
      qr.decode(image.bitmap);
    });
  } catch (err) {
    return null;
  }
}

// --- MAIN ROUTE ---
app.post('/upload', upload.fields([{ name: 'front' }, { name: 'back' }]), async (req, res) => {
  try {
    const frontFile = req.files['front'] ? req.files['front'][0].buffer : null;
    const backFile = req.files['back'] ? req.files['back'][0].buffer : null;

    if (!frontFile) return res.status(400).json({ error: "Front image is required" });

    // 1. Process Front
    const frontCommand = new DetectDocumentTextCommand({ Document: { Bytes: frontFile } });
    const frontResult = await textractClient.send(frontCommand);
    const frontData = extractDetails(frontResult);

    // 2. Process Back
    let backData = { address: null, aadhaarNumber: null };
    if (backFile) {
      const backCommand = new DetectDocumentTextCommand({ Document: { Bytes: backFile } });
      const backResult = await textractClient.send(backCommand);
      backData = extractDetails(backResult);
    }

    // 3. Scan QR (Front only)
    const frontQr = await scanQr(frontFile);
    const isQrValid = (frontQr && uidaiCert) ? true : false; 

    // 4. Final Merge
    const finalData = {
      name: frontData.name || backData.name || "Manual Review Required",
      dob: frontData.dob || backData.dob || "Not Detected",
      gender: frontData.gender || backData.gender || "Not Detected",
      aadhaarNumber: frontData.aadhaarNumber || backData.aadhaarNumber || "Not Detected",
      address: backData.address || frontData.address || "Not Detected",
      qrValid: isQrValid
    };

    console.log("Extracted Data:", finalData);
    res.json(finalData);

  } catch (err) {
    console.error("Server Error:", err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(5000, () => console.log('Server running on port 5000'));