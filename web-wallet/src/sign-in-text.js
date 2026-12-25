// The sign-in service sends the text a Solana wallet signs. Only the sign-in text of this site and this wallet is handed to the
// wallet: with any other text the service could ask for the signature that opens the saved Monero wallet (monero-wallet-vault.js).
// The extension checks the same lines (extension/background/src/site-policy.js signInMessage).
export function signInText(text,wallet,origin=globalThis.location?.origin){
 const lines=String(text).split('\n');
 if(lines.length!==7||lines[0]!=='Sign in to XMR20'||lines[1]!=='Website: '+origin||lines[2]!=='Wallet: '+wallet||!/^Nonce: [0-9a-f-]{36}$/.test(lines[3])
  ||!/^Issued: [0-9TZ:.-]{20,30}$/.test(lines[4])||!/^Expires: [0-9TZ:.-]{20,30}$/.test(lines[5])||lines[6]!=='This signature proves wallet ownership. It does not authorize a transaction.')
  throw Error('The sign-in service sent an unexpected message. Nothing was signed. Please try again later.');
 return text;}
