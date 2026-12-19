#!/usr/bin/env node
/**
 * Pack the built Chrome extension into a .crx (packed extension) file.
 *
 * Usage:
 *   node scripts/pack-extension.js              # build + pack into packed/
 *   node scripts/pack-extension.js --key path/to/key.pem   # use a specific key
 *   node scripts/pack-extension.js --out path/to/output    # custom output dir
 *
 * A .crx is Chrome's packed extension format (CRX3): a signed ZIP archive.
 * The first run generates an RSA key pair (extension-key.pem) used to sign
 * all subsequent packs. Keep that private key safe — it identifies your
 * extension to Chrome.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');

const args = process.argv.slice(2);
let keyPath = path.join(root, 'extension-key.pem');
let outDir = path.join(root, 'packed');

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--key' && i + 1 < args.length) {
    keyPath = path.resolve(args[i + 1]);
    i++;
  } else if (args[i] === '--out' && i + 1 < args.length) {
    outDir = path.resolve(args[i + 1]);
    i++;
  }
}

if (!fs.existsSync(distDir)) {
  console.error('❌ dist/ not found. Run `npm run build` first.');
  process.exit(1);
}

const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

fs.mkdirSync(outDir, { recursive: true });

const crxName = `tatkal-ticket-booking-v${version}.crx`;
const crxPath = path.join(outDir, crxName);
const zipPath = path.join(outDir, 'extension-temp.zip');

// --- Load or generate signing key ------------------------------------------

let privateKey;
if (fs.existsSync(keyPath)) {
  privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
} else {
  console.log('🔑 Generating new extension signing key...');
  const { privateKey: pk, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  privateKey = pk;
  fs.writeFileSync(keyPath, pk.export({ type: 'pkcs8', format: 'pem' }));
  const pubPath = path.join(root, 'extension-key-pub.pem');
  fs.writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`🔑 Private key: ${keyPath}`);
  console.log(`🔑 Public key:  ${pubPath}`);
}

// --- Build ZIP of dist/ -----------------------------------------------------

console.log('📦 Zipping extension contents...');
execSync(`cd "${distDir}" && zip -r "${zipPath}" .`, { stdio: 'inherit' });

const packageBuffer = fs.readFileSync(zipPath);

// --- Build CRX3 container --------------------------------------------------

// Public key as DER (SubjectPublicKeyInfo)
const publicKey = privateKey.publicKey;
const pubDer = publicKey.export({ type: 'spki', format: 'der' });

// CRX3 header: magic "Cr24" + version(3) + header-length + public-key-DER
const magic = Buffer.from('Cr24');
const versionBuf = Buffer.alloc(4);
versionBuf.writeUInt32LE(3, 0);
const headerLenBuf = Buffer.alloc(4);
headerLenBuf.writeUInt32LE(pubDer.length, 0);

const header = Buffer.concat([magic, versionBuf, headerLenBuf, pubDer]);

// Signature = RSA-SHA256(header || package)
const signInput = Buffer.concat([header, packageBuffer]);
const signature = crypto.sign('sha256', signInput, privateKey);

// Final .crx = header + signature + package(zip)
const crx = Buffer.concat([header, signature, packageBuffer]);
fs.writeFileSync(crxPath, crx);

// Cleanup temp zip
fs.unlinkSync(zipPath);

console.log(`✅ Packed extension: ${crxPath}`);
console.log(`   Size: ${(crx.length / 1024).toFixed(1)} KB`);
console.log(`   Version: ${version}`);
console.log(`   Signing key: ${keyPath}`);
