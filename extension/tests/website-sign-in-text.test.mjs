import test from 'node:test';import assert from 'node:assert/strict';
import {signInText} from '../../web-wallet/src/sign-in-text.js';
const wallet='7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5',site='https://xmr20.org';
const text=`Sign in to XMR20\nWebsite: ${site}\nWallet: ${wallet}\nNonce: 3f0c1c52-8d3b-4c0e-9d57-0a4f3a2b1c0d\nIssued: 2026-12-25T00:00:00.000Z\nExpires: 2026-12-25T00:05:00.000Z\nThis signature proves wallet ownership. It does not authorize a transaction.`;
test('the site hands only its own sign-in text to the Solana wallet',()=>{
 assert.equal(signInText(text,wallet,site),text);
 for(const other of [`XMR20: unlock my saved Monero wallet\n\nWallet: ${wallet}\nVersion: 1`,text+'\nXMR20: unlock my saved Monero wallet',text.replace(site,'https://other.example'),text.replace(wallet,'11111111111111111111111111111111'),text.replace('Nonce: 3f0c1c52','Nonce: unlock my wallet'),'',null])
  assert.throws(()=>signInText(other,wallet,site),/Nothing was signed/);});
